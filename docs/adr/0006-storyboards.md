# ADR-0006: Storyboards: one workflow per scene, one review call per board, boards composed in code

- Status: accepted
- Date: 2026-11-28

## Context
Phase 4 turns the approved Bible and library into one storyboard per scene (KICKOFF 6.3). Panels must
stay on model, every change must be cheap and reversible, text must never come from the image model,
and many projects run at once.

## Decision
- `storyboardsWorkflow` per project runs the pilot scene (S01) first, then every other scene in
  parallel, each as a child `sceneBoardWorkflow` keyed `board-{sceneId}`. Later scenes add the
  approved pilot panel that shares their location and most cast as an extra reference.
- Panel prompts are slot-based (`@storyforge/bible` `panelPrompt`) with at most 6 library refs
  (style frame, cast, environment or location, close-up faces) plus the base and pilot panels.
- One vision call reviews a whole scene (every panel at high detail, references at low detail).
  A single-panel re-review sends its neighbours as context only. Expression and continuity warn;
  other checks fail (`panelPasses`).
- Failing panels are fixed automatically as an edit of the failing version with the reviewer's
  fixDelta, capped at 2 attempts (ADR-0003), then the board goes to a person (`needs_human`).
- A person's change is a signal: whole panel, or one area (a code-made mask; only that rectangle
  is redrawn). Revert moves `shot.current_panel_version_id` and reuses that version's review:
  no model call, no cost.
- The board PNG is composed in code (`@storyforge/compose`: satori + resvg + sharp) on its own
  `compose` queue, content-addressed in object storage, and recorded as a `board_version` with the
  exact panel versions it shows. Recomposing costs nothing.
- The API only reads state and sends signals; scene status is written at once so the screen never
  looks idle.

## Consequences
- A scene costs about panels x $0.045 plus one review; the sample is about $0.85 before fixes.
- Panel and board writes are idempotent per workflow step; a stopped run resumes with
  `ALLOW_DUPLICATE_FAILED_ONLY` and keeps drawn panels.
- Compose work (CPU, native code) scales separately from model queues.
- Watch: one review call per scene grows with panel count; above about 12 panels split the call.

## Addendum (28 Nov): edits change only what was asked
Redraws re-sent the full panel prompt and every reference, so the model repainted the whole frame
and new problems appeared; the reviewer then judged the new image from scratch, so passing checks
flipped. Now:
- An edit uses `panelEditPrompt`: only the change, a keep list (checks that passed), and every
  earlier change along the version chain (the panel's memory). References are cut to the cast.
- The reviewer returns a `region` per problem. Automatic fixes and picked suggestions are masked
  to those regions (`problemArea`), so pixels outside stay as they were. Free-text changes without
  an area are unmasked but still use the edit prompt.
- A re-review sees the earlier version, the requested change and what passed before, and may only
  fail a previously passing check if the edit visibly broke it.

## Addendum 2 (28 Nov): patch edits
Even with a mask, the image model re-renders the whole frame, so a hand fix could change a face.
A change to one area is now a patch: only a crop around the area (with context) goes to the model,
edited at a small size with at most 2 character references, and the result is pasted back in code
with a feathered edge (`@storyforge/compose` `patchInput` / `patchApply`). Pixels outside the area
are the original pixels. When no area is given, a cheap low-detail vision call (`panel locate`)
finds it; a change that affects the whole frame still redraws the panel. Fine-tuning the image model
is not needed: the Bible is the knowledge, the library is the reference data, and the version chain
is the memory.
