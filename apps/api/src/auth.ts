import { verifyToken } from "@clerk/backend";
import type { FastifyRequest } from "fastify";
import { HttpError } from "./errors";
import type { Directory, OrgRole } from "./services/directory";

export interface Principal {
  tenantId: string;
  /** Our member row ID: use this for authorship, team membership and audit. */
  memberId: string;
  /** Clerk user ID (or the dev header value locally). */
  userId: string;
  orgRole: OrgRole;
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
  // v2 tokens carry the bare role ("admin"); normalise to Clerk's "org:" form.
  const orgRole = roleRaw && !roleRaw.startsWith("org:") ? `org:${roleRaw}` : roleRaw;
  return { orgId, userId: claims.sub, orgRole };
}

/** Clerk session tokens carry the active organisation; the organisation is the tenant. */
export function clerkAuthenticator(opts: {
  secretKey: string;
  directory: Directory;
  authorizedParties?: string[];
}): Authenticator {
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
      const tenantId = await opts.directory.tenantFor(orgId);
      const member = await opts.directory.memberFor(tenantId, userId, {
        clerkRole: orgRole,
        syncRole: true,
      });
      return { tenantId, memberId: member.id, userId, orgRole: member.role };
    },
  };
}

/**
 * Local development only (refused by env validation outside development and test).
 * Trusts x-dev-tenant-id, x-dev-user-id and optional x-dev-role so the stack runs without Clerk.
 */
export function devAuthenticator(directory: Directory): Authenticator {
  return {
    async authenticate(req) {
      const tenantId = req.headers["x-dev-tenant-id"];
      const userId = req.headers["x-dev-user-id"];
      const role = req.headers["x-dev-role"];
      if (
        typeof tenantId !== "string" ||
        !UUID.test(tenantId) ||
        typeof userId !== "string" ||
        !/^[A-Za-z0-9_-]{1,64}$/.test(userId)
      ) {
        throw new HttpError(
          401,
          "Dev auth needs x-dev-tenant-id (UUID) and x-dev-user-id headers.",
        );
      }
      // Without x-dev-role an existing member keeps their role; new dev members start as admins.
      const syncRole = role === "member" || role === "admin";
      const clerkRole = role === "member" ? "org:member" : "org:admin";
      const member = await directory.memberFor(tenantId, userId, {
        clerkRole,
        syncRole,
        fallbackName: userId,
      });
      return { tenantId, memberId: member.id, userId, orgRole: member.role };
    },
  };
}
