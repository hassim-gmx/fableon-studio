"use client";

import type {
  ActivityDto,
  CreateProjectInput,
  MeDto,
  MemberDto,
  PlannerUpload,
  ProjectDetailDto,
  ProjectListDto,
  UpdateProjectInput,
} from "@storyforge/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "./api";

export const qk = {
  me: ["me"] as const,
  members: ["members"] as const,
  activity: ["activity"] as const,
  projects: (tab: string, q: string) => ["projects", tab, q] as const,
  project: (id: string) => ["project", id] as const,
};

export function useMe() {
  const api = useApi();
  return useQuery({ queryKey: qk.me, queryFn: () => api<MeDto>("/v1/me"), staleTime: 60_000 });
}

export function useMembers() {
  const api = useApi();
  return useQuery({
    queryKey: qk.members,
    queryFn: () => api<{ items: MemberDto[] }>("/v1/members"),
    staleTime: 60_000,
  });
}

export function useActivity() {
  const api = useApi();
  return useQuery({
    queryKey: qk.activity,
    queryFn: () => api<{ items: ActivityDto[] }>("/v1/activity?limit=8"),
  });
}

export function useProjects(tab: string, q: string) {
  const api = useApi();
  const params = new URLSearchParams({ tab, ...(q ? { q } : {}) });
  return useQuery({
    queryKey: qk.projects(tab, q),
    queryFn: () => api<ProjectListDto>(`/v1/projects?${params.toString()}`),
  });
}

export function useProject(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: qk.project(id),
    queryFn: () => api<ProjectDetailDto>(`/v1/projects/${id}`),
  });
}

/** Upload with progress (fetch has no upload progress), straight to object storage. */
function putWithProgress(
  upload: PlannerUpload,
  file: File,
  onProgress: (pct: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(upload.method, upload.url);
    for (const [k, v] of Object.entries(upload.headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) =>
      e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error("The upload did not finish. Try again."));
    xhr.onerror = () =>
      reject(new Error("The upload was interrupted. Check your connection and try again."));
    xhr.send(file);
  });
}

export function useCreateProject() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: {
      input: Omit<CreateProjectInput, "planner" | "format">;
      file: File;
      onProgress: (pct: number) => void;
    }) => {
      const created = await api<{ projectId: string; upload: PlannerUpload }>("/v1/projects", {
        method: "POST",
        body: {
          ...v.input,
          planner: { fileName: v.file.name, bytes: v.file.size, contentType: "application/pdf" },
        },
      });
      // The project exists from here on. If the upload fails, the caller opens the project and
      // the creator retries the upload there, so a retry never creates a second project.
      try {
        await putWithProgress(created.upload, v.file, v.onProgress);
        await api("/v1/projects/" + created.projectId + "/planner", {
          method: "POST",
          body: { key: created.upload.key },
        });
        return { projectId: created.projectId, uploadError: null as string | null };
      } catch (err) {
        return {
          projectId: created.projectId,
          uploadError: err instanceof Error ? err.message : "The upload did not finish.",
        };
      }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["projects"] }),
  });
}

export function useUpdateProject(id: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateProjectInput) =>
      api<ProjectDetailDto>(`/v1/projects/${id}`, { method: "PATCH", body: input }),
    onSuccess: (data) => {
      qc.setQueryData(qk.project(id), data);
      void qc.invalidateQueries({ queryKey: ["projects"] });
    },
  });
}

// --- Plan and Production Bible ----------------------------------------------------------------

export interface PlanView {
  version: number;
  status: "uploaded" | "parsing" | "parsed" | "failed" | "approved";
  error: string | null;
  report: {
    ok: boolean;
    counts: { key: string; label: string; found: number; expected: number | null; ok: boolean }[];
    issues: { shotId: string; kind: string; name: string }[];
    suggestedExtras: { id: string; name: string; shots: string[] }[];
  } | null;
  summary: {
    characters: number;
    extras: number;
    locations: number;
    expressions: number;
    keyframes: number;
  } | null;
  bible: Record<string, { version: number; json: unknown }>;
  canEdit: boolean;
}

export const planKey = (id: string) => ["plan", id] as const;

export function usePlan(id: string, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: planKey(id),
    queryFn: () => api<PlanView>(`/v1/projects/${id}/plan`),
    enabled,
    // While the planner is being read, poll gently as a fallback to the live event stream.
    refetchInterval: (q) =>
      q.state.data && ["uploaded", "parsing"].includes(q.state.data.status) ? 4000 : false,
  });
}

export function useEditBible(id: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { path: string; json: unknown }) =>
      api<{ version: number; changed: boolean }>(`/v1/projects/${id}/bible/${v.path}`, {
        method: "PUT",
        body: { json: v.json },
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: planKey(id) }),
  });
}

export function usePlanAction(id: string, action: "approve" | "retry") {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api(`/v1/projects/${id}/plan/${action}`, { method: "POST" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: planKey(id) });
      void qc.invalidateQueries({ queryKey: qk.project(id) });
    },
  });
}

