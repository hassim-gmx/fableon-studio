import { z } from "zod";
import { projectStep } from "../enums";

/** API contracts for Phase 1: organisation, members, projects, activity. */

export const MAX_PLANNER_BYTES = 20 * 1024 * 1024;

/** Only 16:9 is enabled; the brief requires it and every builder assumes it. */
export const projectFormat = z.object({
  aspect: z.literal("16:9"),
  fps: z.literal(24),
});

export const memberRole = z.enum(["org_admin", "member"]);
export const projectRole = z.enum(["owner", "editor", "reviewer", "viewer"]);
export type ProjectRole = z.infer<typeof projectRole>;

export const memberDto = z.object({
  id: z.uuid(),
  displayName: z.string(),
  email: z.string(),
  title: z.string().nullable(),
  role: memberRole,
});
export type MemberDto = z.infer<typeof memberDto>;

export const meDto = z.object({
  member: memberDto,
  organization: z.object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    memberCount: z.number().int(),
  }),
});
export type MeDto = z.infer<typeof meDto>;

export const createProjectInput = z.object({
  name: z.string().trim().min(1, "Give the project a name").max(120),
  format: projectFormat.default({ aspect: "16:9", fps: 24 }),
  budgetCapUsd: z.number().positive().max(100_000).nullable(),
  teamMemberIds: z.array(z.uuid()).max(50).default([]),
  planner: z.object({
    fileName: z.string().trim().min(1).max(200),
    bytes: z.number().int().positive().max(MAX_PLANNER_BYTES, "The planner PDF can be up to 20 MB"),
    contentType: z.literal("application/pdf"),
  }),
});
export type CreateProjectInput = z.infer<typeof createProjectInput>;

export const updateProjectInput = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    budgetCapUsd: z.number().positive().max(100_000).nullable().optional(),
    team: z
      .array(z.object({ memberId: z.uuid(), role: projectRole.exclude(["owner"]) }))
      .max(50)
      .optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type UpdateProjectInput = z.infer<typeof updateProjectInput>;

/** Deleting a project is confirmed by typing its name. */
export const deleteProjectInput = z.object({ confirmName: z.string().trim().min(1).max(120) });
export type DeleteProjectInput = z.infer<typeof deleteProjectInput>;

export const plannerUpload = z.object({
  key: z.string(),
  url: z.url(),
  method: z.literal("PUT"),
  headers: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
});
export type PlannerUpload = z.infer<typeof plannerUpload>;

export const confirmPlannerInput = z.object({ key: z.string().min(1).max(300) });

export const stepState = z.enum(["done", "current", "waiting", "locked"]);
export const stepStatus = z.object({
  step: projectStep,
  label: z.string(),
  state: stepState,
  /** Short status under the label in the rail, for example "Planner read" or "3 of 22 approved". */
  meta: z.string(),
});
export type StepStatus = z.infer<typeof stepStatus>;

export const teamMemberDto = memberDto.extend({ projectRole });
export type TeamMemberDto = z.infer<typeof teamMemberDto>;

export const plannerDto = z.object({
  version: z.number().int(),
  fileName: z.string(),
  bytes: z.number().int(),
  status: z.enum(["uploaded", "parsing", "parsed", "failed", "approved"]),
  uploadedAt: z.iso.datetime(),
});

/** What a project card shows: the planner's own words and, once one exists, its best image. */
export const projectCoverDto = z.object({
  /** A short-lived link to a keyframe, panel or the style frame; null before any image exists. */
  imageUrl: z.url().nullable(),
  logline: z.string().nullable(),
  scenes: z.array(z.object({ code: z.string(), name: z.string(), time: z.string() })).max(6),
  cast: z.array(z.string()).max(4),
});
export type ProjectCoverDto = z.infer<typeof projectCoverDto>;

export const projectSummaryDto = z.object({
  id: z.uuid(),
  name: z.string(),
  status: z.enum(["draft", "active", "finished", "archived"]),
  currentStep: projectStep,
  stepIndex: z.number().int().min(0).max(8),
  stage: z.string(),
  stageTone: z.enum(["info", "warn", "pass"]),
  summary: z.string().nullable(),
  team: z.array(teamMemberDto),
  openComments: z.number().int(),
  needsMyReview: z.boolean(),
  createdById: z.uuid().nullable(),
  updatedAt: z.iso.datetime(),
  cover: projectCoverDto,
});
export type ProjectSummaryDto = z.infer<typeof projectSummaryDto>;

export const projectDetailDto = projectSummaryDto.extend({
  aspect: z.string(),
  fps: z.number().int(),
  budgetCapUsd: z.number().nullable(),
  spentUsd: z.number(),
  planner: plannerDto.nullable(),
  steps: z.array(stepStatus),
  myRole: projectRole.nullable(),
  canEdit: z.boolean(),
  /** Owner or organisation admin: may change the budget and team, and delete the project. */
  canManage: z.boolean(),
  createdAt: z.iso.datetime(),
  onlineMemberIds: z.array(z.uuid()),
});
export type ProjectDetailDto = z.infer<typeof projectDetailDto>;

export const projectListQuery = z.object({
  tab: z.enum(["all", "review", "mine", "done"]).default("all"),
  q: z.string().trim().max(100).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(24),
});
export type ProjectListQuery = z.infer<typeof projectListQuery>;

export const projectListDto = z.object({
  items: z.array(projectSummaryDto),
  nextCursor: z.string().nullable(),
  counts: z.object({
    all: z.number().int(),
    review: z.number().int(),
    mine: z.number().int(),
    done: z.number().int(),
  }),
});
export type ProjectListDto = z.infer<typeof projectListDto>;

export const activityDto = z.object({
  id: z.uuid(),
  actor: memberDto.pick({ id: true, displayName: true }).nullable(),
  action: z.string(),
  text: z.string(),
  projectId: z.uuid().nullable(),
  projectName: z.string().nullable(),
  at: z.iso.datetime(),
});
export type ActivityDto = z.infer<typeof activityDto>;
