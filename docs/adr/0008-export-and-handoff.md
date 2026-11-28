# ADR-0008: Export built in code, streamed, and handed off by signed webhooks

- Status: accepted
- Date: 2026-11-28

## Context
Phase 8 ships the brief's deliverables (folder layout, review notes, usage log) plus the manifest
for the voice and video tracks. Exports hold hundreds of images; many projects export at once.
The project rules require approval for new dependencies.

## Decision
- No new dependencies. `@storyforge/compose` has a streaming ZIP writer (Node 22's `crc32` and raw
  deflate; images stored, text deflated), review-note PDFs (typeset with satori, rendered with
  resvg, embedded in a minimal one-page PDF), subtitles and cost reports.
- `exportWorkflow` runs the build on the compose pool. Files are read one at a time and the ZIP is
  streamed to object storage with multipart upload (8 MB parts), so memory stays flat. The ZIP's
  sha256 is computed while streaming; the manifest is also stored on its own.
- Only approved keyframes go in; anything left out is listed in README.txt and on the screen.
- `cost-per-shot.csv` allocates every shared call (plan, style, library, scene reviews) to the
  shots it serves, in micro-dollars with remainders assigned, so it totals the ledger exactly.
- Hand-off: one active https endpoint per track per organisation (admins only). Each delivery is
  HMAC-SHA256 signed with `TRACK_WEBHOOK_SECRET` (kept in the worker environment, referenced by
  `secret_ref`), carries the manifest with 15-minute links, is retried for about 15 minutes, and is
  recorded in `webhook_delivery`.

## Consequences
- Sample export: 70 files, 135 MB, built in about 17 seconds; both CSVs equal the ledger to the
  micro-dollar.
- Review-note PDFs are images: the same text ships in review-notes.json for search.
- Receivers must fetch within 15 minutes or ask for a new delivery (Send on the Export step).
