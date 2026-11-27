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
| | **Total** | **20** | **29,325** | **25,165** | **6** | **0.4444** |

Remaining: about $49.56 of $50.
