/**
 * pnpm db:restore-drill: prove the database can be restored (KICKOFF Phase 9).
 *
 * 1. pg_dump the database in DATABASE_URL_UNPOOLED as plain SQL, with a pg_dump that matches the
 *    server's major version (Docker image, nothing to install). Railway adds a private column
 *    option (pg_attver) that standard Postgres rejects; those lines are removed, which is exactly
 *    what restoring a Railway backup anywhere else needs. Saved gzipped as backups/*.sql.gz.
 * 2. Restore it into a throwaway Postgres container (never the source, never the dev database).
 * 3. Compare the exact row count of every table, and time the restore.
 * 4. Remove the container. The dump is deleted unless --keep-dump is given (backups/ is
 *    gitignored: it holds tenant data).
 *
 * Railway keeps its own daily backups; this drill proves a dump we take is complete and
 * restorable outside Railway.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { loadRootEnv } from "@storyforge/server-kit";
import pg from "pg";

loadRootEnv();
const source = process.env.DATABASE_URL_UNPOOLED;
if (!source) {
  console.error("Set DATABASE_URL_UNPOOLED (owner connection) to run the drill.");
  process.exit(1);
}
const IMAGE = "postgres:18.1-alpine";
const NAME = `sf-restore-drill-${Date.now()}`;
const PORT = 55432;
const keep = process.argv.includes("--keep-dump");
const MINUTES = 60_000;

/** Run docker with a hard timeout, so the drill can never hang. */
function docker(args: string[], opts: { input?: Buffer; minutes?: number } = {}): Buffer {
  const r = spawnSync("docker", args, {
    input: opts.input,
    maxBuffer: 1024 * 1024 * 1024,
    timeout: (opts.minutes ?? 5) * MINUTES,
  });
  if (r.error) throw new Error(`docker ${args[0]} did not finish: ${r.error.message}`);
  if (r.status !== 0)
    throw new Error(
      `docker ${args.slice(0, 2).join(" ")} failed: ${r.stderr.toString().slice(0, 500)}`,
    );
  return r.stdout;
}

async function counts(url: string): Promise<Map<string, number>> {
  const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 20_000 });
  await c.connect();
  const tables = await c.query<{ t: string }>(
    "select format('%I.%I', schemaname, tablename) as t from pg_tables where schemaname = 'public' order by 1",
  );
  const out = new Map<string, number>();
  for (const { t } of tables.rows) {
    const r = await c.query<{ n: string }>(`select count(*) as n from ${t}`);
    out.set(t, Number(r.rows[0]?.n ?? 0));
  }
  await c.end();
  return out;
}

const t0 = Date.now();
console.log(`1/4 Dumping with pg_dump from ${IMAGE}…`);
const raw = docker([
  "run",
  "--rm",
  IMAGE,
  "pg_dump",
  "--format=plain",
  "--no-owner",
  "--no-privileges",
  source,
]);
const lines = raw.toString("utf8").split("\n");
const kept = lines.filter((l) => !/ALTER COLUMN .* SET \(pg_attver=\d+\);$/.test(l));
const dump = Buffer.from(kept.join("\n"));
mkdirSync("backups", { recursive: true });
const file = `backups/storyforge-${new Date().toISOString().replace(/[:.]/g, "-")}.sql.gz`;
writeFileSync(file, gzipSync(dump));
console.log(
  `    ${(statSync(file).size / 1024).toFixed(0)} KB gzipped, ${lines.length - kept.length} Railway-only lines removed, ${((Date.now() - t0) / 1000).toFixed(1)} s`,
);

console.log("2/4 Starting a throwaway Postgres…");
docker(["run", "-d", "--name", NAME, "-e", "POSTGRES_PASSWORD=drill", "-p", `${PORT}:5432`, IMAGE]);
try {
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) {
    ready =
      spawnSync("docker", ["exec", NAME, "pg_isready", "-U", "postgres", "-h", "127.0.0.1"])
        .status === 0;
    if (!ready) await new Promise((res) => setTimeout(res, 1000));
  }
  if (!ready) throw new Error("The throwaway Postgres did not start");

  console.log("3/4 Restoring…");
  const t1 = Date.now();
  // Roles that row-level security policies name must exist before the restore.
  docker([
    "exec",
    NAME,
    "psql",
    "-U",
    "postgres",
    "-q",
    "-c",
    "create role storyforge_app nologin",
  ]);
  docker(
    ["exec", "-i", NAME, "psql", "-U", "postgres", "-d", "postgres", "-q", "-v", "ON_ERROR_STOP=1"],
    {
      input: dump,
    },
  );
  const restoreSeconds = (Date.now() - t1) / 1000;

  console.log("4/4 Comparing every table…");
  const [a, b] = await Promise.all([
    counts(source),
    counts(`postgresql://postgres:drill@localhost:${PORT}/postgres`),
  ]);
  const diffs = [...a]
    .filter(([t, n]) => b.get(t) !== n)
    .map(([t, n]) => `${t}: source ${n}, restored ${b.get(t) ?? "missing"}`);
  const rows = [...a.values()].reduce((x, y) => x + y, 0);
  console.log(`    ${a.size} tables, ${rows} rows. Restore took ${restoreSeconds.toFixed(1)} s.`);
  if (diffs.length) {
    console.error(`FAIL: ${diffs.length} tables differ:\n  ${diffs.slice(0, 20).join("\n  ")}`);
    process.exitCode = 1;
  } else
    console.log(
      `PASS: every table matches. Whole drill ${((Date.now() - t0) / 1000).toFixed(1)} s.`,
    );
} finally {
  spawnSync("docker", ["rm", "-f", NAME]);
  if (keep) console.log(`Dump kept at ${file}`);
  else rmSync(file, { force: true });
}
