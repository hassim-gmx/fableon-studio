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

/** Delete a project for good (typed-name confirmation); every list forgets it at once. */
export function useDeleteProject(id: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (confirmName: string) =>
      api<null>(`/v1/projects/${id}`, { method: "DELETE", body: { confirmName } }),
    onSuccess: () => {
      qc.removeQueries({ queryKey: qk.project(id) });
      void qc.invalidateQueries({ queryKey: ["projects"] });
      void qc.invalidateQueries({ queryKey: qk.activity });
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

// --- Storyboards ------------------------------------------------------------------------------

export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PanelVersion {
  id: string;
  version: number;
  url: string | null;
  costUsd: number;
  createdAt: string;
  origin: "draw" | "fix" | "change" | "area";
  comment: string | null;
  approved: boolean;
  review: {
    verdict: string;
    score: number;
    note: string;
    checks: {
      name: string;
      verdict: string;
      issue: string;
      fix: string | null;
      region: Area | null;
    }[];
    suggestions: string[];
    fixArea: Area | null;
  } | null;
}
export interface Panel {
  shotId: string;
  code: string;
  framing: string;
  camera: string;
  angle: string | null;
  seconds: number;
  action: string;
  caption: { action: string; line: string };
  cast: string[];
  location: string;
  emotion: string | null;
  strength: { level: number; word: string; theatrical: boolean; reason: string } | null;
  currentVersionId: string | null;
  versions: PanelVersion[];
}
export interface SceneBoard {
  sceneId: string;
  code: string;
  ordinal: number;
  name: string;
  status: string;
  note: string | null;
  board: { id: string; version: number; url: string | null; layout: string; status: string } | null;
  panels: Panel[];
}
export interface BoardsView {
  started: boolean;
  running: boolean;
  libraryReady: boolean;
  libraryPending: number;
  canEdit: boolean;
  estimate: { panels: number; usd: number };
  spentUsd: number;
  scenes: SceneBoard[];
}

export const boardsKey = (id: string) => ["boards", id] as const;

export function useBoards(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: boardsKey(id),
    queryFn: () => api<BoardsView>(`/v1/projects/${id}/boards`),
    // Live events refresh instantly; poll while drawing as a safety net, and refresh signed URLs.
    refetchInterval: (q) =>
      q.state.data?.scenes.some((s) => s.status === "generating" || s.status === "in_review")
        ? 5000
        : 5 * 60_000,
  });
}

function useBoardMutation<V>(
  id: string,
  fn: (api: ReturnType<typeof useApi>, v: V) => Promise<unknown>,
  optimistic?: (scenes: SceneBoard[], v: V) => SceneBoard[],
) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => fn(api, v),
    onMutate: async (v: V) => {
      if (!optimistic) return { previous: undefined };
      await qc.cancelQueries({ queryKey: boardsKey(id) });
      const previous = qc.getQueryData<BoardsView>(boardsKey(id));
      if (previous)
        qc.setQueryData<BoardsView>(boardsKey(id), {
          ...previous,
          scenes: optimistic(previous.scenes, v),
        });
      return { previous };
    },
    onError: (_err, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(boardsKey(id), ctx.previous);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: boardsKey(id) });
      void qc.invalidateQueries({ queryKey: qk.project(id) });
    },
  });
}

const sceneState = (scenes: SceneBoard[], sceneId: string, status: string, note: string | null) =>
  scenes.map((s) => (s.sceneId === sceneId ? { ...s, status, note } : s));

export const useStartBoards = (id: string) =>
  useBoardMutation<null>(id, (api) =>
    api(`/v1/projects/${id}/boards/start`, { method: "POST", body: {} }),
  );

/** Review checks a redraw fixes together: "all" failed or warned checks, or the named ones. */
export type FixChecks = "all" | string[] | null;

