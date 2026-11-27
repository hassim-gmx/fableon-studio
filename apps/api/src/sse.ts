import { projectChannel, readProjectEventsSince, type Redis } from "@storyforge/server-kit";
import type { FastifyBaseLogger } from "fastify";
import type { ServerResponse } from "node:http";

/**
 * Per-instance SSE hub. One Redis subscriber per API instance, subscribed only to channels of
 * projects that have at least one open connection here (reference counted). Instances scale
 * horizontally; every instance receives only the projects its clients watch.
 */
const MAX_BUFFERED_BYTES = 1024 * 1024;
const HEARTBEAT_MS = 15_000;

interface Client {
  res: ServerResponse;
  projectId: string;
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
    this.heartbeat = setInterval(() => this.ping(), HEARTBEAT_MS);
    this.heartbeat.unref();
  }

  get connectionCount(): number {
    let n = 0;
    for (const set of this.clients.values()) n += set.size;
    return n;
  }

  /** Open a stream for a project. Replays events after lastEventId, then goes live. */
  async open(
    res: ServerResponse,
    projectId: string,
    lastEventId: string | undefined,
  ): Promise<void> {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write("retry: 3000\n\n");

    const client: Client = { res, projectId };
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
  }

  async shutdown(): Promise<void> {
    clearInterval(this.heartbeat);
    for (const set of this.clients.values()) for (const c of set) c.res.end();
    this.clients.clear();
    await this.sub.quit();
  }

  private async close(client: Client): Promise<void> {
    const set = this.clients.get(client.projectId);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) {
      this.clients.delete(client.projectId);
      await this.sub
        .unsubscribe(projectChannel(client.projectId))
        .catch((err: unknown) => this.log.warn({ err }, "SSE unsubscribe failed"));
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

  private ping(): void {
    for (const set of this.clients.values()) for (const c of set) c.res.write(": ping\n\n");
  }
}