/** Upload a planner (first time after a failed upload, or a new version) into an existing project. */
export function useUploadPlanner(projectId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { file: File; onProgress: (pct: number) => void }) => {
      const upload = await api<PlannerUpload>(`/v1/projects/${projectId}/planner/upload`, {
        method: "POST",
        body: { fileName: v.file.name, bytes: v.file.size, contentType: "application/pdf" },
      });
      await putWithProgress(upload, v.file, v.onProgress);
      return api<{ version: number }>(`/v1/projects/${projectId}/planner`, {
        method: "POST",
        body: { key: upload.key },
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.project(projectId) });
      void qc.invalidateQueries({ queryKey: ["plan", projectId] });
      void qc.invalidateQueries({ queryKey: ["projects"] });
    },
  });
}

// --- Library ----------------------------------------------------------------------------------

export interface LibraryVersion {
  id: string;
  version: number;
  quality: string | null;
  source: string;
  url: string | null;
  costUsd: number;
  review: {
    verdict: string;
    score: number;
    note: string;
    attributes: { name: string; verdict: string; note: string }[];
  } | null;
}
export interface LibraryAsset {
  id: string;
  kind: string;
  slug: string;
  name: string;
  status: string;
  note: string | null;
  waitingFor: string[];
  currentVersionId: string | null;
  lockedVersionId: string | null;
  versions: LibraryVersion[];
}
export interface LibraryView {
  started: boolean;
  running: boolean;
  planApproved: boolean;
  canEdit: boolean;
  estimate: { images: number; finals: number; finalQuality: string; usd: number };
  spentUsd: number;
  assets: LibraryAsset[];
}

export const libraryKey = (id: string) => ["library", id] as const;

export function useLibrary(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: libraryKey(id),
    queryFn: () => api<LibraryView>(`/v1/projects/${id}/library`),
    // Live events refresh this instantly; while anything is being drawn, also poll every few
    // seconds as a safety net. Signed image URLs expire after 10 minutes, so refresh well before.
    refetchInterval: (q) =>
      q.state.data?.assets.some((a) => a.status === "generating" || a.status === "in_review")
        ? 5000
        : 5 * 60_000,
  });
}

function useLibraryMutation<V>(
  id: string,
  fn: (api: ReturnType<typeof useApi>, v: V) => Promise<unknown>,
  /** Optimistic change shown the moment the button is clicked; rolled back if the call fails. */
  optimistic?: (assets: LibraryAsset[], v: V) => LibraryAsset[],
) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => fn(api, v),
    onMutate: async (v: V) => {
      if (!optimistic) return { previous: undefined };
      await qc.cancelQueries({ queryKey: libraryKey(id) });
      const previous = qc.getQueryData<LibraryView>(libraryKey(id));
      if (previous)
        qc.setQueryData<LibraryView>(libraryKey(id), {
          ...previous,
          assets: optimistic(previous.assets, v),
        });
      return { previous };
    },
    onError: (_err, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(libraryKey(id), ctx.previous);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: libraryKey(id) });
      void qc.invalidateQueries({ queryKey: qk.project(id) });
    },
  });
}

export const useStartLibrary = (id: string) =>
  useLibraryMutation<null>(id, (api) =>
    api(`/v1/projects/${id}/library/start`, { method: "POST", body: {} }),
  );

const working = (a: LibraryAsset, note: string): LibraryAsset => ({
  ...a,
  status: "generating",
  note,
});

export const useDecideAsset = (id: string) =>
  useLibraryMutation<{
    assetId: string;
    decision: "approve" | "reject";
    versionId?: string | undefined;
    comment?: string | undefined;
  }>(
    id,
    (api, v) =>
      api(`/v1/projects/${id}/assets/${v.assetId}/decision`, {
        method: "POST",
        body: {
          decision: v.decision,
          ...(v.versionId ? { versionId: v.versionId } : {}),
          ...(v.comment ? { comment: v.comment } : {}),
        },
      }),
    (assets, v) =>
      assets.map((a) =>
        a.id === v.assetId
          ? working(
              a,
              v.decision === "approve" ? "Approved. Saving…" : "Redrawing with your change…",
            )
          : a,
      ),
  );

export const useApproveCategory = (id: string) =>
  useLibraryMutation<string>(
    id,
    (api, kind) =>
      api(`/v1/projects/${id}/library/approve-category`, { method: "POST", body: { kind } }),
    (assets, kind) =>
      assets.map((a) =>
        a.kind === kind && a.status === "awaiting_approval" ? working(a, "Approved. Saving…") : a,
      ),
  );

export const useUploadReference = (id: string) =>
  useLibraryMutation<{ assetId: string; file: File }>(id, async (api, v) => {
    const contentType = v.file.type === "image/png" ? "image/png" : "image/jpeg";
    const up = await api<PlannerUpload>(`/v1/projects/${id}/assets/${v.assetId}/upload`, {
      method: "POST",
      body: { fileName: v.file.name, bytes: v.file.size, contentType },
    });
    await putWithProgress(up, v.file, () => undefined);
    return api(`/v1/projects/${id}/assets/${v.assetId}/upload/confirm`, {
      method: "POST",
      body: { key: up.key },
    });
  });
