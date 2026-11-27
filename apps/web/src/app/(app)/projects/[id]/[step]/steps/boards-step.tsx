"use client";

import type { ProjectDetailDto } from "@storyforge/shared";
import { Download } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ImageViewer, type ViewerItem } from "../../../../../../components/image-viewer";
import { usd } from "../../../../../../lib/format";
import {
  type Panel,
  type PanelVersion,
  type SceneBoard,
  useApproveBoard,
  useBoards,
  useChangePanel,
  useRevertPanel,
  useStartBoards,
} from "../../../../../../lib/queries";

/** One redraw of a panel: a low-quality image edit plus a re-review of that panel. */
const CHANGE_ESTIMATE = "about $0.06";

const STATUS: Record<string, { label: string; tone: string }> = {
  queued: { label: "Waiting", tone: "" },
  generating: { label: "Drawing…", tone: "info" },
  in_review: { label: "Reviewing…", tone: "info" },
  awaiting_approval: { label: "To review", tone: "info" },
  needs_human: { label: "Needs you", tone: "warn" },
  approved: { label: "Approved", tone: "pass" },
};

const CHECK_LABEL: Record<string, string> = {
  needed: "Shot is needed",
  characters: "Right characters",
  identity: "Faces match references",
  wardrobe_props: "Wardrobe and props",
  expression: "Expression",
  framing: "Framing and camera",
  location_time: "Place and time of day",
  continuity: "Continuity",
  technical: "Anatomy and artefacts",
  story_rules: "Story rules",
  clean_frame: "No text in the image",
};

/** Same grid as the composed board PNG (KICKOFF 6.3). */
function cols(n: number): number {
  if (n <= 1) return 1;
  if (n <= 4) return 2;
  if (n <= 9) return 3;
  return 4;
}

const current = (p: Panel): PanelVersion | undefined =>
  p.versions.find((v) => v.id === p.currentVersionId) ?? p.versions[0];

function panelChip(p: Panel): { label: string; tone: string } | null {
  const v = current(p);
  if (!v?.review) return null;
  if (v.review.verdict === "fail") return { label: "Fail", tone: "warn" };
  if (v.review.verdict === "warn") return { label: "Warn", tone: "warn" };
  if (v.origin === "fix") return { label: "Auto-fixed", tone: "info" };
  return { label: "Pass", tone: "pass" };
}

