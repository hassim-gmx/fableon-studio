# ADR-0009: One redraw fixes everything, a project memory of corrections, emotion strength

- Status: accepted
- Date: 2026-11-29

## Context
Measured on the sample project before this change: 23 panel edits, 15 still failing after the
edit (65%). Most failed checks were framing (20), continuity (15) and wardrobe/props (7). Causes:
- An edit keeps Image 1's composition, so whole-picture problems (framing, missing characters,
  wrong place) could not be fixed by an edit, and "Fix all" sent one instruction and one area.
- Redraws of the same version reused the gateway cache key (`variant` = attempt, always 1 for a
  person's change), so asking again could return the same image.
- Named emotions came out at full strength ("scared" drawn as terror); nothing told the model or
  the reviewer how strong the planner wanted them.
- Nothing carried a correction from one shot to the next, so the same mistake came back.

## Decision
- `planFix` (packages/review) turns the selected checks ("all" or named ones) into one plan:
  whole-picture checks (needed, characters, framing, location_time, story_rules) mean a fresh
  draw from the references with every fix numbered; local problems with regions mean one patch
  over their combined area; local problems without regions mean one whole-frame touch-up. The
  automatic fix always selects all; the "Fix all" chip and a check's own fix send `fixChecks`
  through API, workflow signal and activity.
- Each draw states why the version it replaces failed (`[AVOID]` / `[WRONG NOW]`). A fresh draw
  also gets the previous shot's current panel for continuity. After two failed versions in a row a
  fresh draw uses medium quality instead of low.
- The cache variant is the version number being created (panels) or the row attempt (keyframes),
  so each new version is a new request; an activity retry before the row is saved still hits the
  cache.
- `emotionIntensity` (packages/bible) works out a strength from 1 to 5 from the planner's emotion
  and delivery words, capped at 4 unless a story rule allows peak emotion; pretending is drawn as a
  clear, theatrical 3. A person can set `emotionIntensity` in a shot file. Prompts carry
  `[STRENGTH]` and forbid grimaces and bared teeth; reviewers grade expression against the stated
  strength ("stronger than asked"). The strength shows in the panel's Details tab.
- Framing names are expanded into concrete rules ("Close-up: the face fills most of the frame…").
- New tenant table `lesson` (migration 0006, RLS like every tenant table). Reviews add lessons
  (filed under the character named, the shot size, or the film); a person's own change is filed
  under that shot; people can add or remove rules (API `/v1/projects/:id/lessons`, audited). The
  five most frequent lessons for a shot's subjects go into its prompts (`[LEARNED]`) and the four
  most frequent into its review ("Known problems to check closely").
- The database pool now has an error handler and TCP keepalive. Before this, an idle connection
  closed by Railway's proxy crashed the process (found during the verification run).

## Consequences
- Verification on real failed panels (`pnpm verify:redraw`): see docs/PROGRESS.md for the numbers.
- Lesson hits are counted per review, so a retried review activity can count one twice. They only
  rank lessons, so this is accepted.
- A fresh redraw costs about the same as a whole-frame edit at low quality; escalated redraws cost
  more (medium), and only after two failures in a row.
