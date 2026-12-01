# OpenAI key usage log

Every time the hackathon OpenAI key is used during development, the run is added here with its
tokens and cost. Costs use the gateway's per-token rates in `packages/gateway/config/models.json`
(still placeholders until official prices are confirmed, ADR-0001). The source of truth is the
`usage_log` table; `pnpm spend` prints the totals from it.

Budget: $50 (hard stop at $45).

| Date (IST) | What | Calls | Input tokens | Output tokens | Images | Cost (USD) |
| --- | --- | --- | --- | --- | --- | --- |
| 27 Nov | Smoke test image (`pnpm smoke`, Neon) | 1 | 26 | 824 | 1 | 0.0265 |
| 27 Nov | Model spike, run 1 (Neon) | 4 | 1,562 | 1,328 | 2 | 0.0548 |
| 27 Nov | Model spike, run 2 (Neon) | 6 | 10,844 | 1,759 | 3 | 0.1421 |
| 27 Nov | Phase 2: record sample-planner fixtures (local) | 2 | 5,631 | 7,388 | 0 | 0.0809 |
| 27 Nov | Phase 2: end-to-end intake test (local) | 2 | 5,631 | 6,936 | 0 | 0.0701 |
| 27 Nov | Cache hits (smoke on Railway, Phase 2 rerun) | 3 | 0 | 0 | 0 | 0.0000 |
| 27 Nov | Your planner upload in the browser (Railway): plan parse + Bible | 2 | 5,631 | 6,930 | 0 | 0.0700 |
| 28 Nov | Phase 3: live check of the library up to the style frame (3 drafts + 3 reviews, local) | 6 | 2,157 | 2,222 | 3 | 0.0609 |
| 28 Nov | Your library run in the browser (Railway): 24 drafts, 8 fixes, 32 reviews, 1 lock, 1 caption | 66 | n/a | n/a | 33 | 1.3005 |
| 28 Nov | Your library run, continued (Railway): drafts, fixes, final versions, reviews, captions | 77 | n/a | n/a | 43 | 2.2486 |
| 28 Nov | Your storyboard run, scene 1 (Railway): 7 panels, 5 automatic fixes, 3 board reviews | 15 | 105,848 | 8,927 | 12 | 0.8676 |
| 28 Nov | Your panel changes on scene 1 (Railway): 5 redraws, 5 panel reviews | 10 | 51,177 | 5,866 | 5 | 0.3741 |
| 28 Nov | Your storyboard runs, scenes 2 and 3 plus changes (Railway): 10 panels, 12 fixes, 3 area edits, 4 reviews | 29 | 186,643 | 24,389 | 20 | 1.4980 |
| 28 Nov | Your last panel changes before approving the boards (Railway): patches, locates, fixes, reviews | 8 | 29,489 | 3,982 | 3 | 0.2031 |
| 28 Nov | Keyframe run 1, S01 (Railway): 7 keyframes at standard quality, then stopped by a usage-tag bug before review | 7 | 53,222 | 3,528 | 7 | 0.5207 |
| 28 Nov | Keyframe run 1, S01 resumed (Railway): S01_SH03 end frame, one fix, 2 scene reviews | 4 | 34,853 | 5,589 | 2 | 0.2039 |
| 28 Nov | Keyframe run 1, S02 and S03 (Railway): 11 keyframes and fixes, reviews | 15 | 117,654 | 14,319 | 11 | 0.9324 |
| 29 Nov | Redraw verification (`pnpm verify:redraw`, Railway): 5 panel redraws, 5 reviews | 10 | 62,536 | 7,846 | 5 | 0.4684 |
| 1 Dec | Patch size fix check on live (pitch clip 2): Fix all on original Wolf S01_SH07, 1 patch, 1 review | 2 | 9,938 | 1,083 | 1 | 0.0613 |
| | **Total** | **269** | | | **151** | **9.1839** |

Remaining: about $40.96 of $50 (ledger). Keyframe run 1 in total: 29 calls, $1.8685 (estimate $1.98), 19 keyframes: 16 passed, 3 need a person.

Note: panels cost about $0.064 each (up to 7 reference images per call), above the $0.045 estimate.

Every call is also in `usage-log_example.xlsx` (brief columns), regenerated with `pnpm usage:xlsx`.
