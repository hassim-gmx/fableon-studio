"use client";

import type { ProjectDetailDto } from "@storyforge/shared";
import { Sparkles } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { CommentsPane, useTargetComments } from "../../../../../../components/comments";
import { LessonsCard } from "../../../../../../components/lessons";
import { ImageViewer, type ViewerItem } from "../../../../../../components/image-viewer";
import { CHECK_LABEL, ReviewChecks } from "../../../../../../components/review-checks";
import { usd } from "../../../../../../lib/format";
import {
  type Area,
  type KeyframeItem,
  type KeyframesView,
  useApproveKeyframe,
  useApprovePassed,
  useCreateThread,
  useKeyframes,
  useRedrawKeyframe,
  type FixChecks,
} from "../../../../../../lib/queries";

const STATUS: Record<string, { label: string; tone: string }> = {
  generating: { label: "Redrawing…", tone: "info" },
  in_review: { label: "Reviewing…", tone: "info" },
  awaiting_approval: { label: "Passed", tone: "info" },
  approved: { label: "Approved", tone: "pass" },
  needs_human: { label: "Needs you", tone: "warn" },
  failed: { label: "Needs you", tone: "warn" },
};

const flagged = (i: KeyframeItem) => ["needs_human", "failed"].includes(i.status);
const failedChecks = (i: KeyframeItem) =>
  (i.current.review?.checks ?? [])
    .filter((c) => c.verdict === "fail")
    .map((c) => CHECK_LABEL[c.name] ?? c.name);

