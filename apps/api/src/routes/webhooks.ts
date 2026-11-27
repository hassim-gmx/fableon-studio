import { verifyWebhook } from "@clerk/backend/webhooks";
import { type Database, resolveTenantId, tables, withTenant } from "@storyforge/db";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { HttpError } from "../errors";
import { audit } from "../services/audit";
import type { Directory } from "../services/directory";

/**
 * Clerk webhooks keep organisations and members in step after just-in-time provisioning.
 * Signatures are verified (Standard Webhooks) before anything is read. Handlers are idempotent:
 * Clerk retries deliveries, so the same event may arrive more than once.
 */
export function registerClerkWebhooks(
  app: FastifyInstance,
  deps: { db: Database; directory: Directory; signingSecret: string | undefined },
): void {
  void app.register((scope, _opts, done) => {
    // Signature checks need the exact bytes Clerk sent, so this route keeps the raw body.
    scope.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) =>
      done(null, body),
    );

    scope.post(
      "/v1/webhooks/clerk",
      { config: { rateLimit: { max: 600, timeWindow: "1 minute" } } },
      async (req, reply) => {
        if (!deps.signingSecret) throw new HttpError(503, "Webhooks are not configured.");
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers))
          if (typeof v === "string") headers.set(k, v);
        let evt: Awaited<ReturnType<typeof verifyWebhook>>;
        try {
          evt = await verifyWebhook(
            new Request("https://api.local/v1/webhooks/clerk", {
              method: "POST",
              headers,
              body: req.body as string,
            }),
            {
              signingSecret: deps.signingSecret,
            },
          );
        } catch {
          throw new HttpError(400, "Invalid webhook signature.");
        }

        switch (evt.type) {
          case "organization.updated": {
            const tenantId = await resolveTenantId(deps.db, evt.data.id);
            if (tenantId) {
              await withTenant(deps.db, tenantId, (tx) =>
                tx
                  .update(tables.organization)
                  .set({ name: evt.data.name })
                  .where(eq(tables.organization.id, tenantId)),
              );
            }
            break;
          }
          case "organizationMembership.created":
          case "organizationMembership.updated": {
            const userId = evt.data.public_user_data.user_id;
            const tenantId = await deps.directory.tenantFor(evt.data.organization.id);
            deps.directory.forget(tenantId, userId);
            await deps.directory.memberFor(tenantId, userId, {
              clerkRole: evt.data.role,
              syncRole: true,
            });
            break;
          }
          case "organizationMembership.deleted": {
            const userId = evt.data.public_user_data.user_id;
            const tenantId = await resolveTenantId(deps.db, evt.data.organization.id);
            if (!tenantId) break;
            deps.directory.forget(tenantId, userId);
            await withTenant(deps.db, tenantId, async (tx) => {
              const m = (
                await tx
                  .select({ id: tables.member.id })
                  .from(tables.member)
                  .where(
                    and(
                      eq(tables.member.tenantId, tenantId),
                      eq(tables.member.clerkUserId, userId),
                    ),
                  )
                  .limit(1)
              )[0];
              if (!m) return;
              // Clerk stops issuing tokens for this organisation; we drop project access and keep the
              // member row so authorship and history stay intact.
              await tx.delete(tables.projectMember).where(eq(tables.projectMember.memberId, m.id));
              await audit(tx, {
                tenantId,
                actorMemberId: m.id,
                action: "member.removed",
                entityType: "member",
                entityId: m.id,
                traceId: req.id,
              });
            });
            break;
          }
          default:
            break;
        }
        return reply.status(204).send();
      },
    );
    done();
  });
}
