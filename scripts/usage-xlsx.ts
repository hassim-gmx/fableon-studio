/**
 * pnpm usage:xlsx: write usage-log_example.xlsx from the usage ledger, in the brief's columns
 * (time, shot_id, step, model, input_tokens, output_tokens, images, gpu_seconds, cost_usd, note).
 *
 * Every model call already writes one usage_log row, so the sheet is generated, never typed by
 * hand, and cannot miss a call. Sources: the owner connection in .env (DATABASE_URL_UNPOOLED) plus
 * any extra databases in USAGE_EXTRA_DATABASE_URLS (comma separated, e.g. the local Docker one).
 * Calls made before the switch to Railway (Neon, 27 Nov) are added from docs/SPEND.md as summary
 * rows, marked in the note column.
 */
import { loadRootEnv } from "@storyforge/server-kit";
import ExcelJS from "exceljs";
import pg from "pg";

loadRootEnv();

interface Row {
  time: Date;
  shot_id: string;
  step: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  images: number;
  gpu_seconds: string;
  cost_usd: string;
  cache_hit: boolean;
  lane: string;
  attempt: number;
}

const sources = [
  { name: "hosted", url: process.env.DATABASE_URL_UNPOOLED },
  ...(process.env.USAGE_EXTRA_DATABASE_URLS ?? "")
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean)
    .map((url, i) => ({ name: `extra-${i + 1}`, url })),
].filter((s): s is { name: string; url: string } => Boolean(s.url));

/** Calls on the first database (Neon), which is no longer connected. From docs/SPEND.md. */
const EARLIER = [
  {
    time: "2026-11-27T21:30:00+05:30",
    step: "smoke",
    model: "gpt-image-2.6-sunburst",
    input: 26,
    output: 824,
    images: 1,
    cost: 0.0265,
    shot: "SMOKE",
  },
  {
    time: "2026-11-27T21:45:00+05:30",
    step: "model spike",
    model: "gpt-image-2.6-sunburst / gpt-6.2-sol",
    input: 1562,
    output: 1328,
    images: 2,
    cost: 0.0548,
    shot: "SPIKE",
  },
  {
    time: "2026-11-27T22:10:00+05:30",
    step: "model spike",
    model: "gpt-image-2.6-sunburst / gpt-6.2-sol",
    input: 10844,
    output: 1759,
    images: 3,
    cost: 0.1421,
    shot: "SPIKE",
  },
];

const rows: (Row & { source: string })[] = [];
const failed: string[] = [];
for (const s of sources) {
  const client = new pg.Client({ connectionString: s.url, connectionTimeoutMillis: 45_000 });
  // A connection the proxy drops must not crash the script before it can report.
  client.on("error", () => undefined);
  try {
    await client.connect();
    const res = await client.query<Row>(
      `select time, shot_id, step, model, input_tokens, output_tokens, images, gpu_seconds, cost_usd,
              cache_hit, lane, attempt
       from usage_log order by time`,
    );
    rows.push(...res.rows.map((r) => ({ ...r, source: s.name })));
  } catch (err) {
    console.error(`Could not read ${s.name}: ${(err as Error).message}`);
    failed.push(s.name);
  } finally {
    await client.end().catch(() => undefined);
  }
}
// Never overwrite the sheet with part of the ledger.
if (failed.length) {
  console.error(`Not writing usage-log_example.xlsx: ${failed.join(", ")} could not be read.`);
  process.exit(1);
}

const wb = new ExcelJS.Workbook();
const log = wb.addWorksheet("usage-log");
log.columns = [
  { header: "time", key: "time", width: 20 },
  { header: "shot_id", key: "shot_id", width: 22 },
  { header: "step", key: "step", width: 18 },
  { header: "model", key: "model", width: 26 },
  { header: "input_tokens", key: "input_tokens", width: 13 },
  { header: "output_tokens", key: "output_tokens", width: 14 },
  { header: "images", key: "images", width: 8 },
  { header: "gpu_seconds", key: "gpu_seconds", width: 12 },
  { header: "cost_usd", key: "cost_usd", width: 11 },
  { header: "note", key: "note", width: 48 },
];
log.getRow(1).font = { bold: true };

