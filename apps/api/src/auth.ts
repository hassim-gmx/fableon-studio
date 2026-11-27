import { verifyToken } from "@clerk/backend";
import { type Database, resolveTenantId } from "@storyforge/db";
import type { FastifyRequest } from "fastify";
import { HttpError } from "./errors";

export interface Principal {
  tenantId: string;
  /** Clerk user ID (or the dev header value locally). */
  userId: string;
  orgRole: string | null;
}

export interface Authenticator {
  authenticate(req: FastifyRequest): Promise<Principal>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function bearer(req: FastifyRequest): string {
  const h = req.headers.authorization;
  if (!h?.startsWith("Bearer ")) throw new HttpError(401, "Sign in to continue.");
  return h.slice("Bearer ".length).trim();
}

/** Read user and organisation from Clerk session claims (v2 nests the org under "o"; v1 is flat). */
export function identityFromClaims(claims: Record<string, unknown>): {
  orgId: string;
  userId: string;
  orgRole: string | null;
} {
  const o = claims.o as { id?: unknown; rol?: unknown } | undefined;
  const orgId =
    typeof o?.id === "string" ? o.id : typeof claims.org_id === "string" ? claims.org_id : null;
  const roleRaw =
    typeof o?.rol === "string"
      ? o.rol
      : typeof claims.org_role === "string"
        ? claims.org_role
        : null;
  if (typeof claims.sub !== "string" || claims.sub.length === 0)
    throw new HttpError(401, "Sign in to continue.");
  if (!orgId) throw new HttpError(403, "Choose an organisation to continue.");
  return { orgId, userId: claims.sub, orgRole: roleRaw };
}

/** Clerk session tokens carry the active organisation; the organisation is the tenant. */
export function clerkAuthenticator(opts: {
  secretKey: string;
  db: Database;
  authorizedParties?: string[];
}): Authenticator {
  const cache = new Map<string, { tenantId: string; until: number }>();
  const TTL = 60_000;

  async function tenantFor(orgId: string): Promise<string> {
    const hit = cache.get(orgId);
    if (hit && hit.until > Date.now()) return hit.tenantId;
    const tenantId = await resolveTenantId(opts.db, orgId);
    if (!tenantId) throw new HttpError(403, "This organisation is not set up in StoryForge yet.");
    if (cache.size > 10_000) cache.clear();
    cache.set(orgId, { tenantId, until: Date.now() + TTL });
    return tenantId;
  }

  return {
    async authenticate(req) {
      const token = bearer(req);
      let claims: Record<string, unknown>;
      try {
        claims = await verifyToken(token, {
          secretKey: opts.secretKey,
          ...(opts.authorizedParties ? { authorizedParties: opts.authorizedParties } : {}),
        });
      } catch {
        throw new HttpError(401, "Your session has expired. Sign in again.");
      }
      const { orgId, userId, orgRole } = identityFromClaims(claims);
      return { tenantId: await tenantFor(orgId), userId, orgRole };
    },
  };
}

/**
 * Local development only (refused by env validation outside development and test).
 * Trusts x-dev-tenant-id and x-dev-user-id so the stack runs before Clerk keys exist.
 */
export function devAuthenticator(): Authenticator {
  return {
    authenticate(req) {
      const tenantId = req.headers["x-dev-tenant-id"];
      const userId = req.headers["x-dev-user-id"];
      if (
        typeof tenantId !== "string" ||
        !UUID.test(tenantId) ||
        typeof userId !== "string" ||
        userId.length === 0
      ) {
        return Promise.reject(
          new HttpError(401, "Dev auth needs x-dev-tenant-id (UUID) and x-dev-user-id headers."),
        );
      }
      return Promise.resolve({ tenantId, userId, orgRole: "org:admin" });
    },
  };
}
