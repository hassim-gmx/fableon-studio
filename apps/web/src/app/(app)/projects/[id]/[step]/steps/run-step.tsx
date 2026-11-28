"use client";

import type { ProjectDetailDto } from "@storyforge/shared";
import Link from "next/link";
import { useState } from "react";
import { ImageViewer } from "../../../../../../components/image-viewer";
import { usd } from "../../../../../../lib/format";
import { type RunView, useLatestRun, useRunAction } from "../../../../../../lib/queries";

const STATUS: Record<string, { label: string; tone: string }> = {
  scheduled: { label: "Starting", tone: "info" },
  running: { label: "Running", tone: "info" },
  paused: { label: "Waiting for you", tone: "warn" },
  cancelling: { label: "Cancelling", tone: "warn" },
  cancelled: { label: "Cancelled", tone: "" },
  failed: { label: "Stopped", tone: "warn" },
  completed: { label: "Finished", tone: "pass" },
};

const KF_STATUS: Record<string, { label: string; tone: string }> = {
  generating: { label: "Drawing", tone: "info" },
  in_review: { label: "Reviewing", tone: "info" },
  awaiting_approval: { label: "Passed", tone: "pass" },
  approved: { label: "Approved", tone: "pass" },
  needs_human: { label: "Needs you", tone: "warn" },
  failed: { label: "Failed", tone: "warn" },
};

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Run monitor (mockup step 6): live progress per scene, gate card, activity feed, cancel. */
export function RunStep({ p }: { p: ProjectDetailDto }) {
  const q = useLatestRun(p.id);
  const cont = useRunAction(p.id, "continue");
  const cancel = useRunAction(p.id, "cancel");
  const resume = useRunAction(p.id, "resume");
  const [view, setView] = useState<{ scene: number; index: number } | null>(null);
  const run = q.data?.run;

  if (q.isLoading) return <div className="empty">Loading the run…</div>;
  if (!run)
    return (
      <>
        <div className="vhead">
          <div>
            <h1>Run monitor</h1>
            <p>Start a run from the Keyframe run step.</p>
          </div>
        </div>
        <div className="card pad stack" style={{ alignItems: "flex-start" }}>
          <h2>No run yet</h2>
          <Link className="btn primary" href={`/projects/${p.id}/preflight`}>
            Plan the keyframe run
          </Link>
        </div>
      </>
    );

  const st = STATUS[run.status] ?? { label: run.status, tone: "" };
  const active = ["scheduled", "running", "paused", "cancelling"].includes(run.status);
  const viewScene = view ? run.scenes[view.scene] : undefined;
  const viewable = viewScene?.keyframes.filter((k) => k.url) ?? [];

  return (
    <>
      <div className="vhead">
        <div>
          <h1>
            Keyframe run <span className={`chip ${st.tone}`}>{st.label}</span>
          </h1>
          <p>
            {run.note ??
              (active
                ? "Keyframes appear here as they finish. The run keeps going with this tab closed."
                : "")}
          </p>
        </div>
        <div className="actions">
          {active && run.canEdit && run.status !== "cancelling" ? (
            <button
              className="btn"
              type="button"
              disabled={cancel.isPending}
              onClick={() => {
                if (window.confirm("Cancel the run? Keyframes already drawn are kept."))
                  cancel.mutate(run.id);
              }}
            >
              Cancel run
            </button>
          ) : null}
          {(run.status === "failed" || run.status === "cancelled") && run.canEdit ? (
            <button
              className="btn primary"
              type="button"
              disabled={resume.isPending}
              onClick={() => resume.mutate(run.id)}
            >
              {resume.isPending ? "Resuming…" : "Resume run"}
            </button>
          ) : null}
          {!active ? (
            <Link className="btn" href={`/projects/${p.id}/preflight`}>
              Plan another run
            </Link>
          ) : null}
        </div>
      </div>

      {run.status === "paused" ? (
        <div className="gate" role="alert">
          <div>
            <b>
              {run.gate ? `${run.gate.code} is ready for review` : "The run is waiting for you"}
            </b>
            <div className="small">
              {run.gate
                ? `Check ${run.gate.code}'s keyframes below. Continuing approves the ones that passed; any that need a person stay for Review keyframes.`
                : run.note}
            </div>
          </div>
          {run.canEdit ? (
            <button
              className="btn primary"
              type="button"
              disabled={cont.isPending}
              onClick={() => cont.mutate(run.id)}
            >
              {run.gate ? `Approve ${run.gate.code} and continue` : "Continue the run"}
            </button>
          ) : null}
        </div>
      ) : null}
      {cont.isError ? <p className="err">{cont.error.message}</p> : null}
      {cancel.isError ? <p className="err">{cancel.error.message}</p> : null}
      {resume.isError ? <p className="err">{resume.error.message}</p> : null}

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="stat">
          <div className="v num">
            {run.counts.ready} <span className="small muted">of {run.counts.total}</span>
          </div>
          <div className="l">Keyframes ready</div>
        </div>
        <div className="stat">
          <div className="v num" style={{ color: "var(--pass)" }}>
            {run.counts.passed}
          </div>
          <div className="l">Passed review</div>
        </div>
        <div className="stat">
          <div className="v num" style={{ color: "var(--attn)" }}>
            {run.counts.needsHuman}
          </div>
          <div className="l">Need a person</div>
        </div>
        <div className="stat">
          <div className="v num">{usd(run.spentUsd)}</div>
          <div className="l">
            Spent of about {usd(run.estimateUsd)}
            {run.budgetCapUsd ? `, cap ${usd(run.budgetCapUsd)}` : ""}
          </div>
        </div>
      </div>

      <div className="split">
        <div className="card pad">
          <h2 style={{ marginBottom: 4 }}>By scene</h2>
          {run.scenes.map((s, si) => (
            <SceneRow key={s.sceneId} s={s} onOpen={(i) => setView({ scene: si, index: i })} />
          ))}
        </div>
        <div className="card pad">
          <h2 style={{ marginBottom: 12 }}>Activity</h2>
          <ul className="feed" aria-live="polite">
            {run.feed.length === 0 ? (
              <li>
                <span className="muted">–</span>
                <span className="muted">Nothing yet.</span>
              </li>
            ) : (
              run.feed.map((f, i) => (
                <li key={`${f.at}-${i}`}>
                  <span className="muted num">{time(f.at)}</span>
                  <span>{f.text}</span>
                </li>
              ))
            )}
          </ul>
        </div>
      </div>

      {view && viewScene && viewable.length > 0 ? (
        <ImageViewer
          items={viewable.map((k) => ({
            key: k.id,
            title: k.code,
            sub: `${viewScene.code}: ${viewScene.name}, keyframe${k.attempt > 1 ? " (fixed)" : ""}`,
            url: k.url,
            chip: KF_STATUS[k.status] ?? { label: k.status, tone: "" },
          }))}
          index={Math.min(view.index, viewable.length - 1)}
          onIndex={(i) => setView({ ...view, index: i })}
          onClose={() => setView(null)}
        />
      ) : null}
    </>
  );
}

