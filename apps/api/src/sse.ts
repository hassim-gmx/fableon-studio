import {
  projectChannel,
  publishProjectEvent,
  readProjectEventsSince,
  type Redis,
} from "@storyforge/server-kit";
import type { FastifyBaseLogger } from "fastify";
import type { ServerResponse } from "node:http";
import { uuidv7 } from "uuidv7";

/**
 * Per-instance SSE hub. One Redis subscriber per API instance, subscribed only to channels of
 * projects that have at least one open connection here (reference counted). Instances scale
 * horizontally; every instance receives only the projects its clients watch.
 *
 * Presence: each open connection keeps an entry in a Redis sorted set per project, refreshed by
 * the heartbeat and expiring on its own if an instance dies. "Online" means at least one live
 * connection, across every API instance.
 */
const MAX_BUFFERED_BYTES = 1024 * 1024;
const HEARTBEAT_MS = 15_000;
const PRESENCE_TTL_MS = 45_000;
const PRESENCE_BATCH = 500;
/**
 * Streams one API instance holds before it refuses new ones with 503, so the load balancer sends
 * them to another instance instead of this one running out of memory or file handles.
 */
export const MAX_STREAMS_PER_INSTANCE = Number(process.env.SSE_MAX_STREAMS ?? 12_000);
const presenceKey = (projectId: string) => `sf:presence:${projectId}`;

interface Client {
  res: ServerResponse;
  projectId: string;
  memberId: string;
  connId: string;
}

export class SseHub {
  private readonly clients = new Map<string, Set<Client>>();
  private readonly heartbeat: NodeJS.Timeout;

  constructor(
    private readonly sub: Redis,
    private readonly cmd: Redis,
    private readonly log: FastifyBaseLogger,
  ) {
    sub.on("message", (channel: string, message: string) => this.onMessage(channel, message));
    this.heartbeat = setInterval(() => void this.tick(), HEARTBEAT_MS);
    this.heartbeat.unref();
  }

  get connectionCount(): number {
    let n = 0;
    for (const set of this.clients.values()) n += set.size;
    return n;
  }

  /** Members with at least one live connection to the project, on any instance. */
  async online(projectId: string): Promise<string[]> {
    const now = Date.now();
    await this.cmd.zremrangebyscore(presenceKey(projectId), "-inf", now);
    const entries = await this.cmd.zrangebyscore(presenceKey(projectId), now, "+inf");
    return [...new Set(entries.map((e) => e.split(":")[0] ?? ""))].filter(Boolean);
  }

  /** Open a stream for a project. Replays events after lastEventId, then goes live. */
  async open(
    res: ServerResponse,
    projectId: string,
    memberId: string,
    lastEventId: string | undefined,
  ): Promise<void> {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write("retry: 3000\n\n");

    const client: Client = { res, projectId, memberId, connId: uuidv7() };
    let set = this.clients.get(projectId);
    if (!set) {
      set = new Set();
      this.clients.set(projectId, set);
      await this.sub.subscribe(projectChannel(projectId));
    }
    set.add(client);
    res.on("close", () => void this.close(client));

    if (lastEventId) {
      for (const e of await readProjectEventsSince(this.cmd, projectId, lastEventId)) {
        this.write(client, e.id, e.event.type, JSON.stringify(e.event));
      }
    }
    await this.cmd.zadd(
      presenceKey(projectId),
      Date.now() + PRESENCE_TTL_MS,
      `${memberId}:${client.connId}`,
    );
    await this.announce(projectId);
  }

  async shutdown(): Promise<void> {
    clearInterval(this.heartbeat);
    for (const set of this.clients.values()) {
      for (const c of set) {
        await this.cmd.zrem(presenceKey(c.projectId), `${c.memberId}:${c.connId}`).catch(() => 0);
        c.res.end();
      }
    }
    this.clients.clear();
    await this.sub.quit();
  }

  private async announce(projectId: string): Promise<void> {
    const memberIds = await this.online(projectId);
    await publishProjectEvent(this.cmd, {
      type: "presence.updated",
      projectId,
      at: new Date().toISOString(),
      memberIds,
    });
  }

  private async close(client: Client): Promise<void> {
    const set = this.clients.get(client.projectId);
    if (!set) return;
    set.delete(client);
    try {
      await this.cmd.zrem(presenceKey(client.projectId), `${client.memberId}:${client.connId}`);
      await this.announce(client.projectId);
      if (set.size === 0) {
        this.clients.delete(client.projectId);
        await this.sub.unsubscribe(projectChannel(client.projectId));
      }
    } catch (err) {
      this.log.warn({ err }, "SSE close cleanup failed");
    }
  }

  private onMessage(channel: string, message: string): void {
    const projectId = channel.slice(channel.lastIndexOf(":") + 1);
    const set = this.clients.get(projectId);
    if (!set) return;
    let parsed: { id: string; data: string };
    try {
      parsed = JSON.parse(message) as { id: string; data: string };
    } catch {
      return;
    }
    const type = (JSON.parse(parsed.data) as { type?: string }).type ?? "message";
    for (const c of set) this.write(c, parsed.id, type, parsed.data);
  }

  private write(c: Client, id: string, event: string, data: string): void {
    // A client that cannot keep up is dropped; it reconnects with Last-Event-ID and replays.
    if (c.res.writableLength > MAX_BUFFERED_BYTES) {
      c.res.destroy();
      return;
    }
    c.res.write(`id: ${id}\nevent: ${event}\ndata: ${data}\n\n`);
  }

  private async tick(): Promise<void> {
    const expiry = Date.now() + PRESENCE_TTL_MS;
    // Pipelined in batches: one round trip per 500 connections, not one per connection, so 10k
    // streams refresh presence well inside the 15 s heartbeat even on a remote Redis.
    let pipe = this.cmd.pipeline();
    let queued = 0;
    for (const set of this.clients.values()) {
      for (const c of set) {
        c.res.write(": ping\n\n");
        pipe.zadd(presenceKey(c.projectId), expiry, `${c.memberId}:${c.connId}`);
        if (++queued % PRESENCE_BATCH === 0) {
          await pipe.exec().catch(() => null);
          pipe = this.cmd.pipeline();
        }
      }
    }
    if (queued % PRESENCE_BATCH !== 0) await pipe.exec().catch(() => null);
  }
}