/** Review keyframes (mockup step 7): grouped by storyboard, approve per keyframe, scene or all passed. */
export function KeyframesStep({ p }: { p: ProjectDetailDto }) {
  const q = useKeyframes(p.id);
  const approvePassed = useApprovePassed(p.id);
  const [open, setOpen] = useState<{ scene: number; index: number } | null>(null);
  const [focusThread, setFocusThread] = useState<string | null>(null);
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const v = q.data;

  // Deep link from a notification or the comments drawer: ?shot=<id>&thread=<id>.
  const linkShot = params.get("shot");
  const linkThread = params.get("thread");
  useEffect(() => {
    if (!v || !linkShot) return;
    const si = v.scenes.findIndex((s) => s.items.some((i) => i.shotId === linkShot));
    if (si < 0) return;
    setOpen({ scene: si, index: v.scenes[si]?.items.findIndex((i) => i.shotId === linkShot) ?? 0 });
    setFocusThread(linkThread);
    router.replace(pathname, { scroll: false });
  }, [v, linkShot, linkThread, router, pathname]);

  if (!v)
    return <div className="empty">{q.isError ? q.error.message : "Loading the keyframes…"}</div>;

  const passed = v.scenes.reduce((n, s) => n + s.passed, 0);
  const scene = open ? v.scenes[open.scene] : undefined;

  return (
    <>
      <div className="vhead">
        <div>
          <h1>Review keyframes</h1>
          <p>
            Keyframes grouped by storyboard. Open any one to compare it with its panel, read the AI
            review, change one area, or comment.
          </p>
        </div>
        <div className="actions">
          <Link className="btn" href={`/projects/${p.id}/animatic`}>
            Play animatic
          </Link>
          {v.canEdit ? (
            <button
              className="btn primary"
              type="button"
              disabled={passed === 0 || approvePassed.isPending}
              onClick={() => approvePassed.mutate({ sceneId: null })}
            >
              Approve all passed{passed ? ` (${passed})` : ""}
            </button>
          ) : null}
        </div>
      </div>
      {approvePassed.isError ? <p className="err">{approvePassed.error.message}</p> : null}
      {v.scenes.length === 0 ? (
        <div className="card pad stack" style={{ alignItems: "flex-start" }}>
          <h2>No keyframes yet</h2>
          <p className="muted">
            Start a keyframe run and each storyboard's keyframes appear here as they pass review.
          </p>
          <Link className="btn primary" href={`/projects/${p.id}/preflight`}>
            Plan the keyframe run
          </Link>
        </div>
      ) : null}

      {v.scenes.length ? (
        <LessonsCard
          projectId={p.id}
          canEdit={v.canEdit}
          subjects={[
            { value: "film", label: "Whole film" },
            ...[...new Set(v.scenes.flatMap((s) => s.items.map((i) => i.code)))].map((c) => ({
              value: `shot:${c}`,
              label: `Shot ${c}`,
            })),
          ]}
        />
      ) : null}

      {v.scenes.map((s, si) => (
        <section key={s.sceneId} className="scene-sec">
          <div className="row between wrap" style={{ marginBottom: 12 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <h2>
                {s.code} {s.name}
              </h2>
              <span className="chip pass">{s.approved} approved</span>
              {s.passed ? <span className="chip info">{s.passed} passed</span> : null}
              {s.needsHuman ? <span className="chip warn">{s.needsHuman} need you</span> : null}
            </div>
            {v.canEdit && s.passed > 0 ? (
              <button
                className="btn sm"
                type="button"
                disabled={approvePassed.isPending}
                onClick={() => approvePassed.mutate({ sceneId: s.sceneId })}
              >
                Approve {s.code} passed ({s.passed})
              </button>
            ) : null}
          </div>
          <div className="kgrid">
            <Link className="kcard boardtile" href={`/projects/${p.id}/boards?scene=${s.sceneId}`}>
              <div className="art">Open storyboard</div>
              <span className="small muted">
                Approved board, {s.items.filter((i) => i.slot === "start").length} panels
              </span>
            </Link>
            {s.items.map((i, ii) => {
              const st = STATUS[i.status] ?? { label: i.status, tone: "" };
              const fails = failedChecks(i);
              return (
                <button
                  key={`${i.shotId}-${i.slot}`}
                  type="button"
                  className={`kcard ${flagged(i) ? "flag" : ""}`}
                  aria-label={`Open ${i.label}`}
                  onClick={() => setOpen({ scene: si, index: ii })}
                >
                  <div className="art">
                    {i.current.url ? (
                      <img src={i.current.url} alt={i.label} loading="lazy" />
                    ) : null}
                  </div>
                  <span className="tag">
                    {i.openComments > 0 ? (
                      <span className="chip warn">💬 {i.openComments}</span>
                    ) : null}
                    <span className={`chip ${st.tone}`}>{st.label}</span>
                  </span>
                  <span className="row between small">
                    <b>{i.label}</b>
                    {i.current.review ? (
                      <span className="muted">{i.current.review.score} / 100</span>
                    ) : null}
                  </span>
                  {flagged(i) && fails.length ? (
                    <span className="tiny" style={{ color: "var(--attn)" }}>
                      {fails.join(", ")}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </section>
      ))}

      {open && scene ? (
        <KeyframeEditor
          projectId={p.id}
          view={v}
          scene={scene}
          index={open.index}
          onIndex={(index) => setOpen({ ...open, index })}
          onClose={() => {
            setOpen(null);
            setFocusThread(null);
          }}
          focusThread={focusThread}
        />
      ) : null}
    </>
  );
}

function KeyframeEditor({
  projectId,
  view,
  scene,
  index,
  onIndex,
  onClose,
  focusThread,
}: {
  projectId: string;
  view: KeyframesView;
  scene: KeyframesView["scenes"][number];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  focusThread: string | null;
}) {
  const approve = useApproveKeyframe(projectId);
  const redraw = useRedrawKeyframe(projectId);
  const createThread = useCreateThread(projectId);
  const [tab, setTab] = useState(focusThread ? "comments" : "review");
  const [activeThread, setActiveThread] = useState<string | null>(focusThread);
  const [confirm, setConfirm] = useState(false);
  const [comment, setComment] = useState("");
  const [fixArea, setFixArea] = useState<Area | null>(null);
  // Review checks the redraw must fix together, set by "Fix all" or a check\'s own fix.
  const [fixChecks, setFixChecks] = useState<FixChecks>(null);
  const [hover, setHover] = useState<Area | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const item = scene.items[index];
  const comments = useTargetComments(projectId, "keyframe", item?.shotId ?? null);
  // A redraw that ends without a new version did not finish (for example the image API refused
  // it). Watch the item from the moment it is sent so the person is told and can try again.
  const [watch, setWatch] = useState<{ versions: number; sawBusy: boolean } | null>(null);
  const [redrawFailed, setRedrawFailed] = useState(false);
  const itemBusy = item ? ["generating", "in_review"].includes(item.status) : false;
  const versionCount = item?.versions.length ?? 0;
  useEffect(() => {
    if (!watch) return;
    if (itemBusy) {
      if (!watch.sawBusy) setWatch({ ...watch, sawBusy: true });
      return;
    }
    if (!watch.sawBusy) return;
    setRedrawFailed(versionCount <= watch.versions);
    setWatch(null);
  }, [watch, itemBusy, versionCount]);
  useEffect(() => {
    setComment("");
    setFixChecks(null);
    setFixArea(null);
    setHover(null);
    setConfirm(false);
    setWatch(null);
    setRedrawFailed(false);
  }, [index]);
  if (!item) return null;
  const k = item.current;
  const busy = ["generating", "in_review"].includes(item.status);
  const canFix = view.canEdit && !busy;
  const use = (text: string, area: Area | null, checks: FixChecks = null) => {
    setComment(text);
    setFixArea(area);
    setFixChecks(checks);
    setTab("review");
    input.current?.focus();
  };
  const estimate = `about ${usd(view.redrawEstimateUsd)}`;
  const items: ViewerItem[] = scene.items.map((i) => ({
    key: `${i.shotId}-${i.slot}`,
    title: i.label,
    sub: `${scene.code}: ${scene.name}, keyframe v${i.current.version}`,
    url: i.current.url,
    busy: ["generating", "in_review"].includes(i.status),
    chip: STATUS[i.status] ?? { label: i.status, tone: "" },
  }));
  const activeArea = comments.threads.find(({ t }) => t.id === activeThread)?.t.area ?? null;

  return (
    <ImageViewer
      items={items}
      index={index}
      onIndex={onIndex}
      onClose={onClose}
      tab={tab}
      onTab={setTab}
      highlight={hover ?? fixArea ?? (tab === "comments" ? activeArea : null)}
      markers={tab === "comments" ? comments.markers : []}
      activeMarker={activeThread}
      onMarker={(id) => {
        setTab("comments");
        setActiveThread(id);
      }}
      askLabel={`Redraw area · ${estimate}`}
      askPending={redraw.isPending}
      {...(canFix
        ? { onAskArea: (area, text) => redraw.mutate({ keyframeId: k.id, comment: text, area }) }
        : {})}
      commentPending={createThread.isPending}
      onCommentArea={(area, draft) =>
        createThread.mutate(
          {
            targetType: "keyframe",
            targetId: item.shotId,
            targetVersionId: k.id,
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
      tabs={[
        {
          key: "review",
          label: "AI review",
          render: () => (
            <>
              {view.canEdit ? (
                item.status === "approved" ? (
                  <span className="chip pass" style={{ alignSelf: "flex-start" }}>
                    ✓ Approved
                  </span>
                ) : confirm ? (
                  <div className="note stack small" style={{ gap: 8 }} role="alert">
                    <span>
                      <b>Accept {item.label} anyway? </b>
                      {k.review
                        ? `The AI review failed ${failedChecks(item).join(", ").toLowerCase() || "its pass mark"}.`
                        : "It has not been reviewed."}{" "}
                      Your decision is recorded.
                    </span>
                    <div className="row" style={{ justifyContent: "flex-end" }}>
                      <button className="btn sm" type="button" onClick={() => setConfirm(false)}>
                        Cancel
                      </button>
                      <button
                        className="btn primary sm"
                        type="button"
                        disabled={approve.isPending}
                        onClick={() =>
                          approve.mutate(
                            { keyframeId: k.id, override: true },
                            { onSuccess: () => setConfirm(false) },
                          )
                        }
                      >
                        Accept anyway
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    className="btn primary sm"
                    type="button"
                    style={{ alignSelf: "flex-start" }}
                    disabled={busy || approve.isPending}
                    onClick={() =>
                      item.status === "awaiting_approval"
                        ? approve.mutate({ keyframeId: k.id, override: false })
                        : setConfirm(true)
                    }
                  >
                    {item.status === "awaiting_approval" ? "Approve keyframe" : "Accept anyway…"}
                  </button>
                )
              ) : null}
              {approve.isError ? <p className="err">{approve.error.message}</p> : null}
              {k.review ? (
                <>
                  <div className="row between">
                    <b>Score</b>
                    <span
                      className={`chip ${k.review.verdict === "pass" ? "pass" : k.review.verdict === "fail" ? "fail" : "warn"}`}
                    >
                      {k.review.score} / 100
                    </span>
                  </div>
                  {k.review.note ? (
                    <div className={k.review.verdict === "pass" ? "small muted" : "note small"}>
                      {k.review.verdict === "pass" ? null : <b>Summary. </b>}
                      {k.review.note}
                    </div>
                  ) : null}
                  {k.review.scorer === "off" ? (
                    <span className="tiny muted">
                      Identity scorer off: judged by the vision review only.
                    </span>
                  ) : null}
                  <ReviewChecks
                    checks={k.review.checks}
                    canFix={canFix}
                    onUse={(fix, region, check) => use(fix, region, [check])}
                    onHover={setHover}
                  />
                </>
              ) : (
                <p className="small muted">{busy ? "Reviewing…" : "Not reviewed yet."}</p>
              )}
              {view.canEdit ? (
                <form
                  className="stack"
                  style={{ gap: 8, borderTop: "1px solid var(--line)", paddingTop: 14 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    redraw.mutate(
                      {
                        keyframeId: k.id,
                        comment: comment.trim(),
                        area: fixChecks ? null : fixArea,
                        fixChecks,
                      },
                      {
                        onSuccess: () => {
                          setComment("");
                          setFixChecks(null);
                          setFixArea(null);
                          setRedrawFailed(false);
                          setWatch({ versions: item.versions.length, sawBusy: false });
                        },
                      },
                    );
                  }}
                >
                  <b className="small">Redraw with a note</b>
                  <span className="tiny muted">
                    Only the part you describe changes. Or pick the dashed box tool and drag over
                    one area.
                  </span>
                  {k.review && k.review.suggestions.length > 0 ? (
                    <div className="row wrap" style={{ gap: 6 }} aria-label="Suggested redraws">
                      {k.review.suggestions.map((sg, i) => (
                        <button
                          key={sg}
                          type="button"
                          className={`chip suggest ${comment === sg ? "on" : ""}`}
                          disabled={busy}
                          onClick={() =>
                            i === 0 ? use(sg, k.review?.fixArea ?? null, "all") : use(sg, null)
                          }
                        >
                          {i === 0 ? <Sparkles size={12} aria-hidden /> : null}
                          {i === 0 ? <b>Fix all:</b> : null} {sg}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <input
                    ref={input}
                    className="text"
                    placeholder="e.g. warmer lantern light on Mara's face"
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
                      <span>Only the marked area will change.</span>
                      <button
                        className="btn ghost sm"
                        type="button"
                        onClick={() => setFixArea(null)}
                      >
                        Let AI find the area instead
                      </button>
                    </div>
                  ) : null}
                  <button
                    className="btn primary sm"
                    type="submit"
                    style={{ alignSelf: "flex-end" }}
                    disabled={busy || comment.trim().length < 3 || redraw.isPending}
                  >
                    Redraw · {estimate}
                  </button>
                  {busy ? (
                    <span className="tiny muted">
                      Redrawing. The new version appears here when it is reviewed.
                    </span>
                  ) : null}
                  {redraw.isError ? <p className="err">{redraw.error.message}</p> : null}
                  {redrawFailed && !busy ? (
                    <p className="err" role="alert">
                      The redraw did not finish, so nothing changed. Try again; the run monitor
                      shows the reason.
                    </p>
                  ) : null}
                </form>
              ) : null}
            </>
          ),
        },
        {
          key: "compare",
          label: "Compare",
          render: () => (
            <div className="compare">
              <span className="small muted">Approved storyboard panel</span>
              {item.panelUrl ? (
                <img src={item.panelUrl} alt={`${item.code} panel`} />
              ) : (
                <p className="small muted">No panel.</p>
              )}
              <span className="small muted">Keyframe v{k.version}</span>
              {k.url ? <img src={k.url} alt={`${item.label} keyframe`} /> : null}
            </div>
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
              targetType="keyframe"
              targetId={item.shotId}
              targetVersionId={k.id}
              threads={comments.threads}
              active={activeThread}
              onSelect={setActiveThread}
            />
          ),
        },
        {
          key: "versions",
          label: `Versions${item.versions.length > 1 ? ` (${item.versions.length})` : ""}`,
          render: () => (
            <div className="verlist">
              {item.versions.map((ver) => (
                <div key={ver.id} className="ver" aria-current={ver.id === k.id}>
                  <div className="art">
                    {ver.url ? <img src={ver.url} alt={`Version ${ver.version}`} /> : null}
                  </div>
                  <span>
                    v{ver.version}
                    {ver.review ? ` · ${ver.review.score}` : ""}
                    {ver.comment ? ` · “${ver.comment}”` : ""}
                    {ver.id === k.id ? " · current" : ""}
                  </span>
                </div>
              ))}
            </div>
          ),
        },
      ]}
    />
  );
}
