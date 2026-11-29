import { type Database, tables, type Tx, withTenant } from "@storyforge/db";
import type {
  CreateProjectInput,
  MemberDto,
  ProjectDetailDto,
  ProjectListDto,
  ProjectListQuery,
  ProjectRole,
  ProjectCoverDto,
  ProjectSummaryDto,
  TeamMemberDto,
  UpdateProjectInput,
} from "@storyforge/shared";
import type { ObjectStore } from "@storyforge/server-kit";
import { and, eq, inArray, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import type { Principal } from "../auth";
import { HttpError } from "../errors";
import { audit } from "./audit";
import { deriveSteps, type PlannerState } from "./steps";

/**
 * Project queries and rules. Every query runs inside withTenant, so row-level security scopes it
 * to the caller's organisation. Permissions:
 *   - every organisation member can see every project in the organisation (read-only by default);
 *   - org admins, project owners and editors can change a project;
 *   - org admins and project owners can change the team and budget.
 */

export interface ProjectAccess {
  id: string;
  name: string;
  myRole: ProjectRole | null;
  canEdit: boolean;
  canManage: boolean;
}

export async function getAccess(
  tx: Tx,
  principal: Principal,
  projectId: string,
): Promise<ProjectAccess> {
  const rows = await tx
    .select({
      id: tables.project.id,
      name: tables.project.name,
      status: tables.project.status,
      role: tables.projectMember.role,
    })
    .from(tables.project)
    .leftJoin(
      tables.projectMember,
      and(
        eq(tables.projectMember.projectId, tables.project.id),
        eq(tables.projectMember.memberId, principal.memberId),
      ),
    )
    .where(eq(tables.project.id, projectId))
    .limit(1);
  const row = rows[0];
  // A deleted project is gone for everyone, even while its rows are being purged.
  if (!row || row.status === "archived")
    throw new HttpError(404, "That project does not exist or you do not have access to it.");
  const admin = principal.orgRole === "org_admin";
  return {
    id: row.id,
    name: row.name,
    myRole: row.role,
    canEdit: admin || row.role === "owner" || row.role === "editor",
    canManage: admin || row.role === "owner",
  };
}

function slugify(name: string, id: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${base || "project"}-${id.slice(-6)}`;
}

function toMember(m: typeof tables.member.$inferSelect): MemberDto {
  return { id: m.id, displayName: m.displayName, email: m.email, title: m.title, role: m.role };
}

async function teams(tx: Tx, projectIds: string[]): Promise<Map<string, TeamMemberDto[]>> {
  const out = new Map<string, TeamMemberDto[]>();
  if (projectIds.length === 0) return out;
  const rows = await tx
    .select({
      projectId: tables.projectMember.projectId,
      role: tables.projectMember.role,
      m: tables.member,
    })
    .from(tables.projectMember)
    .innerJoin(tables.member, eq(tables.member.id, tables.projectMember.memberId))
    .where(inArray(tables.projectMember.projectId, projectIds))
    .orderBy(tables.projectMember.createdAt);
  for (const r of rows) {
    const list = out.get(r.projectId) ?? [];
    list.push({ ...toMember(r.m), projectRole: r.role });
    out.set(r.projectId, list);
  }
  return out;
}

interface Row extends Record<string, unknown> {
  id: string;
  name: string;
  status: "draft" | "active" | "finished" | "archived";
  created_by: string | null;
  updated_at: Date | string;
  planner_status: PlannerState | null;
  header_counts: { scenes?: number; shots?: number; runtimeSeconds?: number } | null;
  open_comments: string | number;
  awaiting: boolean;
  on_review_team: boolean;
  lib_total: string | number;
  lib_approved: string | number;
  lib_waiting: string | number;
  lib_working: string | number;
  board_total: string | number;
  board_approved: string | number;
  board_waiting: string | number;
  board_working: string | number;
  run_status: string | null;
  kf_total: string | number;
  kf_approved: string | number;
  kf_waiting: string | number;
}

/** Items waiting on a person anywhere in the pipeline. Extended as later phases add tables. */
const awaitingSql = sql`(
  exists(select 1 from plan pl where pl.project_id = p.id and pl.status = 'parsed'
         and pl.version = (select max(version) from plan where project_id = p.id))
  or exists(select 1 from asset a where a.project_id = p.id and a.status = 'awaiting_approval')
  or exists(select 1 from scene sc where sc.project_id = p.id and sc.board_status in ('awaiting_approval', 'needs_human'))
  or exists(select 1 from keyframe_run kr where kr.project_id = p.id and kr.status = 'paused')
  or exists(select 1 from panel_version pv join shot s on s.id = pv.shot_id where s.project_id = p.id and pv.status = 'awaiting_approval')
  or exists(select 1 from keyframe k join keyframe_run r on r.id = k.run_id where r.project_id = p.id and k.status in ('awaiting_approval', 'needs_human'))
)`;

function stepInputs(r: Row) {
  return {
    planner: r.planner_status ?? "none",
    library: {
      total: Number(r.lib_total),
      approved: Number(r.lib_approved),
      waiting: Number(r.lib_waiting),
      working: Number(r.lib_working),
    },
    run: r.run_status,
    keyframes: {
      total: Number(r.kf_total),
      approved: Number(r.kf_approved),
      waiting: Number(r.kf_waiting),
    },
    boards: {
      total: Number(r.board_total),
      approved: Number(r.board_approved),
      waiting: Number(r.board_waiting),
      working: Number(r.board_working),
    },
  } as const;
}

function summaryText(h: Row["header_counts"]): string | null {
  if (h?.scenes === undefined || h.shots === undefined) return null;
  return `${h.scenes} scenes, ${h.shots} shots${h.runtimeSeconds ? `, ${h.runtimeSeconds} s` : ""}`;
}

function coverOf(r: Row, imageUrl: string | null): ProjectCoverDto {
  const t = r.cover_text as
    | {
        logline?: string | null;
        scenes?: { code?: string; name?: string; time?: string }[];
        cast?: (string | null)[];
      }
    | null
    | undefined;
  const line = t?.logline?.trim();
  return {
    imageUrl,
    logline: line === undefined || line === "" ? null : line,
    scenes: (t?.scenes ?? [])
      .filter((s) => s.code && s.name)
      .map((s) => ({ code: s.code ?? "", name: s.name ?? "", time: s.time ?? "" })),
    cast: (t?.cast ?? []).filter((c): c is string => Boolean(c)),
  };
}

function toSummary(
  r: Row,
  team: TeamMemberDto[],
  principal: Principal,
  imageUrl: string | null = null,
): ProjectSummaryDto {
  const progress = deriveSteps(stepInputs(r));
  const isAdmin = principal.orgRole === "org_admin";
  return {
    id: r.id,
    name: r.name,
    status: r.status,
    currentStep: progress.currentStep,
    stepIndex: progress.stepIndex,
    stage: r.status === "finished" ? "Finished" : progress.stage,
    stageTone: r.status === "finished" ? "pass" : progress.stageTone,
    summary: summaryText(r.header_counts),
    team,
    openComments: Number(r.open_comments),
    needsMyReview: r.awaiting && (r.on_review_team || isAdmin),
    createdById: r.created_by,
    updatedAt: new Date(r.updated_at).toISOString(),
    cover: coverOf(r, imageUrl),
  };
}

function selectProjects(principal: Principal) {
  return sql`
    select p.id, p.name, p.status, p.created_by, p.updated_at,
      (select status from plan where project_id = p.id order by version desc limit 1) as planner_status,
      (select header_counts from plan where project_id = p.id order by version desc limit 1) as header_counts,
      -- Cover text: only the few planner fields a card needs, never the whole parsed plan.
      (select jsonb_build_object(
          'logline', pl.parsed_json->>'logline',
          'scenes', (select coalesce(jsonb_agg(jsonb_build_object('code', s->>'id', 'name', s->>'name', 'time', s->>'timeOfDay')), '[]'::jsonb)
                     from (select * from jsonb_array_elements(coalesce(pl.parsed_json->'scenes', '[]'::jsonb)) limit 6) t(s)),
          'cast', (select coalesce(jsonb_agg(c->>'name'), '[]'::jsonb)
                   from (select * from jsonb_array_elements(coalesce(pl.parsed_json->'characters', '[]'::jsonb)) limit 4) u(c)))
        from plan pl where pl.project_id = p.id and pl.parsed_json is not null
        order by pl.version desc limit 1) as cover_text,
      -- Cover image: the first shot's keyframe (approved first), else its current panel, else the style frame.
      coalesce(
        (select k.image_key from keyframe k join keyframe_run kr on kr.id = k.run_id join shot s on s.id = k.shot_id
          where kr.project_id = p.id and k.image_key is not null and k.slot = 'start'
          order by (k.status = 'approved') desc, s.code, k.created_at desc limit 1),
        (select pv.image_key from shot s join panel_version pv on pv.id = s.current_panel_version_id
          where s.project_id = p.id and pv.image_key is not null order by s.code limit 1),
        (select av.image_key from asset a join asset_version av on av.id = coalesce(a.locked_version_id, a.current_version_id)
          where a.project_id = p.id and a.kind = 'style' and av.image_key is not null limit 1)
      ) as cover_key,
      (select count(*) from comment_thread ct where ct.project_id = p.id and ct.status = 'open') as open_comments,
      (select count(*) from asset a where a.project_id = p.id) as lib_total,
      (select count(*) from asset a where a.project_id = p.id and a.status = 'approved') as lib_approved,
      (select count(*) from asset a where a.project_id = p.id and a.status in ('awaiting_approval', 'needs_human')) as lib_waiting,
      (select count(*) from asset a where a.project_id = p.id and a.status in ('generating', 'in_review')) as lib_working,
      (select count(*) from scene sc where sc.project_id = p.id) as board_total,
      (select count(*) from scene sc where sc.project_id = p.id and sc.board_status = 'approved') as board_approved,
      (select count(*) from scene sc where sc.project_id = p.id and sc.board_status in ('awaiting_approval', 'needs_human')) as board_waiting,
      (select count(*) from scene sc where sc.project_id = p.id and sc.board_status in ('generating', 'in_review')) as board_working,
      (select kr.status::text from keyframe_run kr where kr.project_id = p.id order by kr.created_at desc limit 1) as run_status,
      (select count(*) from (select distinct on (k.shot_id, k.slot) k.status from keyframe k join keyframe_run kr on kr.id = k.run_id where kr.project_id = p.id and k.image_key is not null order by k.shot_id, k.slot, k.created_at desc) c) as kf_total,
      (select count(*) from (select distinct on (k.shot_id, k.slot) k.status from keyframe k join keyframe_run kr on kr.id = k.run_id where kr.project_id = p.id and k.image_key is not null order by k.shot_id, k.slot, k.created_at desc) c where c.status = 'approved') as kf_approved,
      (select count(*) from (select distinct on (k.shot_id, k.slot) k.status from keyframe k join keyframe_run kr on kr.id = k.run_id where kr.project_id = p.id and k.image_key is not null order by k.shot_id, k.slot, k.created_at desc) c where c.status in ('awaiting_approval', 'needs_human', 'failed')) as kf_waiting,
      ${awaitingSql} as awaiting,
      exists(select 1 from project_member pm where pm.project_id = p.id and pm.member_id = ${principal.memberId}
             and pm.role in ('owner', 'editor', 'reviewer')) as on_review_team
    from project p
    where p.status <> 'archived'`;
}

function encodeCursor(updatedAt: string, id: string): string {
  return Buffer.from(JSON.stringify([updatedAt, id])).toString("base64url");
}

function decodeCursor(cursor: string): [string, string] {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString()) as unknown;
    if (
      Array.isArray(v) &&
      typeof v[0] === "string" &&
      typeof v[1] === "string" &&
      !Number.isNaN(Date.parse(v[0]))
    ) {
      return [v[0], v[1]];
    }
  } catch {
    // fall through
  }
  throw new HttpError(400, "That page link is no longer valid. Reload the list.");
}

export async function listProjects(
  db: Database,
  principal: Principal,
  q: ProjectListQuery,
  store?: ObjectStore,
): Promise<ProjectListDto> {
  return withTenant(db, principal.tenantId, async (tx) => {
    const isAdmin = principal.orgRole === "org_admin";
    const filters = [sql`true`];
    if (q.q) filters.push(sql`x.name ilike ${`%${q.q.replace(/[%_\\]/g, "\\$&")}%`}`);
    const tabFilter = (tab: ProjectListQuery["tab"]) =>
      tab === "mine"
        ? sql`x.created_by = ${principal.memberId}`
        : tab === "done"
          ? sql`x.status = 'finished'`
          : tab === "review"
            ? isAdmin
              ? sql`x.awaiting`
              : sql`(x.awaiting and x.on_review_team)`
            : sql`true`;

    const where = sql.join([...filters, tabFilter(q.tab)], sql` and `);
    const cursorSql = q.cursor
      ? (() => {
          const [at, id] = decodeCursor(q.cursor);
          return sql` and (x.updated_at, x.id) < (${at}::timestamptz, ${id}::uuid)`;
        })()
      : sql``;

    const res = await tx.execute<Row>(
      sql`select * from (${selectProjects(principal)}) x where ${where}${cursorSql} order by x.updated_at desc, x.id desc limit ${q.limit + 1}`,
    );
    const rows = res.rows.slice(0, q.limit);
    const teamMap = await teams(
      tx,
      rows.map((r) => r.id),
    );
    const last = rows.at(-1);
    const nextCursor =
      res.rows.length > q.limit && last
        ? encodeCursor(new Date(last.updated_at).toISOString(), last.id)
        : null;

    const search = q.q ? sql`x.name ilike ${`%${q.q.replace(/[%_\\]/g, "\\$&")}%`}` : sql`true`;
    const counts = await tx.execute<{
      all: string;
      review: string;
      mine: string;
      done: string;
    }>(sql`
      select count(*) as all,
        count(*) filter (where ${tabFilter("review")}) as review,
        count(*) filter (where ${tabFilter("mine")}) as mine,
        count(*) filter (where ${tabFilter("done")}) as done
      from (${selectProjects(principal)}) x where ${search}`);
    const c = counts.rows[0];

    // HACKATHON-SHORTCUT: the cover is the full-size image behind a fresh signed link, so browsers
    // download it again on each visit. Production fix: a small thumbnail made when the image is
    // saved, served through the CDN with a long cache.
    const covers = await Promise.all(
      rows.map((r) =>
        store && typeof r.cover_key === "string" && r.cover_key
          ? store.presignGet(r.cover_key, 3600).catch(() => null)
          : Promise.resolve(null),
      ),
    );
    return {
      items: rows.map((r, i) =>
        toSummary(r, teamMap.get(r.id) ?? [], principal, covers[i] ?? null),
      ),
      nextCursor,
      counts: {
        all: Number(c?.all ?? 0),
        review: Number(c?.review ?? 0),
        mine: Number(c?.mine ?? 0),
        done: Number(c?.done ?? 0),
      },
    };
  });
}

export async function getProject(
  db: Database,
  principal: Principal,
  projectId: string,
  onlineMemberIds: string[],
): Promise<ProjectDetailDto> {
  return withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    const res = await tx.execute<Row>(
      sql`select * from (${selectProjects(principal)}) x where x.id = ${projectId}`,
    );
    const row = res.rows[0];
    if (!row)
      throw new HttpError(404, "That project does not exist or you do not have access to it.");
    const team = (await teams(tx, [projectId])).get(projectId) ?? [];
    const p = (
      await tx.select().from(tables.project).where(eq(tables.project.id, projectId)).limit(1)
    )[0];
    if (!p)
      throw new HttpError(404, "That project does not exist or you do not have access to it.");
    const plan = (
      await tx
        .select()
        .from(tables.plan)
        .where(eq(tables.plan.projectId, projectId))
        .orderBy(sql`${tables.plan.version} desc`)
        .limit(1)
    )[0];
    const spent = await tx.execute<{ total: string | null }>(
      sql`select coalesce(sum(cost_usd), 0) as total from usage_log where project_id = ${projectId}`,
    );
    const progress = deriveSteps(stepInputs(row));
    // The upload record (original file name, checks) lives in validation_json until Phase 2 adds parser results.
    const fileName = plan
      ? (plan.validationJson as { upload?: { fileName?: string } } | null)?.upload?.fileName
      : undefined;
    return {
      ...toSummary(row, team, principal),
      aspect: p.aspect,
      fps: p.fps,
      budgetCapUsd: p.budgetCapUsd,
      spentUsd: Number(spent.rows[0]?.total ?? 0),
      planner: plan
        ? {
            version: plan.version,
            fileName: fileName ?? "planner.pdf",
            bytes: plan.sourceBytes,
            status: plan.status,
            uploadedAt: plan.createdAt.toISOString(),
          }
        : null,
      steps: progress.steps,
      myRole: access.myRole,
      canEdit: access.canEdit,
      canManage: access.canManage,
      createdAt: p.createdAt.toISOString(),
      onlineMemberIds: onlineMemberIds.filter(
        (id) => team.some((t) => t.id === id) || id === principal.memberId,
      ),
    };
  });
}

export async function createProject(
  db: Database,
  principal: Principal,
  input: CreateProjectInput,
  traceId: string,
): Promise<{ projectId: string; plannerKey: string }> {
  const projectId = uuidv7();
  const plannerKey = `tenants/${principal.tenantId}/planners/${projectId}/${uuidv7()}.pdf`;
  await withTenant(db, principal.tenantId, async (tx) => {
    const teamIds = [...new Set(input.teamMemberIds.filter((id) => id !== principal.memberId))];
    if (teamIds.length > 0) {
      const found = await tx
        .select({ id: tables.member.id })
        .from(tables.member)
        .where(inArray(tables.member.id, teamIds));
      if (found.length !== teamIds.length)
        throw new HttpError(422, "Some team members are not in this organisation.");
    }
    await tx.insert(tables.project).values({
      id: projectId,
      tenantId: principal.tenantId,
      name: input.name,
      slug: slugify(input.name, projectId),
      status: "active",
      aspect: input.format.aspect,
      fps: input.format.fps,
      budgetCapUsd: input.budgetCapUsd,
      createdBy: principal.memberId,
    });
    await tx.insert(tables.projectMember).values([
      { tenantId: principal.tenantId, projectId, memberId: principal.memberId, role: "owner" },
      ...teamIds.map((memberId) => ({
        tenantId: principal.tenantId,
        projectId,
        memberId,
        role: "editor" as const,
      })),
    ]);
    await audit(tx, {
      tenantId: principal.tenantId,
      actorMemberId: principal.memberId,
      action: "project.created",
      entityType: "project",
      entityId: projectId,
      projectId,
      projectName: input.name,
      traceId,
    });
  });
  return { projectId, plannerKey };
}

export async function updateProject(
  db: Database,
  principal: Principal,
  projectId: string,
  input: UpdateProjectInput,
  traceId: string,
): Promise<void> {
  await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    const changesSettings = input.name !== undefined || input.budgetCapUsd !== undefined;
    if (input.name !== undefined && !access.canEdit)
      throw new HttpError(403, "Only owners and editors can rename this project.");
    if ((input.budgetCapUsd !== undefined || input.team !== undefined) && !access.canManage) {
      throw new HttpError(
        403,
        "Only the project owner or an organisation admin can change the budget or team.",
      );
    }
    if (input.budgetCapUsd !== undefined && input.budgetCapUsd !== null) {
      const spent = await tx.execute<{ total: string | null }>(
        sql`select coalesce(sum(cost_usd), 0) as total from usage_log where project_id = ${projectId}`,
      );
      const total = Number(spent.rows[0]?.total ?? 0);
      if (input.budgetCapUsd < total)
        throw new HttpError(
          422,
          `The cap cannot be below what is already spent (${total.toFixed(2)} USD).`,
        );
    }
    if (changesSettings) {
      await tx
        .update(tables.project)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.budgetCapUsd !== undefined ? { budgetCapUsd: input.budgetCapUsd } : {}),
        })
        .where(eq(tables.project.id, projectId));
      await audit(tx, {
        tenantId: principal.tenantId,
        actorMemberId: principal.memberId,
        action: "project.updated",
        entityType: "project",
        entityId: projectId,
        projectId,
        projectName: input.name ?? access.name,
        traceId,
      });
    }
    if (input.team) {
      const ids = input.team.map((t) => t.memberId);
      if (ids.length > 0) {
        const found = await tx
          .select({ id: tables.member.id })
          .from(tables.member)
          .where(inArray(tables.member.id, ids));
        if (found.length !== new Set(ids).size)
          throw new HttpError(422, "Some team members are not in this organisation.");
      }
      // Owners stay; everyone else is replaced by the submitted list.
      await tx
        .delete(tables.projectMember)
        .where(
          and(
            eq(tables.projectMember.projectId, projectId),
            sql`${tables.projectMember.role} <> 'owner'`,
          ),
        );
      const owners = await tx
        .select({ id: tables.projectMember.memberId })
        .from(tables.projectMember)
        .where(eq(tables.projectMember.projectId, projectId));
      const ownerIds = new Set(owners.map((o) => o.id));
      const rows = input.team
        .filter((t) => !ownerIds.has(t.memberId))
        .map((t) => ({
          tenantId: principal.tenantId,
          projectId,
          memberId: t.memberId,
          role: t.role,
        }));
      if (rows.length > 0) await tx.insert(tables.projectMember).values(rows);
      await audit(tx, {
        tenantId: principal.tenantId,
        actorMemberId: principal.memberId,
        action: "project.team_changed",
        entityType: "project",
        entityId: projectId,
        projectId,
        projectName: access.name,
        traceId,
      });
    }
    await tx
      .update(tables.project)
      .set({ updatedAt: new Date() })
      .where(eq(tables.project.id, projectId));
  });
}
