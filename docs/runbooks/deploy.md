# Deploys

## Order

1. Migrations first (`pnpm db:migrate`, the Railway release command). Migrations only add: new
   tables, nullable columns, new enum values. Removing a column takes two releases (stop using it,
   then drop it).
2. Workers, then the API, then the web app.

## Blue/green

- **API** (stateless): start the new version beside the old one, pass `/readyz`, shift traffic,
  keep the old one for 15 minutes, then stop it. Open live-update streams reconnect on their own
  with Last-Event-ID and replay what they missed.
- **Workers**: start new workers on the same task queues, then stop the old ones gracefully
  (SIGTERM: in-flight activities finish). The chaos test (`packages/workflows/test/chaos.test.ts`)
  proves a run survives every worker being replaced mid-run without drawing anything twice.
- **Web** (Vercel): preview deploy, then promote.

## Changing workflow code safely

Workflows replay their history on whichever worker picks them up. A change that alters the order
or number of commands (activities, timers, child workflows) in a running workflow must use
`patched()`:

```ts
if (patched("keyframe-review-memory")) { /* new path */ } else { /* old path */ }
```

Remove the old branch once no run that started before the change is still open. Changing an
activity's code, or retry options, needs no patch. Each worker's identity includes the build
(`GIT_SHA`), so a workflow's history shows which deploy ran each step.

## Rollback

Redeploy the previous image. Migrations are additive, so the old code runs on the new schema.
