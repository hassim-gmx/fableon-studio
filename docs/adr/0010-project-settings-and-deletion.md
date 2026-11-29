# ADR-0010: Project settings and deleting a project

- Status: accepted
- Date: 2026-11-29

## Context
Creators could not rename a project, change its cost cap or team after creating it (the API
existed, the screen did not), and could not delete a project at all. The owner chose permanent
deletion with no restore window.

## Decision
- A Settings view in the project rail: name (owners and editors), cost cap with spend so far
  (owner or organisation admin; never below what is already spent), team roles, what the AI has
  learned, and a delete section.
- `DELETE /v1/projects/:id` with the project name typed as confirmation; owner or organisation
  admin only. It is refused while anything is being made (a keyframe run, a board, a library
  reference, the planner, an export), so no paid work keeps running for a hidden project.
- Deleting marks the project `archived` at once. `getAccess` treats it as missing, so every route
  returns 404 and every list leaves it out. Workflows waiting for a person (intake, library,
  storyboards, boards, assets, runs) are terminated.
- `projectPurgeWorkflow` (text queue, resilient retry) deletes the project's own files (planner
  versions, export ZIPs and manifests) and then the project row, whose foreign keys cascade to
  every table that belongs to it. It only purges an archived project and is a no-op once done.
- Kept on purpose: `usage_log` (billing and spend history) and `audit_event` (append-only); neither
  has a foreign key to the project.

## Consequences
- No schema change: the existing `archived` status is the deleted state.
- Images, masks and boards are content-addressed and may be shared within an organisation, so
  they stay in storage after a delete (HACKATHON-SHORTCUT). Production fix: a scheduled sweep that
  deletes objects no row references.
