import { describe, expect, it } from "vitest";
import { BatchLimitError, buildBatchFile, splitBatchResults } from "../src/batch";

const line = (id: string) => ({
  custom_id: id,
  method: "POST" as const,
  url: "/v1/chat/completions" as const,
  body: { model: "m" },
});

describe("batch files", () => {
  it("builds one JSON line per request", () => {
    const f = buildBatchFile([line("S01_SH01:start"), line("S03_SH05:end")]);
    expect(f.count).toBe(2);
    expect(
      f.jsonl
        .trim()
        .split("\n")
        .map((l) => (JSON.parse(l) as { custom_id: string }).custom_id),
    ).toEqual(["S01_SH01:start", "S03_SH05:end"]);
  });

  it("rejects duplicates, mixed endpoints and empty batches", () => {
    expect(() => buildBatchFile([line("a"), line("a")])).toThrow(BatchLimitError);
    expect(() => buildBatchFile([line("a"), { ...line("b"), url: "/v1/images/edits" }])).toThrow(
      /same endpoint/,
    );
    expect(() => buildBatchFile([])).toThrow(BatchLimitError);
  });

  it("rejects files over 200 MB", () => {
    const big = { ...line("x"), body: { blob: "a".repeat(201 * 1024 * 1024) } };
    expect(() => buildBatchFile([big])).toThrow(/file IDs or URLs/);
  });

  it("matches results by custom_id in any order and lists what is missing", () => {
    const out = [
      JSON.stringify({
        custom_id: "c",
        response: { status_code: 200, body: { ok: 3 } },
        error: null,
      }),
      JSON.stringify({
        custom_id: "a",
        response: { status_code: 200, body: { ok: 1 } },
        error: null,
      }),
    ].join("\n");
    const err = JSON.stringify({
      custom_id: "b",
      response: null,
      error: { code: "x", message: "expired" },
    });
    const r = splitBatchResults(["a", "b", "c", "d"], out, err);
    expect([...r.succeeded.keys()].sort()).toEqual(["a", "c"]);
    expect(r.failed.get("b")?.message).toBe("expired");
    expect(r.missing).toEqual(["d"]);
  });
});