export const useChangePanel = (id: string) =>
  useBoardMutation<{
    sceneId: string;
    shotId: string;
    comment: string;
    area: Area | null;
    fixChecks?: FixChecks;
  }>(
    id,
    (api, v) =>
      api(`/v1/projects/${id}/scenes/${v.sceneId}/shots/${v.shotId}/change`, {
        method: "POST",
        body: { comment: v.comment, area: v.area, fixChecks: v.fixChecks ?? null },
      }),
    (scenes, v) =>
      sceneState(scenes, v.sceneId, "generating", "Redrawing one panel with your change…"),
  );

export const useRevertPanel = (id: string) =>
  useBoardMutation<{ sceneId: string; shotId: string; versionId: string }>(
    id,
    (api, v) =>
      api(`/v1/projects/${id}/scenes/${v.sceneId}/shots/${v.shotId}/revert`, {
        method: "POST",
        body: { versionId: v.versionId },
      }),
    (scenes, v) =>
      scenes.map((s) =>
        s.sceneId === v.sceneId
          ? {
              ...s,
              // Only the pointer moves; the board stays usable while its image recomposes.
              panels: s.panels.map((p) =>
                p.shotId === v.shotId ? { ...p, currentVersionId: v.versionId } : p,
              ),
            }
          : s,
      ),
  );

export const useApproveBoard = (id: string) =>
  useBoardMutation<{ sceneId: string; override: boolean }>(
    id,
    (api, v) =>
      api(`/v1/projects/${id}/scenes/${v.sceneId}/approve`, {
        method: "POST",
        body: { override: v.override },
      }),
    (scenes, v) => sceneState(scenes, v.sceneId, "approved", null),
  );

export const useApprovePanel = (id: string) =>
  useBoardMutation<{ sceneId: string; shotId: string; versionId: string }>(
    id,
    (api, v) =>
      api(`/v1/projects/${id}/scenes/${v.sceneId}/shots/${v.shotId}/approve`, {
        method: "POST",
        body: { versionId: v.versionId },
      }),
    (scenes, v) =>
      scenes.map((s) =>
        s.sceneId === v.sceneId
          ? {
              ...s,
              panels: s.panels.map((p) =>
                p.shotId === v.shotId
                  ? {
                      ...p,
                      versions: p.versions.map((x) =>
                        x.id === v.versionId ? { ...x, approved: true } : x,
                      ),
                    }
                  : p,
              ),
            }
          : s,
      ),
  );

// --- Comments and notifications -----------------------------------------------------------------

export type TargetType = "asset" | "panel" | "board" | "keyframe" | "shot" | "animatic";
export interface CommentItem {
  id: string;
  author: { id: string; name: string };
  body: string;
  mentions: string[];
  createdAt: string;
}
export interface Thread {
  id: string;
  targetType: TargetType;
  targetId: string;
  targetVersionId: string | null;
  targetLabel: string;
  kind: "comment" | "change";
  status: "open" | "resolved";
  area: Area | null;
  atSeconds: number | null;
  createdBy: { id: string; name: string };
  createdAt: string;
  resolvedAt: string | null;
  link: string;
  comments: CommentItem[];
}
export interface ThreadFilter {
  targetType?: TargetType;
  targetId?: string;
  status?: "open" | "resolved" | "all";
  mine?: boolean;
  mentions?: boolean;
}

export const threadsKey = (id: string, f: ThreadFilter = {}) => ["threads", id, f] as const;

export function useThreads(projectId: string, f: ThreadFilter = {}, enabled = true) {
  const api = useApi();
  const params = new URLSearchParams(
    Object.entries(f)
      .filter(([, v]) => v !== undefined && v !== false)
      .map(([k, v]) => [k, String(v)]),
  );
  return useQuery({
    queryKey: threadsKey(projectId, f),
    queryFn: () =>
      api<{ items: Thread[] }>(`/v1/projects/${projectId}/threads?${params.toString()}`),
    enabled,
    staleTime: 15_000,
  });
}

function useCommentMutation<V, R>(
  projectId: string,
  fn: (api: ReturnType<typeof useApi>, v: V) => Promise<R>,
) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => fn(api, v),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["threads", projectId] });
      void qc.invalidateQueries({ queryKey: qk.project(projectId) });
    },
  });
}

