# ADR-0007: Keyframe runs on the live lane, scene by scene

- Status: accepted
- Date: 2026-11-28

## Context
Phase 6 turns approved boards into keyframes (KICKOFF 2.4 steps 8 and 9). A run is long, costs
money, must survive closed tabs and worker restarts, and must stop for people at the right points.

## Decision
- One `keyframe_run` row and one `keyframeRunWorkflow` per run. Only one active run per project.
- Inputs are frozen in `inputs_snapshot` first (Bible JSON and versions, approved panel per shot,
  locked library references), so later edits never change a running batch.
- Each scene: start frames in parallel, each end frame after its own start frame; one review call
  per scene with each keyframe's approved panel and the scene's other keyframes (the continuity
  pass); one automatic fix (two attempts in total, ADR-0003) as a patch or edit of the failed
  keyframe; then a gate when the flow asks for one (scene by scene, or after the pilot scene) or
  when more keyframes need a person than the chosen threshold. Continuing at a scene gate approves
  that scene's passed keyframes; failed ones wait for Review keyframes (Phase 7).
- A keyframe that cannot be drawn goes to `needs_human`; the run carries on. A budget stop (the
  gateway's run cap or project cap) ends the run as failed with a plain note.
- Every model call carries the run id, so `usage_log` gives the run's exact spend and the gateway
  enforces the run budget cap.
- Gate, finish, failure and cancel notify the project's owners, editors and reviewers through the
  Phase 5 outbox (in-app and email).
- The overnight (Batch) lane is shown on the pre-flight screen but refused by the API until V1.

## Consequences
- Keyframes per scene are as fast as the slowest panel plus two review calls.
- The run plan and estimate come from the same code (`runPlan`, `runEstimate`) on the screen and
  in the workflow, so the count never disagrees (sample: 19 with end frames, 17 without).

## Addendum (28 Nov): outages and resume
The first live run stopped after a 2-minute DNS outage (the Railway host did not resolve): every
activity used its 5 quick retries in about 30 seconds and even the final status write failed, so
the screen showed "Running" with no progress. Now:
- Activities in the library, storyboard and run workflows use `RESILIENT_RETRY` (back off to 2
  minutes, about 15 minutes in total), so an outage pauses work instead of ending it.
- A stopped run can be resumed under the same workflow id (`ALLOW_DUPLICATE_FAILED_ONLY`):
  `runPrepare` reports the keyframes already made; reviewed ones keep their result, drawn ones go
  straight to review, approved scenes and their gates are skipped. Nothing is drawn twice.
- The monitor reconciles: a run marked active whose workflow is gone is shown as stopped with a
  Resume button.

