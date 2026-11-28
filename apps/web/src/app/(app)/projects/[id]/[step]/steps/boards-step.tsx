"use client";

import type { ProjectDetailDto } from "@storyforge/shared";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronDown, Download, Sparkles } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { CommentsPane, useTargetComments } from "../../../../../../components/comments";
import { LessonsCard } from "../../../../../../components/lessons";
import { ImageViewer, type ViewerItem } from "../../../../../../components/image-viewer";
import { usd } from "../../../../../../lib/format";
import {
  type Area,
  type Panel,
  type PanelVersion,
  type SceneBoard,
  useApproveBoard,
  useApprovePanel,
  useBoards,
  useChangePanel,
  type FixChecks,
  useCreateThread,
  useThreads,
  useRevertPanel,
  useStartBoards,
} from "../../../../../../lib/queries";

/** One change: a small patch edit around the area, a locate call, and a re-review of the panel. */
const CHANGE_ESTIMATE = "about $0.05";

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

/** Who a new rule can be for: the whole film, each character, each shot. */
function lessonSubjectOptions(scenes: SceneBoard[]): { value: string; label: string }[] {
  const panels = scenes.flatMap((s) => s.panels);
  const cast = [...new Set(panels.flatMap((x) => x.cast))].sort();
  return [
    { value: "film", label: "Whole film" },
    ...cast.map((c) => ({ value: c, label: c.replace(/-/g, " ") })),
    ...panels.map((x) => ({ value: `shot:${x.code}`, label: `Shot ${x.code}` })),
  ];
}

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
  if (v?.approved) return { label: "Approved", tone: "pass" };
  if (!v?.review) return null;
  if (v.review.verdict === "fail") return { label: "Fail", tone: "fail" };
  if (v.review.verdict === "warn") return { label: "Warn", tone: "warn" };
  if (v.origin === "fix") return { label: "Auto-fixed", tone: "info" };
  return { label: "Pass", tone: "pass" };
}

/** Panels the AI review failed (or never reviewed): approving over them needs a confirmation. */
function notPassed(scene: SceneBoard): { code: string; failed: string[] }[] {
  return scene.panels.flatMap((x) => {
    const cur = current(x);
    const r = cur?.review;
    if (cur?.approved || (r && r.verdict !== "fail")) return [];
    return [
      {
        code: x.code,
        failed: r
          ? r.checks.filter((c) => c.verdict === "fail").map((c) => CHECK_LABEL[c.name] ?? c.name)
          : ["Not reviewed"],
      },
    ];
  });
}

