"use client";

import type { ProjectDetailDto } from "@storyforge/shared";
import { Download, FileJson, Send } from "lucide-react";
import { useState } from "react";
import { usd } from "../../../../../../lib/format";
import {
  useCostReport,
  useExports,
  useSendToTrack,
  useSetTrack,
  useStartExport,
} from "../../../../../../lib/queries";

const TRACKS = [
  { key: "voice", label: "Voice track" },
  { key: "video", label: "Video track" },
] as const;

const pct = (v: number | null) => (v === null ? "–" : `${Math.round(v * 100)}%`);
const mb = (b: number | null) => (b === null ? "" : `${(b / 1024 / 1024).toFixed(1)} MB`);

/** Export and hand-off (mockup step 9): the ZIP in the brief's layout, the tracks, the cost. */
export function ExportStep({ p }: { p: ProjectDetailDto }) {
  const ex = useExports(p.id);
  const cost = useCostReport(p.id);
  const start = useStartExport(p.id);
  const send = useSendToTrack(p.id);
  const setTrack = useSetTrack(p.id);
  const [sendTo, setSendTo] = useState<("voice" | "video")[]>([]);
  const [editing, setEditing] = useState<Record<string, string>>({});
  const v = ex.data;
  const c = cost.data;
  const latest = v?.items[0];
  const building = latest && (latest.status === "queued" || latest.status === "building");
  const configured = (t: string) => v?.tracks.find((x) => x.track === t)?.url ?? null;

  return (
    <>
      <div className="vhead">
        <div>
          <h1>Export and hand off</h1>
          <p>
            Download the folders in the brief's layout, or send keyframes and subtitles straight to
            the voice and video tracks with shot timing attached.
          </p>
        </div>
        <div className="actions">
          {latest?.manifestUrl ? (
            <a className="btn" href={latest.manifestUrl} download="manifest.json">
              <FileJson size={14} aria-hidden /> Manifest
            </a>
          ) : null}
          {latest?.downloadUrl ? (
            <a className="btn primary" href={latest.downloadUrl}>
              <Download size={14} aria-hidden /> Download ZIP
            </a>
          ) : null}
        </div>
      </div>

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="stat">
          <div className="v num">{c ? usd(c.totalUsd) : "–"}</div>
          <div className="l">Total model spend</div>
        </div>
        <div className="stat">
          <div className="v num">
            {c?.perApprovedKeyframeUsd ? usd(c.perApprovedKeyframeUsd) : "–"}
          </div>
          <div className="l">Per approved keyframe ({c?.approvedKeyframes ?? 0} approved)</div>
        </div>
        <div className="stat">
          <div className="v num">{pct(c?.panelsFirstTimeRate ?? null)}</div>
          <div className="l">Panels right first time</div>
        </div>
        <div className="stat">
          <div className="v num">{c?.commentsResolved ?? "–"}</div>
          <div className="l">Comments resolved</div>
        </div>
      </div>

      <div className="split">
        <div className="stack">
          <div className="card pad stack">
            <h2>Export</h2>
            <p className="small muted">
              library/, storyboards/ (with review notes), keyframes/, subtitles/, manifest.json,
              usage-log.csv, cost-per-shot.csv, review-notes.json and comments.json. Only approved
              keyframes go in; anything left out is listed in README.txt.
            </p>
            {latest ? (
              <div className="row wrap" style={{ gap: 10 }} role="status" aria-live="polite">
                {building ? <span className="spinner" aria-hidden /> : null}
                <span
                  className={`chip ${latest.status === "ready" ? "pass" : latest.status === "failed" ? "fail" : "info"}`}
                >
                  {latest.status === "ready"
                    ? "Ready"
                    : latest.status === "failed"
                      ? "Failed"
                      : "Building…"}
                </span>
                <span className="small">
                  {latest.status === "ready"
                    ? `${latest.files ?? 0} files, ${mb(latest.sizeBytes)}, ${new Date(latest.completedAt ?? latest.createdAt).toLocaleString()}`
                    : (latest.note ?? "")}
                </span>
              </div>
            ) : null}
            {latest?.status === "ready" && latest.leftOut.length > 0 ? (
              <details className="small">
                <summary>{latest.leftOut.length} items left out</summary>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {latest.leftOut.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </details>
            ) : null}
            {v?.canEdit ? (
              <div className="row wrap" style={{ gap: 12 }}>
                {TRACKS.filter((t) => configured(t.key)).map((t) => (
                  <label key={t.key} className="row small" style={{ gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={sendTo.includes(t.key)}
                      onChange={(e) =>
                        setSendTo((s) =>
                          e.target.checked ? [...s, t.key] : s.filter((x) => x !== t.key),
                        )
                      }
                    />
                    Send to the {t.label.toLowerCase()} when ready
                  </label>
                ))}
                <button
                  className="btn primary"
                  type="button"
                  disabled={!!building || start.isPending}
                  onClick={() => start.mutate({ tracks: sendTo })}
                >
                  {building ? "Building…" : latest ? "Build a new export" : "Build the export"}
                </button>
              </div>
            ) : null}
            {start.isError ? <p className="err">{start.error.message}</p> : null}
            <span className="tiny muted">No model calls: exporting costs nothing.</span>
          </div>

          <div className="card pad">
            <h2 style={{ marginBottom: 10 }}>Cost per shot</h2>
            <div style={{ overflowX: "auto" }}>
              <table className="small" style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr style={{ textAlign: "left", color: "var(--ink-2)" }}>
                    <th scope="col">Shot</th>
                    <th scope="col">Storyboard</th>
                    <th scope="col">Keyframe</th>
                    <th scope="col">Library and plan share</th>
                    <th scope="col">Retries</th>
                    <th scope="col">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {(c?.perShot ?? []).map((r) => (
                    <tr key={r.shotId} style={{ borderTop: "1px solid var(--line)" }}>
                      <td>
                        <b>{r.shotId}</b>
                      </td>
                      <td className="num">{usd(r.storyboardUsd)}</td>
                      <td className="num">{usd(r.keyframeUsd)}</td>
                      <td className="num">{usd(r.sharedUsd)}</td>
                      <td className="num">{r.retries}</td>
                      <td className="num">
                        <b>{usd(r.totalUsd)}</b>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="tiny muted" style={{ marginTop: 8 }}>
              Shared calls (plan, style, library) are split across the shots they serve, so the
              column adds up to the total spend.
            </p>
          </div>
        </div>

        <div className="stack">
          <div className="card pad stack">
            <h2>Hand off</h2>
            {TRACKS.map((t) => {
              const url = configured(t.key);
              const draft = editing[t.key];
              return (
                <div
                  key={t.key}
                  className="optrow"
                  style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}
                >
                  <div className="row between">
                    <b>{t.label}</b>
                    {latest?.status === "ready" && url && v?.canEdit ? (
                      <button
                        className="btn sm"
                        type="button"
                        disabled={send.isPending}
                        onClick={() => send.mutate({ exportId: latest.id, track: t.key })}
                      >
                        <Send size={14} aria-hidden /> Send
                      </button>
                    ) : null}
                  </div>
                  {draft !== undefined ? (
                    <form
                      className="row"
                      style={{ gap: 6 }}
                      onSubmit={(e) => {
                        e.preventDefault();
                        setTrack.mutate(
                          { track: t.key, url: draft.trim() || null },
                          {
                            onSuccess: () =>
                              setEditing((x) =>
                                Object.fromEntries(Object.entries(x).filter(([k]) => k !== t.key)),
                              ),
                          },
                        );
                      }}
                    >
                      <input
                        className="text grow"
                        placeholder="https://…/storyforge-webhook"
                        value={draft}
                        aria-label={`${t.label} webhook address`}
                        onChange={(e) => setEditing((x) => ({ ...x, [t.key]: e.target.value }))}
                      />
                      <button
                        className="btn primary sm"
                        type="submit"
                        disabled={setTrack.isPending}
                      >
                        Save
                      </button>
                    </form>
                  ) : (
                    <div className="row between small">
                      <span className="muted" style={{ overflowWrap: "anywhere" }}>
                        {url ?? "No webhook address yet."}
                      </span>
                      {v?.canManageTracks ? (
                        <button
                          type="button"
                          className="tlink"
                          onClick={() => setEditing((x) => ({ ...x, [t.key]: url ?? "" }))}
                        >
                          {url ? "Change" : "Add"}
                        </button>
                      ) : null}
                    </div>
                  )}
                  {(latest?.deliveries ?? [])
                    .filter((d) => d.track === t.key)
                    .slice(0, 1)
                    .map((d) => (
                      <span key={d.at} className="tiny muted">
                        Last sent {new Date(d.at).toLocaleString()}:{" "}
                        {d.status === "delivered"
                          ? "delivered"
                          : `not delivered${d.code ? ` (${d.code})` : ""}`}
                      </span>
                    ))}
                </div>
              );
            })}
            {setTrack.isError ? <p className="err">{setTrack.error.message}</p> : null}
            {send.isError ? <p className="err">{send.error.message}</p> : null}
            <span className="tiny muted">
              Each delivery is signed (StoryForge-Signature header) and carries the manifest with
              download links that work for 15 minutes.
            </span>
          </div>

          <div className="card pad stack">
            <h2>Spend by stage</h2>
            {(c?.byStage ?? []).map((s) => (
              <div key={s.stage} className="row between small">
                <span>{s.stage}</span>
                <span className="num">
                  {usd(s.usd)} <span className="muted">· {s.calls} calls</span>
                </span>
              </div>
            ))}
            <div className="small muted">
              {c
                ? `${c.retries} automatic retries. Keyframes right first time: ${pct(c.keyframesFirstTimeRate)}.`
                : ""}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
