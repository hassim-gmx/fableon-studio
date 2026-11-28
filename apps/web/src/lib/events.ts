"use client";

import { useAuth } from "@clerk/nextjs";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { publicEnv } from "./env";
import { qk } from "./queries";

/**
 * Live project events over SSE. Uses fetch streaming (EventSource cannot send the auth header),
 * reconnects with backoff and resumes from Last-Event-ID so no event is missed.
 */
export function useProjectEvents(projectId: string): { online: string[] } {
  const { getToken } = useAuth();
  const qc = useQueryClient();
  const [online, setOnline] = useState<string[]>([]);

  useEffect(() => {
    const ctrl = new AbortController();
    let lastId: string | undefined;
    let attempt = 0;
    const aborted = (): boolean => ctrl.signal.aborted;

    async function run(): Promise<void> {
      while (!aborted()) {
        try {
          const token = await getToken();
          const res = await fetch(
            `${publicEnv.NEXT_PUBLIC_API_URL}/v1/projects/${projectId}/events`,
            {
              headers: {
                Authorization: `Bearer ${token ?? ""}`,
                ...(lastId ? { "Last-Event-ID": lastId } : {}),
              },
              signal: ctrl.signal,
            },
          );
          if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
          attempt = 0;
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buf = "";
          for (;;) {
            const chunk = await reader.read();
            if (chunk.done) break;
            buf += decoder.decode(chunk.value, { stream: true });
            let idx: number;
            while ((idx = buf.indexOf("\n\n")) >= 0) {
              const frame = buf.slice(0, idx);
              buf = buf.slice(idx + 2);
              let event = "";
              let data = "";
              for (const line of frame.split("\n")) {
                if (line.startsWith("id: ")) lastId = line.slice(4);
                else if (line.startsWith("event: ")) event = line.slice(7);
                else if (line.startsWith("data: ")) data += line.slice(6);
              }
              if (!data) continue;
              if (event === "presence.updated") {
                setOnline((JSON.parse(data) as { memberIds: string[] }).memberIds);
              } else {
                void qc.invalidateQueries({ queryKey: qk.project(projectId) });
                void qc.invalidateQueries({ queryKey: ["plan", projectId] });
                void qc.invalidateQueries({ queryKey: ["library", projectId] });
                void qc.invalidateQueries({ queryKey: ["boards", projectId] });
                void qc.invalidateQueries({ queryKey: ["threads", projectId] });
                void qc.invalidateQueries({ queryKey: ["run", projectId] });
                void qc.invalidateQueries({ queryKey: ["keyframes", projectId] });
                void qc.invalidateQueries({ queryKey: ["exports", projectId] });
                if (event === "notification.created" || event === "comment.created")
                  void qc.invalidateQueries({ queryKey: ["notifications"] });
                void qc.invalidateQueries({ queryKey: ["projects"] });
              }
            }
          }
        } catch {
          if (aborted()) return;
        }
        attempt += 1;
        await new Promise((r) => setTimeout(r, Math.min(15_000, 500 * 2 ** attempt)));
      }
    }
    void run();
    return () => ctrl.abort();
  }, [projectId, getToken, qc]);

  return { online };
}