function SceneRow({ s, onOpen }: { s: RunView["scenes"][number]; onOpen: (i: number) => void }) {
  const pct = s.total ? Math.round((s.ready / s.total) * 100) : 0;
  const shown = s.keyframes.filter((k) => k.url);
  return (
    <div style={{ padding: "14px 0", borderBottom: "1px solid var(--line)" }}>
      <div className="srow" style={{ padding: 0, border: 0 }}>
        <div>
          <b>{s.code}</b> {s.name}
          <div className="small muted">{s.stage}</div>
        </div>
        <div className="progress" aria-label={`${s.ready} of ${s.total} keyframes ready`}>
          <i style={{ width: `${pct}%` }} />
        </div>
        <div className="small" style={{ textAlign: "right" }}>
          {s.ready} of {s.total} ready ·{" "}
          <span style={{ color: "var(--pass)" }}>{s.passed} passed</span>
          {s.needsHuman ? (
            <span style={{ color: "var(--attn)" }}> · {s.needsHuman} need you</span>
          ) : null}
        </div>
      </div>
      {shown.length > 0 ? (
        <div className="kthumbs">
          {shown.map((k, i) => {
            const t = KF_STATUS[k.status] ?? { label: k.status, tone: "" };
            return (
              <button
                key={k.id}
                type="button"
                className="kthumb zoomable"
                style={{ border: 0, padding: 0 }}
                aria-label={`Open ${k.code}`}
                onClick={() => onOpen(i)}
              >
                {k.url ? <img src={k.url} alt={k.code} loading="lazy" /> : null}
                <span className={`chip ${t.tone}`}>
                  {k.code.replace(/^S\d{2}_/, "")} · {t.label}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
