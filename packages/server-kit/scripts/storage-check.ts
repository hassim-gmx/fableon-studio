/* eslint-disable no-console -- a command-line script reports its results on the console */
/**
 * pnpm storage:check: proves the configured bucket works the way the app uses it: a signed
 * download of an existing image, a signed browser upload with CORS from the web app's origin,
 * and a server-side write and delete. Run with `railway run --service api -- pnpm storage:check`.
 */
import { ObjectStore } from "../src/storage";

const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
};
const store = new ObjectStore({
  endpoint: need("R2_ENDPOINT"),
  bucket: need("R2_BUCKET"),
  accessKeyId: need("R2_ACCESS_KEY_ID"),
  secretAccessKey: need("R2_SECRET_ACCESS_KEY"),
});
const origin = process.env.WEB_APP_URL ?? "http://localhost:3000";
const sample = process.argv[2];
const ok = (label: string, pass: boolean, detail = "") =>
  console.log(`${pass ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);

async function main() {
  let failures = 0;
  const check = (label: string, pass: boolean, detail = "") => {
    ok(label, pass, detail);
    if (!pass) failures += 1;
  };

  if (sample) {
    const url = await store.presignGet(sample, 300);
    const res = await fetch(url, { headers: { Origin: origin } });
    check("signed download of an existing image", res.ok, `HTTP ${res.status}`);
    check(
      "download readable by the web app (CORS)",
      res.headers.get("access-control-allow-origin") === origin ||
        res.headers.get("access-control-allow-origin") === "*",
      res.headers.get("access-control-allow-origin") ?? "no CORS header",
    );
  }

  const key = `health/storage-check-${Date.now()}.txt`;
  const putUrl = await store.presignPut(key, "text/plain", 300);
  const pre = await fetch(putUrl, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "PUT",
      "Access-Control-Request-Headers": "content-type",
    },
  });
  check("browser upload preflight (CORS)", pre.ok, `HTTP ${pre.status}`);
  const put = await fetch(putUrl, {
    method: "PUT",
    headers: { "Content-Type": "text/plain", Origin: origin },
    body: "ok",
  });
  check("signed browser upload", put.ok, `HTTP ${put.status}`);
  check("uploaded object exists", await store.exists(key));
  await store.delete(key);
  check("server-side delete", !(await store.exists(key)));

  if (failures > 0) process.exitCode = 1;
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? `${e.name}: ${e.message}` : e);
  process.exitCode = 1;
});
