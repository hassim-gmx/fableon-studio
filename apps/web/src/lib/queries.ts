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
      await putWithProgress(created.upload, v.file, v.onProgress);
      await api("/v1/projects/" + created.projectId + "/planner", {
        method: "POST",
        body: { key: created.upload.key },
      });
      return created.projectId;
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
