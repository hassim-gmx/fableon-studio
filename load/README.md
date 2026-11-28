# Load tests (k6)

k6 is a standalone binary (`brew install k6`), not a project dependency.

| Script   | What it proves                            | Target                            |
| -------- | ----------------------------------------- | --------------------------------- |
| `api.js` | Studio reads under 1,000 concurrent users | p95 under 300 ms, under 1% errors |
| `sse.js` | Live updates held open                    | 10,000 streams per region         |

Each API instance holds up to `SSE_MAX_STREAMS` streams (default 12,000) and then answers 503,
so the load balancer sends new streams elsewhere. Presence heartbeats are pipelined in batches of
500, so one instance refreshes 10,000 streams in about 20 Redis round trips every 15 seconds.

Run against staging, never production, and with a test organisation:

```sh
k6 run -e API=https://api.staging.example -e TOKEN=$TOKEN -e PROJECT=$PROJECT load/api.js
k6 run -e API=https://api.staging.example -e TOKEN=$TOKEN -e PROJECT=$PROJECT -e VUS=3000 -e HOLD=300 load/sse.js
```

The `load` workflow in GitHub Actions runs `api.js` on demand (Actions > load > Run workflow).