/** Storyboards (mockup step 4): every scene drawn, reviewed by AI, changed panel by panel, approved. */
export function BoardsStep({ p }: { p: ProjectDetailDto }) {
  const q = useBoards(p.id);
  const start = useStartBoards(p.id);
  const approve = useApproveBoard(p.id);
  const [sceneId, setSceneId] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [focusThread, setFocusThread] = useState<string | null>(null);
  const v = q.data;
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  // Open threads per panel, for the comment badges on the board.
  const openThreads = useThreads(p.id, { targetType: "panel", status: "open" });

  // Deep link from a notification or the comments drawer: ?shot=<id>&thread=<id> opens the
  // editor on that panel with the thread selected; ?scene=<id> opens that board.
  const linkShot = params.get("shot");
  const linkScene = params.get("scene");
  const linkThread = params.get("thread");
  useEffect(() => {
    if (!v || (!linkShot && !linkScene)) return;
    const sc = linkShot
      ? v.scenes.find((s) => s.panels.some((x) => x.shotId === linkShot))
      : v.scenes.find((s) => s.sceneId === linkScene);
    if (!sc) return;
    setSceneId(sc.sceneId);
    if (linkShot) {
      setOpen(sc.panels.findIndex((x) => x.shotId === linkShot));
      setFocusThread(linkThread);
    }
    // Clear the query so closing the editor does not reopen it.
    router.replace(pathname, { scroll: false });
  }, [v, linkShot, linkScene, linkThread, router, pathname]);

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

  // Approve straight away when every panel passed; otherwise ask the person to confirm first.
  const requestApprove = (sc: SceneBoard) => {
    if (notPassed(sc).length === 0) approve.mutate({ sceneId: sc.sceneId, override: false });
    else setConfirming(true);
  };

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
            onClick={() => requestApprove(scene)}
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

      <LessonsCard projectId={p.id} canEdit={v.canEdit} subjects={lessonSubjectOptions(v.scenes)} />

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
            const comments = (openThreads.data?.items ?? []).filter(
              (t) => t.targetId === x.shotId,
            ).length;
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
                {chip || comments > 0 ? (
                  <span className="pbadges">
                    {comments > 0 ? (
                      <span className="chip warn" aria-label={`${comments} open comments`}>
                        💬 {comments}
                      </span>
                    ) : null}
                    {chip ? <span className={`chip ${chip.tone}`}>{chip.label}</span> : null}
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
          onClose={() => {
            setOpen(null);
            setFocusThread(null);
          }}
          focusThread={focusThread}
          canEdit={v.canEdit && scene.status !== "approved"}
          busy={working}
          {...(canApprove ? { onApprove: () => requestApprove(scene) } : {})}
        />
      ) : null}

      <Dialog.Root open={confirming} onOpenChange={(o) => !approve.isPending && setConfirming(o)}>
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content className="modal" aria-describedby="approve-desc">
            <Dialog.Title asChild>
              <h2>Approve {scene.code} anyway?</h2>
            </Dialog.Title>
            <p id="approve-desc" className="small muted">
              These panels did not pass the AI review. If you approve, the board is locked as it is
              and keyframes are drawn from these panels. Your name and the panels you approved over
              are recorded.
            </p>
            <ul className="stack small" style={{ gap: 6, margin: 0, paddingLeft: 18 }}>
              {notPassed(scene).map((x) => (
                <li key={x.code}>
                  <b>{x.code}</b>: {x.failed.join(", ") || "Score below the pass mark"}
                </li>
              ))}
            </ul>
            {approve.isError ? <p className="err">{approve.error.message}</p> : null}
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <Dialog.Close className="btn" disabled={approve.isPending}>
                Keep reviewing
              </Dialog.Close>
              <button
                className="btn primary"
                type="button"
                disabled={approve.isPending}
                onClick={() =>
                  approve.mutate(
                    { sceneId: scene.sceneId, override: true },
                    {
                      onSuccess: () => {
                        setConfirming(false);
                        setOpen(null);
                      },
                    },
                  )
                }
              >
                {approve.isPending ? "Approving…" : "Approve anyway"}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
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
  onApprove,
  focusThread = null,
}: {
  projectId: string;
  scene: SceneBoard;
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  canEdit: boolean;
  busy: boolean;
  /** Present when the board can be approved now (asks for confirmation if panels failed). */
  onApprove?: () => void;
  /** Thread to open on arrival (from a notification link). */
  focusThread?: string | null;
}) {
  const change = useChangePanel(projectId);
  const revert = useRevertPanel(projectId);
  const approvePanel = useApprovePanel(projectId);
  const [confirmPanel, setConfirmPanel] = useState(false);
  const [comment, setComment] = useState("");
  // The area a picked fix is limited to (the reviewer's region); null redraws the whole panel.
  const [fixArea, setFixArea] = useState<Area | null>(null);
  // Review checks the redraw must fix together, set by "Fix all" or a check\'s own fix.
  const [fixChecks, setFixChecks] = useState<FixChecks>(null);
  const [hoverArea, setHoverArea] = useState<Area | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const createThread = useCreateThread(projectId);
  const [tab, setTab] = useState(focusThread ? "comments" : "review");
  const [activeThread, setActiveThread] = useState<string | null>(focusThread);
  useEffect(() => {
    if (focusThread) {
      setTab("comments");
      setActiveThread(focusThread);
    }
  }, [focusThread]);
  const comments = useTargetComments(projectId, "panel", scene.panels[index]?.shotId ?? null);
  // Start each panel with an empty change box.
  useEffect(() => {
    setComment("");
    setFixChecks(null);
    setFixArea(null);
    setHoverArea(null);
    setConfirmPanel(false);
  }, [index]);
  const activeArea = comments.threads.find(({ t }) => t.id === activeThread)?.t.area ?? null;
  const use = (text: string, area: Area | null, checks: FixChecks = null) => {
    setComment(text);
    setFixArea(area);
    setFixChecks(checks);
    input.current?.focus();
  };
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
      highlight={hoverArea ?? fixArea ?? (tab === "comments" ? activeArea : null)}
      tab={tab}
      onTab={setTab}
      markers={tab === "comments" ? comments.markers : []}
      activeMarker={activeThread}
      onMarker={(id) => {
        setTab("comments");
        setActiveThread(id);
      }}
      commentPending={createThread.isPending}
      onCommentArea={(area, draft) =>
        createThread.mutate(
          {
            targetType: "panel",
            targetId: panel.shotId,
            targetVersionId: cv?.id ?? null,
            area,
            body: draft.text.trim(),
            mentions: draft.mentions.map((m) => m.id),
          },
          {
            onSuccess: (r) => {
              setTab("comments");
              setActiveThread(r.threadId);
            },
          },
        )
      }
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
              {cv && canEdit ? (
                cv.approved ? (
                  <div className="row" style={{ gap: 8 }}>
                    <span className="chip pass">✓ Approved</span>
                    <span className="tiny muted">
                      This panel counts as passed. A change or redraw makes a new version to review.
                    </span>
                  </div>
                ) : confirmPanel ? (
                  <div className="note stack small" style={{ gap: 8 }} role="alert">
                    <span>
                      <b>Approve {panel.code} anyway? </b>
                      {cv.review
                        ? `The AI review failed ${
                            cv.review.checks
                              .filter((c) => c.verdict === "fail")
                              .map((c) => (CHECK_LABEL[c.name] ?? c.name).toLowerCase())
                              .join(", ") || "its pass mark"
                          }.`
                        : "This panel has not been reviewed yet."}{" "}
                      Your approval is recorded.
                    </span>
                    <div className="row" style={{ justifyContent: "flex-end" }}>
                      <button
                        className="btn sm"
                        type="button"
                        onClick={() => setConfirmPanel(false)}
                      >
                        Cancel
                      </button>
                      <button
                        className="btn primary sm"
                        type="button"
                        disabled={approvePanel.isPending}
                        onClick={() =>
                          approvePanel.mutate(
                            { sceneId: scene.sceneId, shotId: panel.shotId, versionId: cv.id },
                            { onSuccess: () => setConfirmPanel(false) },
                          )
                        }
                      >
                        Approve anyway
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    className="btn primary sm"
                    type="button"
                    style={{ alignSelf: "flex-start" }}
                    disabled={busy || approvePanel.isPending}
                    title={busy ? "This board is busy. Approve when it finishes." : undefined}
                    onClick={() =>
                      cv.review && cv.review.verdict !== "fail"
                        ? approvePanel.mutate({
                            sceneId: scene.sceneId,
                            shotId: panel.shotId,
                            versionId: cv.id,
                          })
                        : setConfirmPanel(true)
                    }
                  >
                    Approve panel
                  </button>
                )
              ) : null}
              {approvePanel.isError ? <p className="err">{approvePanel.error.message}</p> : null}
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
                      {cv.review.verdict === "pass" ? null : <b>Summary. </b>}
                      {cv.review.note}
                    </div>
                  ) : null}
                  <div className="acc-list">
                    {cv.review.checks.map((c) => (
                      <details
                        onMouseEnter={() => setHoverArea(c.region)}
                        onMouseLeave={() => setHoverArea(null)}
                        key={`${cv.id}-${c.name}`}
                        className="acc"
                        open={c.verdict === "fail"}
                      >
                        <summary>
                          <span className="grow">{CHECK_LABEL[c.name] ?? c.name}</span>
                          <span
                            className={`chip ${c.verdict === "pass" ? "pass" : c.verdict === "fail" ? "fail" : "warn"}`}
                          >
                            {c.verdict === "pass" ? "Pass" : c.verdict === "warn" ? "Warn" : "Fail"}
                          </span>
                          <ChevronDown size={14} className="acc-arrow" aria-hidden />
                        </summary>
                        <div className="acc-body small">
                          {c.verdict === "pass" ? (
                            <span className="muted">Looks right. Nothing to change.</span>
                          ) : (
                            <>
                              <div>
                                <span className="acc-k">What is wrong</span>
                                {c.issue ||
                                  (cv.review?.note
                                    ? "This review did not itemise the check. The summary above describes the problem, and the suggested redraw below fixes it."
                                    : "This review did not itemise the check. Describe the change in your own words below.")}
                              </div>
                              {c.fix ? (
                                <div>
                                  <span className="acc-k">Suggested change</span>
                                  {c.fix}
                                  {canEdit && !busy ? (
                                    <button
                                      className="btn ghost sm"
                                      type="button"
                                      style={{ marginTop: 6 }}
                                      onClick={() => c.fix && use(c.fix, c.region, [c.name])}
                                    >
                                      Use this change
                                    </button>
                                  ) : null}
                                </div>
                              ) : null}
                            </>
                          )}
                        </div>
                      </details>
                    ))}
                  </div>
                </>
              ) : (
                <p className="muted small">{busy ? "Reviewing…" : "Not reviewed yet."}</p>
              )}
              {canEdit ? (
                <form
                  className="stack"
                  style={{ gap: 8, borderTop: "1px solid var(--line)", paddingTop: 14 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    change.mutate(
                      {
                        sceneId: scene.sceneId,
                        shotId: panel.shotId,
                        comment: comment.trim(),
                        // With checks picked, the redraw chooses the area (or a full redraw).
                        area: fixChecks ? null : fixArea,
                        fixChecks,
                      },
                      {
                        onSuccess: () => {
                          setComment("");
                          setFixChecks(null);
                          setFixArea(null);
                        },
                      },
                    );
                  }}
                >
                  <b className="small">Change the whole panel</b>
                  <span className="tiny muted">
                    Or pick the dashed box tool and drag over one area to change only that part.
                  </span>
                  {cv?.review && cv.review.suggestions.length > 0 ? (
                    <div className="stack" style={{ gap: 6 }} aria-label="Suggested redraws">
                      <span className="tiny muted">Suggested redraws</span>
                      <div className="row wrap" style={{ gap: 6 }}>
                        {cv.review.suggestions.map((sg, i) => (
                          <button
                            key={sg}
                            type="button"
                            className={`chip suggest ${comment === sg ? "on" : ""}`}
                            disabled={busy}
                            title={sg}
                            onClick={() =>
                              i === 0 ? use(sg, cv.review?.fixArea ?? null, "all") : use(sg, null)
                            }
                          >
                            {i === 0 ? <Sparkles size={12} aria-hidden /> : null}
                            {i === 0 ? <b>Fix all:</b> : null} {sg}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  <input
                    ref={input}
                    className="text"
                    placeholder="e.g. Ben looks to the left, toward the woods"
                    value={comment}
                    maxLength={400}
                    disabled={busy}
                    onChange={(e) => {
                      setComment(e.target.value);
                      // A typed change is the person's own words: no longer a picked fix.
                      setFixChecks(null);
                      if (!e.target.value.trim()) setFixArea(null);
                    }}
                  />
                  {fixChecks ? (
                    <div className="area-hint">
                      <span>
                        {fixChecks === "all"
                          ? "One redraw fixes every problem the review found."
                          : "One redraw fixes this problem."}{" "}
                        Problems with the whole picture are drawn again; small ones are fixed in
                        place.
                      </span>
                    </div>
                  ) : null}
                  {fixArea && !fixChecks ? (
                    <div className="area-hint">
                      <span>
                        Only the marked area will change. The rest of the panel stays as it is.
                      </span>
                      <button
                        className="btn ghost sm"
                        type="button"
                        onClick={() => setFixArea(null)}
                      >
                        Change the whole panel instead
                      </button>
                    </div>
                  ) : null}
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
              {onApprove && !cv?.approved && cv?.review?.verdict === "fail" ? (
                <div
                  className="stack"
                  style={{ gap: 6, borderTop: "1px solid var(--line)", paddingTop: 14 }}
                >
                  <b className="small">Happy with it as it is?</b>
                  <span className="tiny muted">
                    You can approve the board even though this panel did not pass. You will be asked
                    to confirm.
                  </span>
                  <button
                    className="btn sm"
                    type="button"
                    style={{ alignSelf: "flex-start" }}
                    onClick={onApprove}
                  >
                    Approve board anyway…
                  </button>
                </div>
              ) : null}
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
          key: "comments",
          label: (
            <>Comments {comments.open > 0 ? <span className="chip">{comments.open}</span> : null}</>
          ),
          render: () => (
            <CommentsPane
              projectId={projectId}
              targetType="panel"
              targetId={panel.shotId}
              targetVersionId={cv?.id ?? null}
              threads={comments.threads}
              active={activeThread}
              onSelect={setActiveThread}
            />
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
              {panel.emotion ? (
                <>
                  <dt>Emotion</dt>
                  <dd>
                    {panel.emotion}
                    {panel.strength ? (
                      <span className="tiny muted" title={panel.strength.reason}>
                        {" "}
                        · strength {panel.strength.level} of 5 ({panel.strength.word}
                        {panel.strength.theatrical ? ", pretending" : ""})
                      </span>
                    ) : null}
                  </dd>
                </>
              ) : null}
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
