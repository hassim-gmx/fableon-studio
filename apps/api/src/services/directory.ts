import { createClerkClient } from "@clerk/backend";
import { type Database, resolveTenantId, tables, withTenant } from "@storyforge/db";
import { and, eq } from "drizzle-orm";
import { uuidv7 } from "uuidv7";

/**
 * Directory: maps an authenticated Clerk identity to our tenant and member rows, creating them the
 * first time a person or organisation is seen (just-in-time provisioning). Clerk webhooks keep the
 * rows in sync afterwards (routes/webhooks.ts). Lookups are cached per instance for a minute.
 */

export interface ClerkLookup {
  organization(orgId: string): Promise<{ name: string; slug: string | null }>;
  user(userId: string): Promise<{ email: string; displayName: string }>;
}

export function clerkLookup(secretKey: string): ClerkLookup {
  const clerk = createClerkClient({ secretKey });
  return {
    async organization(orgId) {
      const org = await clerk.organizations.getOrganization({ organizationId: orgId });
      return { name: org.name, slug: org.slug };
    },
    async user(userId) {
      const u = await clerk.users.getUser(userId);
      const email = u.primaryEmailAddress?.emailAddress ?? u.emailAddresses[0]?.emailAddress ?? "";
      const name = [u.firstName, u.lastName].filter(Boolean).join(" ").trim();
      const fallback = email.split("@")[0] ?? "";
      return { email, displayName: name !== "" ? name : fallback !== "" ? fallback : "Member" };
    },
  };
}

export type OrgRole = "org_admin" | "member";

/** Clerk role keys look like "org:admin" or "org:member". */
export function mapOrgRole(clerkRole: string | null): OrgRole {
  return clerkRole === "org:admin" || clerkRole === "admin" ? "org_admin" : "member";
}

const TTL_MS = 60_000;
const MAX_ENTRIES = 50_000;

export class Directory {
  private readonly tenants = new Map<string, { id: string; until: number }>();
  private readonly members = new Map<string, { id: string; role: OrgRole; until: number }>();

  constructor(
    private readonly db: Database,
    private readonly lookup: ClerkLookup | null,
  ) {}

  /** Tenant for a Clerk organisation, creating the organisation row on first sight. */
  async tenantFor(clerkOrgId: string): Promise<string> {
    const hit = this.tenants.get(clerkOrgId);
    if (hit && hit.until > Date.now()) return hit.id;

    let tenantId = await resolveTenantId(this.db, clerkOrgId);
    if (!tenantId) {
      if (!this.lookup)
        throw new Error("Organisation is not provisioned and no Clerk lookup is configured");
      const org = await this.lookup.organization(clerkOrgId);
      const id = uuidv7();
      await withTenant(this.db, id, (tx) =>
        tx
          .insert(tables.organization)
          .values({
            id,
            tenantId: id,
            clerkOrgId,
            name: org.name,
            slug: `${(org.slug ?? "studio").slice(0, 40)}-${id.slice(-8)}`,
          })
          // Two first requests can race; the unique Clerk ID makes the second a no-op.
          .onConflictDoNothing({ target: tables.organization.clerkOrgId }),
      );
      tenantId = await resolveTenantId(this.db, clerkOrgId);
      if (!tenantId) throw new Error("Organisation provisioning did not persist");
    }
    this.remember(this.tenants, clerkOrgId, { id: tenantId, until: Date.now() + TTL_MS });
    return tenantId;
  }

  /** Member row for a user in a tenant, created on first sight and kept in step with their Clerk role. */
  async memberFor(
    tenantId: string,
    clerkUserId: string,
    opts: { clerkRole: string | null; syncRole: boolean; fallbackName?: string },
  ): Promise<{ id: string; role: OrgRole }> {
    const role = mapOrgRole(opts.clerkRole);
    const key = `${tenantId}:${clerkUserId}`;
    const hit = this.members.get(key);
    if (hit && hit.until > Date.now() && (!opts.syncRole || hit.role === role))
      return { id: hit.id, role: hit.role };

    const result = await withTenant(this.db, tenantId, async (tx) => {
      const where = and(
        eq(tables.member.tenantId, tenantId),
        eq(tables.member.clerkUserId, clerkUserId),
      );
      const existing = await tx
        .select({ id: tables.member.id, role: tables.member.role })
        .from(tables.member)
        .where(where)
        .limit(1);
      const row = existing[0];
      if (row) {
        if (!opts.syncRole) return { id: row.id, role: row.role };
        if (row.role !== role)
          await tx.update(tables.member).set({ role }).where(eq(tables.member.id, row.id));
        return { id: row.id, role };
      }
      const profile = this.lookup
        ? await this.lookup.user(clerkUserId)
        : { email: `${clerkUserId}@local.invalid`, displayName: opts.fallbackName ?? clerkUserId };
      await tx
        .insert(tables.member)
        .values({
          tenantId,
          clerkUserId,
          email: profile.email,
          displayName: profile.displayName,
          role,
        })
        .onConflictDoNothing({ target: [tables.member.tenantId, tables.member.clerkUserId] });
      const created = await tx
        .select({ id: tables.member.id })
        .from(tables.member)
        .where(where)
        .limit(1);
      if (!created[0]) throw new Error("Member provisioning did not persist");
      return { id: created[0].id, role };
    });
    this.remember(this.members, key, { ...result, until: Date.now() + TTL_MS });
    return result;
  }

  /** Drop cached entries after a webhook changes membership. */
  forget(tenantId: string, clerkUserId: string): void {
    this.members.delete(`${tenantId}:${clerkUserId}`);
  }

  private remember<V>(map: Map<string, V>, key: string, value: V): void {
    if (map.size >= MAX_ENTRIES) map.clear();
    map.set(key, value);
  }
}