const ist = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000);
for (const e of EARLIER) {
  log.addRow({
    time: ist(new Date(e.time)),
    shot_id: e.shot,
    step: e.step,
    model: e.model,
    input_tokens: e.input,
    output_tokens: e.output,
    images: e.images,
    gpu_seconds: 0,
    cost_usd: e.cost,
    note: "Earlier database (Neon), totals for the run from docs/SPEND.md",
  });
}
for (const r of rows) {
  const notes = [
    r.cache_hit ? "cache hit (no charge)" : "",
    r.attempt > 1 ? `attempt ${r.attempt}` : "",
    r.lane !== "live" ? `${r.lane} lane` : "",
    r.source !== "hosted" ? "local test" : "",
  ].filter(Boolean);
  log.addRow({
    time: ist(r.time),
    shot_id: r.shot_id,
    step: r.step,
    model: r.model,
    input_tokens: r.input_tokens,
    output_tokens: r.output_tokens,
    images: r.images,
    gpu_seconds: Number(r.gpu_seconds),
    cost_usd: Number(r.cost_usd),
    note: notes.join(", "),
  });
}
log.getColumn("time").numFmt = "yyyy-mm-dd hh:mm:ss";
log.getColumn("cost_usd").numFmt = "0.0000";
const last = log.rowCount;
const totalRow = log.addRow({
  step: "Total",
  cost_usd: { formula: `SUM(I2:I${last})` },
  images: { formula: `SUM(G2:G${last})` },
  input_tokens: { formula: `SUM(E2:E${last})` },
  output_tokens: { formula: `SUM(F2:F${last})` },
});
totalRow.font = { bold: true };
log.views = [{ state: "frozen", ySplit: 1 }];
log.autoFilter = { from: "A1", to: `J${last}` };

// Cost per shot tag (shared tags like PLAN, STYLE and LIBRARY:<id> are allocated to shots in the
// export's cost-per-shot.csv in Phase 8).
const perShot = new Map<string, { calls: number; images: number; cost: number }>();
for (const e of EARLIER) {
  const p = perShot.get(e.shot) ?? { calls: 0, images: 0, cost: 0 };
  perShot.set(e.shot, { calls: p.calls + 1, images: p.images + e.images, cost: p.cost + e.cost });
}
for (const r of rows) {
  const p = perShot.get(r.shot_id) ?? { calls: 0, images: 0, cost: 0 };
  perShot.set(r.shot_id, {
    calls: p.calls + 1,
    images: p.images + r.images,
    cost: p.cost + Number(r.cost_usd),
  });
}
const shots = wb.addWorksheet("cost-per-shot");
shots.columns = [
  { header: "shot_id", key: "shot", width: 26 },
  { header: "calls", key: "calls", width: 8 },
  { header: "images", key: "images", width: 8 },
  { header: "cost_usd", key: "cost", width: 11 },
];
shots.getRow(1).font = { bold: true };
for (const [shot, v] of [...perShot].sort((a, b) => b[1].cost - a[1].cost))
  shots.addRow({ shot, ...v, cost: Math.round(v.cost * 10_000) / 10_000 });
shots.getColumn("cost").numFmt = "0.0000";

const total =
  EARLIER.reduce((a, e) => a + e.cost, 0) + rows.reduce((a, r) => a + Number(r.cost_usd), 0);
await wb.xlsx.writeFile("usage-log_example.xlsx");
console.log(
  `usage-log_example.xlsx: ${rows.length + EARLIER.length} rows, total ${total.toFixed(4)} USD of ${process.env.BUDGET_CAP_USD ?? "50"}.`,
);