export const useCreateThread = (projectId: string) =>
  useCommentMutation<
    {
      targetType: TargetType;
      targetId: string;
      targetVersionId?: string | null;
      area?: Area | null;
      atSeconds?: number | null;
      kind?: "comment" | "change";
      body: string;
      mentions: string[];
    },
    { threadId: string }
  >(projectId, (api, v) => api(`/v1/projects/${projectId}/threads`, { method: "POST", body: v }));

export const useReply = (projectId: string) =>
  useCommentMutation<{ threadId: string; body: string; mentions: string[] }, { commentId: string }>(
    projectId,
    (api, v) =>
      api(`/v1/projects/${projectId}/threads/${v.threadId}/comments`, {
        method: "POST",
        body: { body: v.body, mentions: v.mentions },
      }),
  );

export const useThreadStatus = (projectId: string) =>
  useCommentMutation<{ threadId: string; status: "open" | "resolved" }, unknown>(
    projectId,
    (api, v) =>
      api(`/v1/projects/${projectId}/threads/${v.threadId}`, {
        method: "PATCH",
        body: { status: v.status },
      }),
  );

export interface NotificationItem {
  id: string;
  event: string;
  title: string;
  body: string;
  link: string;
  projectName: string;
  actorName: string;
  read: boolean;
  createdAt: string;
}

export function useNotifications() {
  const api = useApi();
  return useQuery({
    queryKey: ["notifications"],
    queryFn: () => api<{ items: NotificationItem[]; unread: number }>("/v1/notifications?limit=30"),
    // Live events refresh this at once on a project page; elsewhere a gentle poll keeps it fresh.
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
}

export function useMarkRead() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[] | "all") =>
      api("/v1/notifications/read", { method: "POST", body: { ids } }),
    onMutate: async (ids) => {
      await qc.cancelQueries({ queryKey: ["notifications"] });
      const prev = qc.getQueryData<{ items: NotificationItem[]; unread: number }>([
        "notifications",
      ]);
      if (prev) {
        const hit = (n: NotificationItem) => ids === "all" || ids.includes(n.id);
        qc.setQueryData(["notifications"], {
          items: prev.items.map((n) => (hit(n) ? { ...n, read: true } : n)),
          unread:
            ids === "all"
              ? 0
              : Math.max(0, prev.unread - prev.items.filter((n) => !n.read && hit(n)).length),
        });
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => ctx?.prev && qc.setQueryData(["notifications"], ctx.prev),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
}

// --- Keyframe runs ------------------------------------------------------------------------------

export type RunQuality = "low" | "medium" | "high";
export interface PreflightOptions {
  sceneCodes: string[] | null;
  endFrames: boolean;
  quality: RunQuality;
  retries: number;
}
export interface Preflight {
  ready: boolean;
  blocker: string | null;
  canEdit: boolean;
  scenes: {
    sceneId: string;
    code: string;
    name: string;
    shots: number;
    keyframes: number;
    approved: boolean;
  }[];
  shots: number;
  keyframes: number;
  endFrames: { count: number; shots: string[] };
  characters: { name: string; shots: number }[];
  locations: number;
  estimate: { keyframes: number; usd: number; minutes: number; overnightUsd: number };
  perKeyframeUsd: number;
  spentUsd: number;
  projectCapUsd: number | null;
  team: { id: string; name: string; role: string }[];
  activeRunId: string | null;
}

export function usePreflight(projectId: string, o: PreflightOptions) {
  const api = useApi();
  const params = new URLSearchParams({
    endFrames: String(o.endFrames),
    quality: o.quality,
    retries: String(o.retries),
    ...(o.sceneCodes ? { scenes: o.sceneCodes.join(",") } : {}),
  });
  return useQuery({
    queryKey: ["preflight", projectId, o],
    queryFn: () => api<Preflight>(`/v1/projects/${projectId}/preflight?${params.toString()}`),
    placeholderData: (prev) => prev,
  });
}

export interface RunView {
  id: string;
  status: string;
  note: string | null;
  flow: string;
  lane: string;
  gate: { sceneId: string; code: string } | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  estimateUsd: number;
  spentUsd: number;
  budgetCapUsd: number | null;
  counts: { total: number; ready: number; passed: number; needsHuman: number };
  scenes: {
    sceneId: string;
    code: string;
    name: string;
    total: number;
    ready: number;
    passed: number;
    needsHuman: number;
    stage: string;
    keyframes: {
      id: string;
      code: string;
      slot: string;
      status: string;
      url: string | null;
      attempt: number;
    }[];
  }[];
  feed: { at: string; text: string }[];
  canEdit: boolean;
}

export const runKey = (id: string) => ["run", id] as const;

export function useLatestRun(projectId: string) {
  const api = useApi();
  return useQuery({
    queryKey: runKey(projectId),
    queryFn: () => api<{ run: RunView | null }>(`/v1/projects/${projectId}/runs/latest`),
    // Live events refresh it at once; poll while it is active as a safety net.
    refetchInterval: (q) =>
      q.state.data?.run && ["scheduled", "running", "cancelling"].includes(q.state.data.run.status)
        ? 4000
        : 60_000,
  });
}

export function useStartRun(projectId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      sceneCodes: string[];
      endFrames: boolean;
      quality: RunQuality;
      retries: number;
      lane: "live" | "overnight";
      flow: "all" | "scene" | "pilot";
      budgetCapUsd: number | null;
      pauseAfterNeedsHuman: number;
    }) => api<{ runId: string }>(`/v1/projects/${projectId}/runs`, { method: "POST", body: v }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: runKey(projectId) });
      void qc.invalidateQueries({ queryKey: ["preflight", projectId] });
      void qc.invalidateQueries({ queryKey: qk.project(projectId) });
    },
  });
}

