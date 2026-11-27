import { sql } from "drizzle-orm";
import { type Database, withTenant } from "./client";
import { member, organization, project, projectMember } from "./schema/index";

/** Fixed IDs so seeding is idempotent and tests can refer to them. */
export const SEED = {
  tenantId: "0190f0a0-0000-7000-8000-000000000001",
  clerkOrgId: "org_seed_storyforge_studio",
  projectId: "0190f0a0-0000-7000-8000-0000000000a1",
  members: [
    {
      id: "0190f0a0-0000-7000-8000-000000000101",
      clerk: "user_seed_kavin",
      name: "Kavin",
      title: "Producer",
      role: "org_admin",
    },
    {
      id: "0190f0a0-0000-7000-8000-000000000102",
      clerk: "user_seed_priya",
      name: "Priya Raman",
      title: "Director",
      role: "member",
    },
    {
      id: "0190f0a0-0000-7000-8000-000000000103",
      clerk: "user_seed_arun",
      name: "Arun Kumar",
      title: "Art lead",
      role: "member",
    },
    {
      id: "0190f0a0-0000-7000-8000-000000000104",
      clerk: "user_seed_meera",
      name: "Meera Das",
      title: "Story reviewer",
      role: "member",
    },
    {
      id: "0190f0a0-0000-7000-8000-000000000105",
      clerk: "user_seed_joel",
      name: "Joel Thomas",
      title: "Animator",
      role: "member",
    },
  ],
} as const;

export async function seed(db: Database): Promise<void> {
  await withTenant(db, SEED.tenantId, async (tx) => {
    await tx
      .insert(organization)
      .values({
        id: SEED.tenantId,
        tenantId: SEED.tenantId,
        clerkOrgId: SEED.clerkOrgId,
        name: "Demo Studio",
        slug: "demo-studio",
        budgetCapUsd: 50,
      })
      .onConflictDoNothing();
    await tx
      .insert(member)
      .values(
        SEED.members.map((m) => ({
          id: m.id,
          tenantId: SEED.tenantId,
          clerkUserId: m.clerk,
          email: `${m.clerk.replace("user_seed_", "")}@example.com`,
          displayName: m.name,
          title: m.title,
          role: m.role,
        })),
      )
      .onConflictDoNothing();
    await tx
      .insert(project)
      .values({
        id: SEED.projectId,
        tenantId: SEED.tenantId,
        name: "The Boy Who Cried Wolf",
        slug: "the-boy-who-cried-wolf",
        status: "active",
        budgetCapUsd: 50,
        createdBy: SEED.members[0].id,
      })
      .onConflictDoNothing();
    await tx
      .insert(projectMember)
      .values(
        SEED.members.map((m, i) => ({
          tenantId: SEED.tenantId,
          projectId: SEED.projectId,
          memberId: m.id,
          role: i === 0 ? ("owner" as const) : ("editor" as const),
        })),
      )
      .onConflictDoNothing();
    await tx.execute(sql`select 1`);
  });
}
