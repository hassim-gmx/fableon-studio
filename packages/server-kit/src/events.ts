import { realtimeEvent, type RealtimeEvent } from "@storyforge/shared";
import type { Redis } from "ioredis";

/**
 * Realtime fan-out. Each project has:
 *  - a capped Redis Stream (replay for reconnecting clients via Last-Event-ID), and
 *  - a pub/sub channel (live delivery to API instances that hold SSE connections).
 */
export const STREAM_MAXLEN = 1000;
export const projectStreamKey = (projectId: string): string => `sf:events:stream:${projectId}`;
export const projectChannel = (projectId: string): string => `sf:events:live:${projectId}`;

export interface PublishedEvent {
  id: string;
  event: RealtimeEvent;
}

export async function publishProjectEvent(redis: Redis, event: RealtimeEvent): Promise<string> {
  const parsed = realtimeEvent.parse(event);
  const data = JSON.stringify(parsed);
  const id = await redis.xadd(
    projectStreamKey(parsed.projectId),
    "MAXLEN",
    "~",
    String(STREAM_MAXLEN),
    "*",
    "data",
    data,
  );
  if (id === null) throw new Error("XADD returned no id");
  await redis.publish(projectChannel(parsed.projectId), JSON.stringify({ id, data }));
  return id;
}

/** Events after `lastId` (exclusive), oldest first. */
export async function readProjectEventsSince(
  redis: Redis,
  projectId: string,
  lastId: string,
  count = 500,
): Promise<PublishedEvent[]> {
  if (!/^\d+-\d+$/.test(lastId)) return [];
  const rows = await redis.xrange(projectStreamKey(projectId), `(${lastId}`, "+", "COUNT", count);
  const out: PublishedEvent[] = [];
  for (const [id, fields] of rows) {
    const idx = fields.indexOf("data");
    const raw = idx >= 0 ? fields[idx + 1] : undefined;
    if (raw === undefined) continue;
    const parsed = realtimeEvent.safeParse(JSON.parse(raw));
    if (parsed.success) out.push({ id, event: parsed.data });
  }
  return out;
}