/** Storyboards (mockup step 4): every scene drawn, reviewed by AI, changed panel by panel, approved. */
export function BoardsStep({ p }: { p: ProjectDetailDto }) {
  const q = useBoards(p.id);
  const start = useStartBoards(p.id);
  const approve = useApproveBoard(p.id);
  const [sceneId, setSceneId] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const v = q.data;

  // Default to the first scene that needs the creator, else the first one.
  useEffect(() => {
    if (!v || sceneId) return;
    const first =
      v.scenes.find((s) => s.status === "awaiting_approval" || s.status === "needs_human") ??
      v.scenes[0];
    if (first) setSceneId(first.sceneId);
  }, [v, sceneId]);

  if (!v)
    return <div className="empty">{q.isError ? q.error.message : "Loading the storyboards…"}</div>;

  const approvedCount = v.scenes.filter((s) => s.status === "approved").length;
  const scene = v.scenes.find((s) => s.sceneId === sceneId) ?? v.scenes[0];
  const canApprove =
    !!scene &&
    v.canEdit &&
    !!scene.board &&
    (scene.status === "awaiting_approval" || scene.status === "needs_human");

  const header = (
    <div className="vhead">
      <div>
        <h1>Storyboards</h1>
        <p>
          Every scene is drawn from the approved library and reviewed by AI. Open any panel to read
          its review, change one area, or go back to an earlier version.
        </p>
      </div>
      <div className="actions">
        {v.started ? (
          <span className="chip">{`${approvedCount} of ${v.scenes.length} approved`}</span>
        ) : null}
        <span className="chip">Spent {usd(v.spentUsd)}</span>
        {v.started && scene ? (
          <button
            className="btn primary"
            type="button"
            disabled={!canApprove || approve.isPending}
            onClick={() => approve.mutate(scene.sceneId)}
          >
            {scene.status === "approved" ? `${scene.code} approved` : `Approve ${scene.code} board`}
          </button>
        ) : null}
      </div>
    </div>
  );

  if (!v.started) {
    return (
      <>
        {header}
        <div className="card pad stack">
          <h2>Draw the storyboards</h2>
          <p className="muted">
            {v.estimate.panels} panels across {v.scenes.length} scenes, each reviewed by AI and
            fixed automatically up to twice. The first scene is drawn first so its look carries into
            the others. Boards and captions are laid out in code, so they cost nothing to redo.
          </p>
          {v.libraryPending > 0 ? (
            <p className="err">
              {v.libraryPending} library{" "}
              {v.libraryPending === 1 ? "reference is" : "references are"} not approved yet.{" "}
              <Link href={`/projects/${p.id}/library`}>Finish the library</Link> first.
            </p>
          ) : null}
          {start.isError ? <p className="err">{start.error.message}</p> : null}
          <button
            className="btn primary big"
            type="button"
            style={{ alignSelf: "flex-start" }}
            disabled={v.libraryPending > 0 || !v.libraryReady || !v.canEdit || start.isPending}
            onClick={() => start.mutate(null)}
          >
            Draw storyboards · about {usd(v.estimate.usd)}
          </button>
        </div>
      </>
    );
  }

  if (!scene)
    return (
      <>
        {header}
        <div className="empty">This plan has no scenes.</div>
      </>
    );

  const working = scene.status === "generating" || scene.status === "in_review";
  const st = STATUS[scene.status] ?? { label: scene.status, tone: "" };
  const warnings = scene.panels.filter((x) => {
    const c = panelChip(x);
    return c?.tone === "warn";
  }).length;
  const coverage = new Map<string, number>();
  for (const x of scene.panels) coverage.set(x.framing, (coverage.get(x.framing) ?? 0) + 1);
  const stopped = !v.running && v.scenes.some((s) => s.status !== "approved");

  return (
    <>
      {header}
      {stopped ? (
        <div
          className="card pad row wrap"
          style={{ marginBottom: 16, gap: 14, borderColor: "var(--attn)" }}
          role="alert"
        >
          <div className="grow" style={{ minWidth: 220 }}>
            <b>The storyboard run stopped</b>
            <div className="small muted">
              Something interrupted it. Resume to carry on: panels already drawn are kept and
              approved boards are not touched.
            </div>
          </div>
          {v.canEdit ? (
            <button
              className="btn primary"
              type="button"
              disabled={start.isPending}
              onClick={() => start.mutate(null)}
            >
              {start.isPending ? "Resuming…" : "Resume storyboards"}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="tabs" role="tablist">
        {v.scenes.map((s) => {
          const t = STATUS[s.status] ?? { label: s.status, tone: "" };
          return (
            <button
              key={s.sceneId}
              className="tab"
              type="button"
              role="tab"
              aria-selected={s.sceneId === scene.sceneId}
              onClick={() => setSceneId(s.sceneId)}
            >
              {s.code}: {s.name} <span className={`chip ${t.tone}`}>{t.label}</span>
            </button>
          );
        })}
      </div>

      <div
        className="card pad row wrap"
        style={{ marginBottom: 14, gap: 14 }}
        role="status"
        aria-live="polite"
      >
        {working ? <span className="spinner" aria-hidden /> : null}
        <div className="grow" style={{ minWidth: 220 }}>
          <b>
            {scene.status === "approved"
              ? "Board approved"
              : scene.status === "needs_human"
                ? "This board needs you"
                : scene.status === "awaiting_approval"
                  ? "Ready for your review"
                  : working
                    ? (scene.note ?? st.label)
                    : "Waiting for the first scene to be approved"}
          </b>
          <div className="small muted">
            {scene.status === "needs_human" && scene.note
              ? `${scene.note} Open a panel to change it, or approve the board as it is.`
              : scene.status === "queued"
                ? "Later scenes start once the first board is drawn, using its approved panels as references."
                : `${scene.panels.length} panels, ${warnings} AI ${warnings === 1 ? "warning" : "warnings"}. Updates appear here live.`}
          </div>
        </div>
        {scene.board?.url ? (
          <a
            className="btn sm"
            href={scene.board.url}
            target="_blank"
            rel="noreferrer"
            download={`${scene.code}_storyboard.png`}
          >
            <Download size={14} aria-hidden /> Board PNG
          </a>
        ) : null}
      </div>

      <div className="row wrap" style={{ marginBottom: 14, gap: 6 }}>
        {[...coverage].map(([k, n]) => (
          <span key={k} className="chip">
            {n} {k.toLowerCase()}
          </span>
        ))}
      </div>

      <div className="board">
        <div className="board-title">
          {`${p.name.toUpperCase()}   ·   SCENE ${scene.ordinal}   ·   ${scene.name.toUpperCase()}`}
        </div>
        <div
          className="panels"
          style={{ gridTemplateColumns: `repeat(${cols(scene.panels.length)}, minmax(0, 1fr))` }}
        >
          {scene.panels.map((x, i) => {
            const cv = current(x);
            const chip = panelChip(x);
            return (
              <button
                key={x.shotId}
                className="panel"
                type="button"
                aria-label={`Open ${x.code}`}
                onClick={() => setOpen(i)}
              >
                <div className="art" style={{ position: "relative" }}>
                  {cv?.url ? (
                    <img src={cv.url} alt={`${x.code}: ${x.caption.action}`} loading="lazy" />
                  ) : (
                    <div
                      className="stack"
                      style={{
                        height: "100%",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 6,
                        color: "var(--ink-2)",
                      }}
                    >
                      {working ? <span className="spinner" aria-hidden /> : null}
                      <span className="small">{working ? "Drawing…" : "Not drawn yet"}</span>
                    </div>
                  )}
                </div>
                {chip ? (
                  <span className="pbadges">
                    <span className={`chip ${chip.tone}`}>{chip.label}</span>
                  </span>
                ) : null}
                <div className="cap">
                  <b>{x.code}</b> {x.framing} · {x.caption.action}
                  <br />
                  <i>{x.caption.line}</i>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {open !== null ? (
        <PanelEditor
          projectId={p.id}
          scene={scene}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
          canEdit={v.canEdit && scene.status !== "approved"}
          busy={working}
        />
      ) : null}
    </>
  );
}

function PanelEditor({
  projectId,
  scene,
  index,
  onIndex,
  onClose,
  canEdit,
  busy,
}: {
  projectId: string;
  scene: SceneBoard;
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  canEdit: boolean;
  busy: boolean;
}) {
  const change = useChangePanel(projectId);
  const revert = useRevertPanel(projectId);
  const [comment, setComment] = useState("");
  const panel = scene.panels[index];
  const items: ViewerItem[] = scene.panels.map((x) => ({
    key: x.shotId,
    title: x.code,
    sub: `${scene.code}: ${scene.name}, storyboard panel`,
    url: current(x)?.url ?? null,
    busy,
    ...(panelChip(x) ? { chip: panelChip(x) ?? { label: "", tone: "" } } : {}),
  }));
  if (!panel) return null;
  const cv = current(panel);
  const locked = !canEdit || busy;

  return (
    <ImageViewer
      items={items}
      index={index}
      onIndex={onIndex}
      onClose={onClose}
      askLabel={`Redraw area · ${CHANGE_ESTIMATE}`}
      askPending={change.isPending}
      {...(locked
        ? {}
        : {
            onAskArea: (area, text) =>
              change.mutate({ sceneId: scene.sceneId, shotId: panel.shotId, comment: text, area }),
          })}
      tabs={[
        {
          key: "review",
          label: "AI review",
          render: () => (
            <>
              {cv?.review ? (
                <>
                  <div className="row between">
                    <b>Score</b>
                    <span className={`chip ${cv.review.verdict === "pass" ? "pass" : "warn"}`}>
                      {cv.review.score} / 100
                    </span>
                  </div>
                  {cv.review.note ? (
                    <div className={cv.review.verdict === "pass" ? "small muted" : "note small"}>
                      {cv.review.verdict === "pass" ? null : <b>What to check. </b>}
                      {cv.review.note}
                    </div>
                  ) : null}
                  <div className="checks">
                    {cv.review.checks.map((c) => (
                      <div key={c.name} style={{ display: "contents" }}>
                        <span title={c.note}>
                          {CHECK_LABEL[c.name] ?? c.name}
                          {c.verdict !== "pass" && c.note ? (
                            <span className="tiny muted" style={{ display: "block" }}>
                              {c.note}
                            </span>
                          ) : null}
                        </span>
                        <span className={`chip ${c.verdict === "pass" ? "pass" : "warn"}`}>
                          {c.verdict === "pass" ? "Pass" : c.verdict === "warn" ? "Warn" : "Fail"}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="muted small">{busy ? "Reviewing…" : "Not reviewed yet."}</p>
              )}
              {canEdit ? (
                <form
                  className="stack"
                  style={{ gap: 6, borderTop: "1px solid var(--line)", paddingTop: 14 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    change.mutate(
                      {
                        sceneId: scene.sceneId,
                        shotId: panel.shotId,
                        comment: comment.trim(),
                        area: null,
                      },
                      { onSuccess: () => setComment("") },
                    );
                  }}
                >
                  <b className="small">Change the whole panel</b>
                  <span className="tiny muted">
                    Or pick the dashed box tool and drag over one area to change only that part.
                  </span>
                  <input
                    className="text"
                    placeholder="e.g. Ben looks to the left, toward the woods"
                    value={comment}
                    maxLength={400}
                    disabled={busy}
                    onChange={(e) => setComment(e.target.value)}
                  />
                  <button
                    className="btn primary sm"
                    type="submit"
                    style={{ alignSelf: "flex-end" }}
                    disabled={busy || comment.trim().length < 3 || change.isPending}
                  >
                    Redraw panel · {CHANGE_ESTIMATE}
                  </button>
                  {busy ? (
                    <span className="tiny muted">
                      This board is busy. Changes open again when it finishes.
                    </span>
                  ) : null}
                </form>
              ) : null}
              {change.isError ? <p className="err">{change.error.message}</p> : null}
            </>
          ),
        },
        {
          key: "versions",
          label: `Versions ${panel.versions.length > 1 ? `(${panel.versions.length})` : ""}`,
          render: () => (
            <>
              <p className="tiny muted">
                Going back to an earlier version is free: nothing is redrawn.
              </p>
              <div className="verlist">
                {panel.versions.map((ver) => (
                  <button
                    key={ver.id}
                    className="ver"
                    type="button"
                    aria-pressed={ver.id === panel.currentVersionId}
                    disabled={locked || revert.isPending}
                    title={ver.comment ?? undefined}
                    onClick={() =>
                      ver.id !== panel.currentVersionId &&
                      revert.mutate({
                        sceneId: scene.sceneId,
                        shotId: panel.shotId,
                        versionId: ver.id,
                      })
                    }
                  >
                    <div className="art">
                      {ver.url ? <img src={ver.url} alt={`Version ${ver.version}`} /> : null}
                    </div>
                    <span>
                      v{ver.version} ·{" "}
                      {ver.origin === "draw"
                        ? "first draw"
                        : ver.origin === "fix"
                          ? "automatic fix"
                          : ver.origin === "area"
                            ? "area change"
                            : "your change"}
                      {ver.review ? ` · ${ver.review.score}` : ""}
                      {ver.id === panel.currentVersionId ? " · on the board" : ""}
                    </span>
                  </button>
                ))}
              </div>
              {revert.isError ? <p className="err">{revert.error.message}</p> : null}
            </>
          ),
        },
        {
          key: "details",
          label: "Details",
          render: () => (
            <dl className="kv">
              <dt>Framing</dt>
              <dd>{panel.framing}</dd>
              <dt>Camera</dt>
              <dd>
                {panel.camera}
                {panel.angle ? `, ${panel.angle}` : ""}
              </dd>
              <dt>Duration</dt>
              <dd>{panel.seconds} s</dd>
              <dt>What we see</dt>
              <dd>{panel.action}</dd>
              <dt>Caption</dt>
              <dd>{panel.caption.line}</dd>
              <dt>Cast</dt>
              <dd>{panel.cast.join(", ") || "None"}</dd>
              <dt>Location</dt>
              <dd>{panel.location}</dd>
              {cv ? (
                <>
                  <dt>Cost</dt>
                  <dd>{usd(cv.costUsd)}</dd>
                </>
              ) : null}
            </dl>
          ),
        },
      ]}
    />
  );
}