export function useRunAction(projectId: string, action: "continue" | "cancel" | "resume") {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) =>
      api(`/v1/projects/${projectId}/runs/${runId}/${action}`, { method: "POST" }),
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: runKey(projectId) });
      const prev = qc.getQueryData<{ run: RunView | null }>(runKey(projectId));
      if (prev?.run)
        qc.setQueryData(runKey(projectId), {
          run: {
            ...prev.run,
            gate: null,
            status: action === "cancel" ? "cancelling" : "running",
            note:
              action === "cancel"
                ? "Cancelling after the current keyframes finish…"
                : "Continuing…",
          },
        });
      return { prev };
    },
    onError: (_e, _v, ctx) => ctx?.prev && qc.setQueryData(runKey(projectId), ctx.prev),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: runKey(projectId) });
      void qc.invalidateQueries({ queryKey: qk.project(projectId) });
    },
  });
}

// --- Review keyframes and animatic --------------------------------------------------------------

export interface KeyframeCheck {
  name: string;
  verdict: string;
  issue: string;
  fix: string | null;
  region: Area | null;
}
export interface KeyframeVersion {
  id: string;
  version: number;
  url: string | null;
  status: string;
  createdAt: string;
  comment: string | null;
  review: {
    verdict: string;
    score: number;
    note: string;
    checks: KeyframeCheck[];
    suggestions: string[];
    fixArea: Area | null;
    scorer: "on" | "off";
  } | null;
  costUsd: number;
  quality: string | null;
}
export interface KeyframeItem {
  shotId: string;
  code: string;
  slot: "start" | "end";
  label: string;
  runId: string;
  status: string;
  panelUrl: string | null;
  openComments: number;
  current: KeyframeVersion;
  versions: KeyframeVersion[];
}
export interface KeyframesView {
  canEdit: boolean;
  redrawEstimateUsd: number;
  scenes: {
    sceneId: string;
    code: string;
    name: string;
    total: number;
    approved: number;
    passed: number;
    needsHuman: number;
    items: KeyframeItem[];
  }[];
}

export const keyframesKey = (id: string) => ["keyframes", id] as const;

