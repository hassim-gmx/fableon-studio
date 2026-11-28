"use client";

import type { ProjectDetailDto } from "@storyforge/shared";
import {
  Captions,
  Download,
  Maximize,
  MessageSquarePlus,
  Pause,
  Play,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emptyDraft, MentionInput, ThreadCard } from "../../../../../../components/comments";
import { useApi } from "../../../../../../lib/api";
import {
  type AnimaticShot,
  useAnimatic,
  useCreateThread,
  useThreads,
} from "../../../../../../lib/queries";

const SPEEDS = [1, 1.5, 2, 0.5];

const clock = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * Animatic (mockup step 8): keyframes at the planner's shot timing with Ken Burns motion and
 * per-scene subtitles; comment at any moment and the team sees it on the timeline.
 */
export function AnimaticStep({ p }: { p: ProjectDetailDto }) {
  const q = useAnimatic(p.id);
  const api = useApi();
  const threads = useThreads(p.id, { targetType: "animatic" });
  const create = useCreateThread(p.id);
  const [scope, setScope] = useState<string>("all");
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [cc, setCc] = useState(true);
  const [side, setSide] = useState<"shots" | "subs" | "comments">("shots");
  const [composeAt, setComposeAt] = useState<number | null>(null);
  const [draft, setDraft] = useState(emptyDraft);
  const [activeThread, setActiveThread] = useState<string | null>(null);
  const player = useRef<HTMLDivElement>(null);
  const v = q.data;

  // What is playing: the whole film or one scene, with times relative to its start.
  const range = useMemo(() => {
    if (!v) return { start: 0, end: 0, shots: [] as AnimaticShot[], breaks: new Set<string>() };
    const scenes = scope === "all" ? v.scenes : v.scenes.filter((s) => s.code === scope);
    const start = scenes[0]?.start ?? 0;
    const end = scenes.at(-1)?.end ?? 0;
    const shots = scenes.flatMap((s) => s.shots);
    const breaks = new Set(scenes.slice(1).map((s) => s.shots[0]?.shotId ?? ""));
    return { start, end, shots, breaks };
  }, [v, scope]);
  const length = range.end - range.start;
  const abs = range.start + t;
  const idx = Math.max(
    0,
    range.shots.findIndex((s) => abs >= s.start && abs < s.end),
  );
  const shot = range.shots[t >= length ? range.shots.length - 1 : idx];

  // Playback clock.
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = ((now - last) / 1000) * speed;
      last = now;
      setT((x) => {
        const n = x + dt;
        if (n >= length) {
          setPlaying(false);
          return length;
        }
        return n;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, length]);

  useEffect(() => {
    setT(0);
    setPlaying(false);
  }, [scope]);

  const seekShot = useCallback(
    (d: number) => {
      const i = Math.min(range.shots.length - 1, Math.max(0, idx + d));
      const s = range.shots[i];
      if (s) setT(s.start - range.start);
    },
    [idx, range],
  );

  const commentHere = () => {
    setPlaying(false);
    setComposeAt(abs);
    setSide("comments");
  };

  // Space plays or pauses; arrows jump between shots (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === " ") {
        e.preventDefault();
        setPlaying((x) => (t >= length ? (setT(0), true) : !x));
      } else if (e.key === "ArrowLeft") seekShot(-1);
      else if (e.key === "ArrowRight") seekShot(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [seekShot, t, length]);

  const downloadSrt = async (code: string) => {
    const text = await api<string>(`/v1/projects/${p.id}/animatic/${code}.srt`, { text: true });
    const url = URL.createObjectURL(new Blob([text], { type: "application/x-subrip" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${code}.srt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!v)
    return <div className="empty">{q.isError ? q.error.message : "Loading the animatic…"}</div>;

  const inShot = shot ? abs - shot.start : 0;
  const secs = shot?.seconds ?? 4;
  const endUrl = shot?.endImageUrl ?? null;
  // Moving shots with an end frame show it for the second half of the shot.
  const showEnd = endUrl !== null && inShot > secs / 2;
  const image = showEnd ? endUrl : (shot?.imageUrl ?? null);
  const sceneOf = (s: AnimaticShot | undefined) =>
    v.scenes.find((x) => x.shots.some((y) => y.shotId === s?.shotId));
  const timelineThreads = (threads.data?.items ?? []).filter(
    (x) => x.atSeconds !== null && x.atSeconds >= range.start && x.atSeconds <= range.end,
  );

  return (
    <>
      <div className="vhead">
        <div>
          <h1>Animatic</h1>
          <p>
            The keyframes played at the planner's shot timing, with subtitles per scene. Comment at
            any moment and your team sees it on the timeline.
          </p>
        </div>
        <div className="actions">
          <div className="seg" role="radiogroup" aria-label="What to play">
            {[
              { code: "all", label: "Whole film" },
              ...v.scenes.map((s) => ({ code: s.code, label: s.code })),
            ].map((o) => (
              <button
                key={o.code}
                type="button"
                role="radio"
                aria-checked={scope === o.code}
                onClick={() => setScope(o.code)}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="split">
        <div className="stack">
          <div className="player" ref={player}>
            <div className="stage">
              {image ? (
                <div className="frame">
                  <img
                    key={`${shot?.shotId}-${showEnd ? "end" : "start"}`}
                    src={image}
                    alt={shot?.code ?? ""}
                    className={`kb ${playing ? "" : "paused"}`}
                    style={{
                      ["--d" as string]: `${secs / speed}s`,
                      animationDelay: `-${(showEnd ? inShot - secs / 2 : inShot) / speed}s`,
                    }}
                  />
                </div>
              ) : null}
              {shot ? (
                <span className="stag">
                  {shot.code}
                  {shot.source === "panel"
                    ? " · storyboard panel"
                    : shot.source === "keyframe"
                      ? " · not approved yet"
                      : ""}
                </span>
              ) : null}
              {cc && shot?.subtitle ? (
                shot.subtitle.startsWith("[") ? (
                  <div className="subs sfx">{shot.subtitle}</div>
                ) : (
                  <div className="subs">
                    <span className="sp">{shot.subtitle.split(":")[0]}</span>
                    {shot.subtitle.slice(shot.subtitle.indexOf(":") + 1).trim()}
                  </div>
                )
              ) : null}
            </div>
            <div className="controls">
              <div className="tl" aria-label="Timeline" role="group">
                {range.shots.map((s) => {
                  const segStart = s.start - range.start;
                  const fill = Math.min(1, Math.max(0, (t - segStart) / s.seconds));
                  return (
                    <div
                      key={s.shotId}
                      className={`sg ${range.breaks.has(s.shotId) ? "sc-break" : ""}`}
                      style={{ flex: s.seconds }}
                      title={`${s.code}, ${s.seconds} s`}
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        setT(segStart + ((e.clientX - r.left) / r.width) * s.seconds);
                      }}
                    >
                      <i style={{ width: `${fill * 100}%` }} />
                    </div>
                  );
                })}
                {timelineThreads.map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    className="cm"
                    style={{
                      left: `${(((x.atSeconds ?? 0) - range.start) / Math.max(1, length)) * 100}%`,
                    }}
                    aria-label={`Comment at ${clock(x.atSeconds ?? 0)}`}
                    title={`${clock(x.atSeconds ?? 0)}: ${x.comments[0]?.body ?? ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setT((x.atSeconds ?? 0) - range.start);
                      setPlaying(false);
                      setSide("comments");
                      setActiveThread(x.id);
                    }}
                  />
                ))}
              </div>
              <div className="crow">
                <button
                  className="cbtn"
                  type="button"
                  aria-label="Previous shot"
                  onClick={() => seekShot(-1)}
                >
                  <SkipBack size={16} aria-hidden />
                </button>
                <button
                  className="cbtn"
                  type="button"
                  aria-label={playing ? "Pause" : "Play"}
                  onClick={() => {
                    if (t >= length) setT(0);
                    setPlaying((x) => !x);
                  }}
                >
                  {playing ? <Pause size={18} aria-hidden /> : <Play size={18} aria-hidden />}
                </button>
                <button
                  className="cbtn"
                  type="button"
                  aria-label="Next shot"
                  onClick={() => seekShot(1)}
                >
                  <SkipForward size={16} aria-hidden />
                </button>
                <span className="num small" style={{ marginLeft: 6 }}>
                  {clock(scope === "all" ? t : abs)} / {clock(scope === "all" ? length : range.end)}
                </span>
                <div className="grow" />
                <button
                  className="cbtn"
                  type="button"
                  aria-pressed={cc}
                  aria-label="Subtitles"
                  onClick={() => setCc((x) => !x)}
                >
                  <Captions size={16} aria-hidden />
                </button>
                <button
                  className="cbtn"
                  type="button"
                  aria-label={`Playback speed ${speed}×`}
                  onClick={() =>
                    setSpeed((s) => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length] ?? 1)
                  }
                >
                  {speed}×
                </button>
                <button
                  className="cbtn"
                  type="button"
                  aria-label="Comment at this moment"
                  onClick={commentHere}
                >
                  <MessageSquarePlus size={16} aria-hidden />
                </button>
                <button
                  className="cbtn"
                  type="button"
                  aria-label="Full screen"
                  onClick={() =>
                    document.fullscreenElement
                      ? void document.exitFullscreen()
                      : void player.current?.requestFullscreen()
                  }
                >
                  <Maximize size={16} aria-hidden />
                </button>
              </div>
            </div>
          </div>
          <p className="small muted">
            Space plays or pauses. Left and right arrows jump between shots. Yellow dots on the
            timeline are comments.
            {range.shots.some((s) => s.source !== "approved")
              ? " Shots marked on the frame are not approved keyframes yet."
              : ""}
          </p>
        </div>

        <div className="card pad">
          <div className="tabs" role="tablist" style={{ marginBottom: 12 }}>
            {(
              [
                ["shots", "Shots"],
                ["subs", "Subtitles"],
                [
                  "comments",
                  `Comments${timelineThreads.length ? ` (${timelineThreads.length})` : ""}`,
                ],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                className="tab"
                type="button"
                role="tab"
                aria-selected={side === k}
                onClick={() => setSide(k)}
              >
                {label}
              </button>
            ))}
          </div>

          {side === "shots" ? (
            <ul className="shotlist">
              {range.shots.map((s) => (
                <li key={s.shotId}>
                  <button
                    type="button"
                    aria-current={s.shotId === shot?.shotId}
                    onClick={() => setT(s.start - range.start)}
                  >
                    {s.imageUrl ? <img src={s.imageUrl} alt="" loading="lazy" /> : <span />}
                    <span className="small">
                      <b>{s.code}</b>
                      <br />
                      <span className="muted">{s.subtitle}</span>
                    </span>
                    <span className="small muted num">{s.seconds} s</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {side === "subs" ? (
            <div className="stack" style={{ gap: 12 }}>
              <p className="small muted">
                One subtitle file per scene, timed from the start of that scene.
              </p>
              {v.scenes
                .filter((s) => scope === "all" || s.code === scope)
                .map((s) => (
                  <div key={s.sceneId} className="stack" style={{ gap: 6 }}>
                    <div className="row between">
                      <b>
                        {s.code} {s.name}
                      </b>
                      <button
                        className="btn sm"
                        type="button"
                        onClick={() => void downloadSrt(s.code)}
                      >
                        <Download size={14} aria-hidden /> {s.code}.srt
                      </button>
                    </div>
                    {s.shots.map((x) => (
                      <div key={x.shotId} className="small">
                        <span className="muted num">
                          {clock(x.start - s.start)}–{clock(x.end - s.start)}
                        </span>{" "}
                        {x.subtitle}
                      </div>
                    ))}
                  </div>
                ))}
            </div>
          ) : null}

          {side === "comments" ? (
            <div className="stack" style={{ gap: 12 }}>
              {composeAt !== null ? (
                <div className="composer">
                  <b className="small">
                    Comment at {clock(composeAt)}
                    {sceneOf(shot) ? ` (${shot?.code})` : ""}
                  </b>
                  <MentionInput value={draft} onChange={setDraft} autoFocus />
                  <div className="row" style={{ justifyContent: "flex-end" }}>
                    <button className="btn sm" type="button" onClick={() => setComposeAt(null)}>
                      Cancel
                    </button>
                    <button
                      className="btn primary sm"
                      type="button"
                      disabled={!draft.text.trim() || create.isPending}
                      onClick={() =>
                        create.mutate(
                          {
                            targetType: "animatic",
                            targetId: p.id,
                            atSeconds: Math.round(composeAt * 10) / 10,
                            body: draft.text.trim(),
                            mentions: draft.mentions.map((m) => m.id),
                          },
                          {
                            onSuccess: (r) => {
                              setDraft(emptyDraft());
                              setComposeAt(null);
                              setActiveThread(r.threadId);
                            },
                          },
                        )
                      }
                    >
                      Comment
                    </button>
                  </div>
                  {create.isError ? <p className="err">{create.error.message}</p> : null}
                </div>
              ) : (
                <button
                  className="btn sm"
                  type="button"
                  style={{ alignSelf: "flex-start" }}
                  onClick={commentHere}
                >
                  <MessageSquarePlus size={14} aria-hidden /> Comment at {clock(abs)}
                </button>
              )}
              {timelineThreads.length === 0 ? (
                <p className="small muted">No comments on the timeline yet.</p>
              ) : null}
              {[...timelineThreads]
                .sort((a, b) => (a.atSeconds ?? 0) - (b.atSeconds ?? 0))
                .map((x) => (
                  <ThreadCard
                    key={x.id}
                    projectId={p.id}
                    thread={x}
                    active={x.id === activeThread}
                    onSelect={() => {
                      setActiveThread(x.id);
                      setT((x.atSeconds ?? 0) - range.start);
                    }}
                    header={<span className="chip">{clock(x.atSeconds ?? 0)}</span>}
                  />
                ))}
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}
