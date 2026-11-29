"use client";

import { APP_NAME } from "@storyforge/shared";
import type { ProjectDetailDto } from "@storyforge/shared";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { usd } from "../../../../../../lib/format";
import { type RunQuality, usePreflight, useStartRun } from "../../../../../../lib/queries";

const FLOWS = [
  {
    key: "scene",
    title: "Scene by scene",
    text: "Pause after each storyboard. You approve its keyframes, then the next scene starts.",
  },
  {
    key: "pilot",
    title: "Pilot scene first",
    text: "Run the first scene, pause for your approval, then run all the rest together.",
  },
  {
    key: "all",
    title: "All scenes in one go",
    text: "Every keyframe runs back to back. Review everything at the end.",
  },
] as const;

const QUALITY: { key: RunQuality; label: string; text: string }[] = [
  { key: "low", label: "Draft", text: "Cheapest. Good for checking the run." },
  { key: "medium", label: "Standard", text: "Clear enough for the animatic and the video track." },
  { key: "high", label: "High", text: "Final quality. Costs several times more." },
];

function Switch({
  on,
  onChange,
  label,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      className="switch"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
    />
  );
}

/** Keyframe run pre-flight (mockup step 5): summary, options, cost and time, then start. */
export function PreflightStep({ p }: { p: ProjectDetailDto }) {
  const router = useRouter();
  const [order, setOrder] = useState<string[] | null>(null);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [flow, setFlow] = useState<"all" | "scene" | "pilot">("scene");
  const [quality, setQuality] = useState<RunQuality>("medium");
  const [retries, setRetries] = useState(1);
  const [endFrames, setEndFrames] = useState(true);
  const [pauseAfter, setPauseAfter] = useState(3);
  const [cap, setCap] = useState<string>("");
  const chosen = useMemo(
    () => (order ? order.filter((c) => !excluded.includes(c)) : null),
    [order, excluded],
  );
  const q = usePreflight(p.id, { sceneCodes: chosen, endFrames, quality, retries });
  const start = useStartRun(p.id);
  const v = q.data;

  // Scene order starts as planned; the run budget cap defaults to the estimate plus a margin.
  useEffect(() => {
    if (v && !order) setOrder(v.scenes.map((s) => s.code));
  }, [v, order]);
  useEffect(() => {
    if (v && cap === "") setCap((Math.ceil(v.estimate.usd * 1.5 * 2) / 2).toFixed(2));
  }, [v, cap]);

  if (!v)
    return <div className="empty">{q.isError ? q.error.message : "Loading the run summary…"}</div>;

  const scenesInRun = (order ?? []).filter((c) => !excluded.includes(c));
  const capUsd = Number(cap) > 0 ? Number(cap) : null;
  const left = v.projectCapUsd !== null ? v.projectCapUsd - v.spentUsd - v.estimate.usd : null;
  const move = (code: string, d: -1 | 1) => {
    if (!order) return;
    const i = order.indexOf(code);
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j] ?? code, next[i] ?? code];
    setOrder(next);
  };
  const flowTitle = FLOWS.find((f) => f.key === flow)?.title ?? "";
  const blocker = v.activeRunId ? null : v.blocker;

  return (
    <>
      <div className="vhead">
        <div>
          <h1>Keyframe run</h1>
          <p>
            Every keyframe is drawn from its approved storyboard panel, reviewed by AI, and fixed
            automatically where it can be. You can close {APP_NAME}; the team is notified as things
            finish.
          </p>
        </div>
      </div>

      {v.activeRunId ? (
        <div className="gate" role="status">
          <div>
            <b>A run is in progress</b>
            <div className="small muted">Follow it in the run monitor.</div>
          </div>
          <button
            className="btn primary"
            type="button"
            onClick={() => router.push(`/projects/${p.id}/run`)}
          >
            Open the run monitor
          </button>
        </div>
      ) : null}

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="stat">
          <div className="v num">{scenesInRun.length}</div>
          <div className="l">Scenes in this run</div>
        </div>
        <div className="stat">
          <div className="v num">{v.shots}</div>
          <div className="l">Shots</div>
        </div>
        <div className="stat">
          <div className="v num">{v.keyframes}</div>
          <div className="l">
            Keyframes
            {endFrames && v.endFrames.count > 0 ? `, incl. ${v.endFrames.count} end frames` : ""}
          </div>
        </div>
        <div className="stat">
          <div className="v num">{usd(v.estimate.usd)}</div>
          <div className="l">Estimated cost, fixes included</div>
        </div>
      </div>

      <div className="split">
        <div className="stack">
          <div className="card pad stack">
            <h2>How should it run?</h2>
            <div className="grid g2" role="radiogroup" aria-label="Run lane">
              <button className="lane" type="button" role="radio" aria-checked="true">
                <span className="row between">
                  <b>Now</b>
                  <span className="chip">Live</span>
                </span>
                <span className="price num">{usd(v.estimate.usd)}</span>
                <span className="small muted">
                  Starts immediately. Keyframes appear as they finish, about {v.estimate.minutes}{" "}
                  min.
                </span>
              </button>
              <button
                className="lane"
                type="button"
                role="radio"
                aria-checked="false"
                aria-disabled="true"
                title="The overnight lane arrives after the hackathon"
              >
                <span className="row between">
                  <b>Overnight</b>
                  <span className="chip">Coming next</span>
                </span>
                <span className="price num">{usd(v.estimate.overnightUsd)}</span>
                <span className="small muted">
                  Half price on the batch queue, scheduled for the night. Available after the
                  hackathon.
                </span>
              </button>
            </div>
            <h3>How do you want to review?</h3>
            <div className="stack" role="radiogroup" aria-label="Review flow" style={{ gap: 8 }}>
              {FLOWS.map((f) => (
                <button
                  key={f.key}
                  className="ropt"
                  type="button"
                  role="radio"
                  aria-checked={flow === f.key}
                  onClick={() => setFlow(f.key)}
                >
                  <span className="rc" />
                  <span>
                    <b>{f.title}</b>
                    <br />
                    <span className="small muted">{f.text}</span>
                  </span>
                </button>
              ))}
            </div>
            <div>
              <div className="optrow">
                <div>
                  <b>Quality</b>
                  <div className="d">{QUALITY.find((x) => x.key === quality)?.text}</div>
                </div>
                <div className="seg" role="radiogroup" aria-label="Quality">
                  {QUALITY.map((x) => (
                    <button
                      key={x.key}
                      type="button"
                      role="radio"
                      aria-checked={quality === x.key}
                      onClick={() => setQuality(x.key)}
                    >
                      {x.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="optrow">
                <div>
                  <b>Pause the run if many keyframes fail</b>
                  <div className="d">
                    Stop and notify the team if more than this many need a person.
                  </div>
                </div>
                <div className="row">
                  <button
                    className="mini"
                    type="button"
                    aria-label="Fewer"
                    disabled={pauseAfter <= 0}
                    onClick={() => setPauseAfter((n) => Math.max(0, n - 1))}
                  >
                    −
                  </button>
                  <b className="num" aria-live="polite">
                    {pauseAfter}
                  </b>
                  <button
                    className="mini"
                    type="button"
                    aria-label="More"
                    onClick={() => setPauseAfter((n) => Math.min(50, n + 1))}
                  >
                    +
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="card pad">
            <div className="row between" style={{ marginBottom: 4 }}>
              <h2>Scenes and order</h2>
              <span className="small muted">Untick to leave a scene out</span>
            </div>
            {(order ?? []).map((code, i) => {
              const s = v.scenes.find((x) => x.code === code);
              if (!s) return null;
              return (
                <div key={code} className="scope">
                  <input
                    type="checkbox"
                    aria-label={`Include ${code}`}
                    checked={!excluded.includes(code)}
                    onChange={(e) =>
                      setExcluded((x) =>
                        e.target.checked ? x.filter((c) => c !== code) : [...x, code],
                      )
                    }
                  />
                  <span>
                    <b>{code}</b> {s.name}
                    <span className="small muted">
                      {" "}
                      · {s.shots} shots, {s.keyframes} keyframes
                    </span>
                    {!s.approved ? (
                      <span className="chip warn" style={{ marginLeft: 6 }}>
                        Board not approved
                      </span>
                    ) : null}
                  </span>
                  <button
                    className="mini"
                    type="button"
                    aria-label={`Move ${code} up`}
                    disabled={i === 0}
                    onClick={() => move(code, -1)}
                  >
                    <ArrowUp size={14} aria-hidden />
                  </button>
                  <button
                    className="mini"
                    type="button"
                    aria-label={`Move ${code} down`}
                    disabled={i === (order?.length ?? 0) - 1}
                    onClick={() => move(code, 1)}
                  >
                    <ArrowDown size={14} aria-hidden />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div className="stack">
          <div className="card pad">
            <h2 style={{ marginBottom: 4 }}>Applies to the whole run</h2>
            <div className="optrow">
              <div>
                <b>Automatic fixes</b>
                <div className="d">
                  Fixes per failed keyframe before it waits for a person. The brief allows 2
                  attempts in total.
                </div>
              </div>
              <div className="seg" role="radiogroup" aria-label="Automatic fixes">
                {[0, 1].map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="radio"
                    aria-checked={retries === r}
                    onClick={() => setRetries(r)}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
            <div className="optrow">
              <div>
                <b>End frames for moving shots</b>
                <div className="d">
                  {v.endFrames.count > 0
                    ? `Closing keyframe for ${v.endFrames.shots.join(" and ")}, for the video track.`
                    : "No shot in this plan has a camera move."}
                </div>
              </div>
              <Switch on={endFrames} onChange={setEndFrames} label="End frames for moving shots" />
            </div>
            <div className="optrow">
              <div>
                <b>Run budget cap</b>
                <div className="d">Stops the run before it would pass this.</div>
              </div>
              <div className="row">
                <span>$</span>
                <input
                  className="text num"
                  style={{ width: 84 }}
                  inputMode="decimal"
                  value={cap}
                  aria-label="Run budget cap in US dollars"
                  onChange={(e) => setCap(e.target.value.replace(/[^\d.]/g, ""))}
                />
              </div>
            </div>
            <div className="optrow">
              <div>
                <b>Reviewers</b>
                <div className="d">Owners, editors and reviewers on the project are notified.</div>
              </div>
              <span className="small">
                {v.team
                  .filter((t) => t.role !== "viewer")
                  .map((t) => t.name)
                  .join(", ")}
              </span>
            </div>
          </div>

          <div className="card pad stack">
            <h2>In this run</h2>
            <div className="small">
              {v.characters.map((c) => `${c.name} (${c.shots} shots)`).join(", ")}
            </div>
            <div className="small muted">
              {v.locations} locations. About {usd(v.perKeyframeUsd)} per keyframe, about{" "}
              {v.estimate.minutes} minutes.
            </div>
          </div>

          <div className="card pad stack">
            <h2>Budget after this run</h2>
            {v.projectCapUsd ? (
              <>
                <div className="budgetbar" aria-hidden>
                  <i
                    style={{
                      width: `${Math.min(100, (v.spentUsd / v.projectCapUsd) * 100)}%`,
                      background: "var(--ink-2)",
                    }}
                  />
                  <i
                    style={{
                      width: `${Math.min(100, (v.estimate.usd / v.projectCapUsd) * 100)}%`,
                      background: "var(--mustard)",
                    }}
                  />
                </div>
                <div className="small">
                  {usd(v.spentUsd)} spent, {usd(v.estimate.usd)} for this run,{" "}
                  {usd(Math.max(0, left ?? 0))} left of {usd(v.projectCapUsd)}.
                </div>
              </>
            ) : (
              <div className="small">
                {usd(v.spentUsd)} spent so far. This project has no budget cap.
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="start" style={{ marginTop: 18 }}>
        <div>
          <div className="display" style={{ fontSize: 18, fontWeight: 650 }}>
            {scenesInRun.length} scenes, {v.keyframes} keyframes, {flowTitle.toLowerCase()}
          </div>
          <div style={{ color: "var(--rail-dim)", fontSize: 13 }}>
            {blocker ??
              `About ${usd(v.estimate.usd)} and ${v.estimate.minutes} minutes. Capped at ${capUsd ? usd(capUsd) : "no limit"}.`}
          </div>
          {start.isError ? (
            <div className="err" style={{ marginTop: 6 }}>
              {start.error.message}
            </div>
          ) : null}
        </div>
        <button
          className="btn primary big"
          type="button"
          disabled={!v.ready || !v.canEdit || start.isPending || scenesInRun.length === 0}
          onClick={() =>
            start.mutate(
              {
                sceneCodes: scenesInRun,
                endFrames,
                quality,
                retries,
                lane: "live",
                flow,
                budgetCapUsd: capUsd,
                pauseAfterNeedsHuman: pauseAfter,
              },
              { onSuccess: () => router.push(`/projects/${p.id}/run`) },
            )
          }
        >
          {start.isPending ? "Starting…" : `Start the run · about ${usd(v.estimate.usd)}`}
        </button>
      </div>
    </>
  );
}
