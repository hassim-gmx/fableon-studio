/**
 * pnpm spend: OpenAI and GPU usage from usage_log, grouped by day, step and model, with totals
 * against the budget. Reads every tenant, so it uses the owner connection (DATABASE_URL_UNPOOLED).
 */
import { loadRootEnv } from "@storyforge/server-kit";
import pg from "pg";

loadRootEnv();
const url = process.env.DATABASE_URL_UNPOOLED;
if (!url) {
  console.error("Set DATABASE_URL_UNPOOLED (owner connection) to read spend across all tenants.");
  process.exit(1);
}
const cap = Number(process.env.BUDGET_CAP_USD ?? "50");

interface Row {
  day: string;
  step: string;
  model: string;
  calls: string;
  cached: string;
  input: string;
  output: string;
  images: string;
  cost: string;
}

const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 20_000 });
await client.connect();
try {
  const res = await client.query<Row>(`
    select to_char(time at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day, step, model,
           count(*) as calls, count(*) filter (where cache_hit) as cached,
           sum(input_tokens) as input, sum(output_tokens) as output, sum(images) as images,
           sum(cost_usd) as cost
    from usage_log group by 1, 2, 3 order by 1, 2, 3`);
  console.table(
    res.rows.map((r) => ({
      day: r.day,
      step: r.step,
      model: r.model,
      calls: Number(r.calls),
      cached: Number(r.cached),
      input: Number(r.input),
      output: Number(r.output),
      images: Number(r.images),
      usd: Number(Number(r.cost).toFixed(4)),
    })),
  );
  const total = res.rows.reduce((a, r) => a + Number(r.cost), 0);
  const pct = ((total / cap) * 100).toFixed(2);
  console.log(
    `Total ${total.toFixed(4)} USD of ${String(cap)} (${pct}%). Remaining ${(cap - total).toFixed(2)} USD.`,
  );
} finally {
  await client.end();
}