export function useKeyframes(projectId: string) {
  const api = useApi();
  return useQuery({
    queryKey: keyframesKey(projectId),
    queryFn: () => api<KeyframesView>(`/v1/projects/${projectId}/keyframes`),
    refetchInterval: (q) =>
      q.state.data?.scenes.some((s) =>
        s.items.some((i) => ["generating", "in_review"].includes(i.status)),
      )
        ? 5000
        : 5 * 60_000,
  });
}

function useKeyframeMutation<V>(
  projectId: string,
  fn: (api: ReturnType<typeof useApi>, v: V) => Promise<unknown>,
  optimistic?: (v: V, item: KeyframeItem) => KeyframeItem | null,
) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => fn(api, v),
    onMutate: async (v: V) => {
      if (!optimistic) return { prev: undefined };
      await qc.cancelQueries({ queryKey: keyframesKey(projectId) });
      const prev = qc.getQueryData<KeyframesView>(keyframesKey(projectId));
      if (prev)
        qc.setQueryData<KeyframesView>(keyframesKey(projectId), {
          ...prev,
          scenes: prev.scenes.map((s) => ({
            ...s,
            items: s.items.map((i) => optimistic(v, i) ?? i),
          })),
        });
      return { prev };
    },
    onError: (_e, _v, ctx) => ctx?.prev && qc.setQueryData(keyframesKey(projectId), ctx.prev),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: keyframesKey(projectId) });
      void qc.invalidateQueries({ queryKey: ["animatic", projectId] });
      void qc.invalidateQueries({ queryKey: qk.project(projectId) });
    },
  });
}

export const useApproveKeyframe = (projectId: string) =>
  useKeyframeMutation<{ keyframeId: string; override: boolean }>(
    projectId,
    (api, v) =>
      api(`/v1/projects/${projectId}/keyframes/${v.keyframeId}/approve`, {
        method: "POST",
        body: { override: v.override },
      }),
    (v, i) => (i.current.id === v.keyframeId ? { ...i, status: "approved" } : null),
  );

export const useApprovePassed = (projectId: string) =>
  useKeyframeMutation<{ sceneId: string | null }>(projectId, (api, v) =>
    api(`/v1/projects/${projectId}/keyframes/approve-passed`, {
      method: "POST",
      body: { sceneId: v.sceneId },
    }),
  );

export const useRedrawKeyframe = (projectId: string) =>
  useKeyframeMutation<{
    keyframeId: string;
    comment: string;
    area: Area | null;
    fixChecks?: FixChecks;
  }>(
    projectId,
    (api, v) =>
      api(`/v1/projects/${projectId}/keyframes/${v.keyframeId}/redraw`, {
        method: "POST",
        body: { comment: v.comment, area: v.area, fixChecks: v.fixChecks ?? null },
      }),
    (v, i) => (i.current.id === v.keyframeId ? { ...i, status: "generating" } : null),
  );

export interface AnimaticShot {
  shotId: string;
  code: string;
  seconds: number;
  start: number;
  end: number;
  subtitle: string;
  imageUrl: string | null;
  endImageUrl: string | null;
  source: "approved" | "keyframe" | "panel";
}
export interface AnimaticView {
  duration: number;
  scenes: {
    sceneId: string;
    code: string;
    name: string;
    start: number;
    end: number;
    shots: AnimaticShot[];
  }[];
}

export function useAnimatic(projectId: string) {
  const api = useApi();
  return useQuery({
    queryKey: ["animatic", projectId],
    queryFn: () => api<AnimaticView>(`/v1/projects/${projectId}/animatic`),
    // Signed image URLs live 10 minutes; refresh well before.
    refetchInterval: 5 * 60_000,
    staleTime: 60_000,
  });
}

// --- Export, hand-off and cost ------------------------------------------------------------------

