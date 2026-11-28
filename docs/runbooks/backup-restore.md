# Backup and restore

## Backups

- **Railway Postgres** keeps automatic daily backups (Railway dashboard > database > Backups).
- **Our own dump**, restorable outside Railway: `pnpm db:restore-drill --keep-dump` writes
  `backups/storyforge-<time>.sql.gz` (gitignored: it holds tenant data). Copy it to cold storage.
- **Object storage** (images, boards, exports) is content-addressed and never overwritten; enable
  bucket versioning and lifecycle on the production bucket.

## Restore drill (run monthly and before every launch)

```sh
pnpm db:restore-drill
```

It dumps the database in `DATABASE_URL_UNPOOLED` with a matching `pg_dump` (Docker), removes
Railway's private `pg_attver` column options, restores into a throwaway Postgres container,
compares the exact row count of every table, prints the restore time, and removes the container.
Last run (28 Nov 2026): 44 tables, 1,039 rows, all matching; restore 0.5 s, drill 90 s.

## Restoring for real

1. Stop the API and workers (scale to zero) so nothing writes.
2. Create the target database; create the runtime role (`pnpm db:app-role`).
3. `gunzip -c backups/<file>.sql.gz | psql "$TARGET_URL" -v ON_ERROR_STOP=1`
4. Point `DATABASE_URL` and `DATABASE_URL_UNPOOLED` at the target; run `pnpm db:migrate` (no-op if
   current); start the API and workers.
5. Running Temporal workflows resume from their own history. Runs whose rows were lost show as
   stopped in the monitor and can be resumed; keyframes already made are reused, not redrawn.