export interface ExportItem {
  id: string;
  status: string;
  note: string | null;
  createdAt: string;
  completedAt: string | null;
  sizeBytes: number | null;
  files: number | null;
  leftOut: string[];
  downloadUrl: string | null;
  manifestUrl: string | null;
  deliveries: { track: string; status: string; at: string; code: number | null }[];
}
export interface ExportsView {
  items: ExportItem[];
  canEdit: boolean;
  tracks: { track: string; url: string }[];
  canManageTracks: boolean;
}
export interface CostReport {
  totalUsd: number;
  byStage: { stage: string; usd: number; calls: number }[];
  approvedKeyframes: number;
  perApprovedKeyframeUsd: number | null;
  panelsFirstTimeRate: number | null;
  keyframesFirstTimeRate: number | null;
  retries: number;
  commentsResolved: number;
  perShot: {
    shotId: string;
    storyboardUsd: number;
    keyframeUsd: number;
    sharedUsd: number;
    retries: number;
    totalUsd: number;
  }[];
}

export function useExports(projectId: string) {
  const api = useApi();
  return useQuery({
    queryKey: ["exports", projectId],
    queryFn: () => api<ExportsView>(`/v1/projects/${projectId}/exports`),
    refetchInterval: (q) =>
      q.state.data?.items.some((i) => i.status === "queued" || i.status === "building")
        ? 3000
        : 5 * 60_000,
  });
}

export function useCostReport(projectId: string) {
  const api = useApi();
  return useQuery({
    queryKey: ["costs", projectId],
    queryFn: () => api<CostReport>(`/v1/projects/${projectId}/costs`),
  });
}

function useExportMutation<V>(
  projectId: string,
  fn: (api: ReturnType<typeof useApi>, v: V) => Promise<unknown>,
) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => fn(api, v),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["exports", projectId] }),
  });
}

export const useStartExport = (projectId: string) =>
  useExportMutation<{ tracks: ("voice" | "video")[] }>(projectId, (api, v) =>
    api(`/v1/projects/${projectId}/exports`, { method: "POST", body: v }),
  );

export const useSendToTrack = (projectId: string) =>
  useExportMutation<{ exportId: string; track: "voice" | "video" }>(projectId, (api, v) =>
    api(`/v1/projects/${projectId}/exports/${v.exportId}/send`, {
      method: "POST",
      body: { track: v.track },
    }),
  );

export const useSetTrack = (projectId: string) =>
  useExportMutation<{ track: "voice" | "video"; url: string | null }>(projectId, (api, v) =>
    api(`/v1/tracks/${v.track}`, { method: "PUT", body: { url: v.url } }),
  );

/** What the AI has learned from corrections in a project (fed into later prompts and reviews). */
export interface LessonView {
  id: string;
  subject: string;
  subjectLabel: string;
  check: string;
  text: string;
  source: string;
  hits: number;
  lastShotCode: string | null;
  updatedAt: string;
}

const lessonsKey = (projectId: string) => ["lessons", projectId] as const;

export function useLessons(projectId: string) {
  const api = useApi();
  return useQuery({
    queryKey: lessonsKey(projectId),
    queryFn: () => api<{ lessons: LessonView[] }>(`/v1/projects/${projectId}/lessons`),
    staleTime: 15_000,
  });
}

export function useAddLesson(projectId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { subject: string; text: string }) =>
      api<{ id: string }>(`/v1/projects/${projectId}/lessons`, { method: "POST", body: v }),
    onSettled: () => qc.invalidateQueries({ queryKey: lessonsKey(projectId) }),
  });
}

export function useRemoveLesson(projectId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (lessonId: string) =>
      api<null>(`/v1/projects/${projectId}/lessons/${lessonId}`, { method: "DELETE" }),
    // Optimistic: the rule disappears at once and comes back if the request fails.
    onMutate: async (lessonId) => {
      await qc.cancelQueries({ queryKey: lessonsKey(projectId) });
      const prev = qc.getQueryData<{ lessons: LessonView[] }>(lessonsKey(projectId));
      if (prev)
        qc.setQueryData(lessonsKey(projectId), {
          lessons: prev.lessons.filter((l) => l.id !== lessonId),
        });
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(lessonsKey(projectId), ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: lessonsKey(projectId) }),
  });
}
