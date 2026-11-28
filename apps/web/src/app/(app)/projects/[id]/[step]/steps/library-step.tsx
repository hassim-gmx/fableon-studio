"use client";

import type { ProjectDetailDto } from "@storyforge/shared";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { CommentsPane, useTargetComments } from "../../../../../../components/comments";
import { ImageViewer } from "../../../../../../components/image-viewer";
import { usd } from "../../../../../../lib/format";
import {
  type LibraryAsset,
  useApproveCategory,
  useCreateThread,
  useDecideAsset,
  useLibrary,
  useStartLibrary,
  useUploadReference,
} from "../../../../../../lib/queries";

const CATEGORIES = [
  { key: "all", label: "All" },
  { key: "style", label: "Style" },
  { key: "character", label: "Characters" },
  { key: "extra", label: "Extras" },
  { key: "expression_sheet", label: "Expression sheets" },
  { key: "location", label: "Locations" },
  { key: "environment", label: "Environments" },
  { key: "prop", label: "Props" },
] as const;

const STATUS: Record<string, { label: string; tone: string }> = {
  queued: { label: "Waiting its turn", tone: "" },
  generating: { label: "Drawing…", tone: "info" },
  in_review: { label: "Reviewing…", tone: "info" },
  awaiting_approval: { label: "Awaiting you", tone: "info" },
  needs_human: { label: "Needs you", tone: "warn" },
  approved: { label: "Approved", tone: "pass" },
};

const ratio = (kind: string) =>
  kind === "character"
    ? "2 / 3"
    : kind === "expression_sheet" || kind === "prop"
      ? "1 / 1"
      : "16 / 9";

/** Library (mockup step 3): every reference, reviewed against the Bible, approved by a person. */
export function LibraryStep({ p }: { p: ProjectDetailDto }) {
  const lib = useLibrary(p.id);
  const start = useStartLibrary(p.id);
  const approveAll = useApproveCategory(p.id);
  const [tab, setTab] = useState<(typeof CATEGORIES)[number]["key"]>("all");
  const [viewing, setViewing] = useState<string | null>(null);
  const [viewTab, setViewTab] = useState("review");
  const [activeThread, setActiveThread] = useState<string | null>(null);
  const comments = useTargetComments(p.id, "asset", viewing);
  const createThread = useCreateThread(p.id);
  const v = lib.data;
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  // Deep link from a notification or the comments drawer: ?asset=<id>&thread=<id>.
  const linkAsset = params.get("asset");
  const linkThread = params.get("thread");
  useEffect(() => {
    if (!v || !linkAsset) return;
    if (!v.assets.some((a) => a.id === linkAsset)) return;
    setTab("all");
    setViewing(linkAsset);
    if (linkThread) {
      setViewTab("comments");
      setActiveThread(linkThread);
    }
    router.replace(pathname, { scroll: false });
  }, [v, linkAsset, linkThread, router, pathname]);

  if (!v)
    return <div className="empty">{lib.isError ? lib.error.message : "Loading the library…"}</div>;

  const approved = v.assets.filter((a) => a.status === "approved").length;
  const header = (
    <div className="vhead">
      <div>
        <h1>Library</h1>
        <p>
          Every reference is checked against its Bible file and redrawn where it fails. Expression
          sheets only include the faces this story needs.
        </p>
      </div>
      <div className="actions">
        {v.started ? (
          <span className="chip">{`${approved} of ${v.assets.length} approved`}</span>
        ) : null}
        <span className="chip">Spent {usd(v.spentUsd)}</span>
      </div>
    </div>
  );

  if (!v.started) {
    return (
      <>
        {header}
        <div className="card pad stack">
          <h2>Draw the library</h2>
          <p className="muted">
            {v.estimate.images} draft images at low quality, each reviewed by AI
            {v.estimate.finals > 0
              ? `, then ${v.estimate.finals} final references re-drawn at ${v.estimate.finalQuality} quality once you approve them`
              : "; approved drafts are used as the references"}
            . The style frame comes first; everything else follows it.
          </p>
          {!v.planApproved ? <p className="err">Approve the plan first.</p> : null}
          {start.isError ? <p className="err">{start.error.message}</p> : null}
          <button
            className="btn primary big"
            type="button"
            style={{ alignSelf: "flex-start" }}
            disabled={!v.planApproved || !v.canEdit || start.isPending}
            onClick={() => start.mutate(null)}
          >
            Draw library drafts · about {usd(v.estimate.usd)}
          </button>
        </div>
      </>
    );
  }

  const shown = v.assets.filter((a) => tab === "all" || a.kind === tab);
  const count = (...st: string[]) => v.assets.filter((a) => st.includes(a.status)).length;
  const drawing = count("generating");
  const reviewing = count("in_review");
  const waitingOnYou = count("awaiting_approval", "needs_human");
  const queued = count("queued");
  const style = v.assets.find((a) => a.kind === "style");
  const blockedOnStyle = style && style.status !== "approved" && queued > 0;
  const kinds = CATEGORIES.filter((c) => c.key !== "all" && v.assets.some((a) => a.kind === c.key));
  const viewable = shown
    .map((a) => ({ a, ver: a.versions.find((x) => x.id === a.currentVersionId) ?? a.versions[0] }))
    .filter((x) => x.ver?.url);
  const viewIndex = viewable.findIndex((x) => x.a.id === viewing);

  return (
    <>
      {header}
      {!v.running && approved < v.assets.length ? (
        <div
          className="card pad row wrap"
          style={{ marginBottom: 16, gap: 14, borderColor: "var(--attn)" }}
          role="alert"
        >
          <div className="grow" style={{ minWidth: 220 }}>
            <b>The library run stopped</b>
            <div className="small muted">
              Something interrupted it. Resume to carry on: images already waiting for you are kept,
              and nothing that is approved is redrawn.
            </div>
          </div>
          {v.canEdit ? (
            <button
              className="btn primary"
              type="button"
              disabled={start.isPending}
              onClick={() => start.mutate(null)}
            >
              {start.isPending ? "Resuming…" : "Resume library"}
            </button>
          ) : null}
        </div>
      ) : null}
      <div
        className="card pad row wrap"
        style={{ marginBottom: 16, gap: 14 }}
        role="status"
        aria-live="polite"
      >
        {drawing + reviewing > 0 ? <span className="spinner" aria-hidden /> : null}
        <div className="grow" style={{ minWidth: 220 }}>
          <b>
            {drawing + reviewing > 0
              ? `Working: drawing ${drawing}, reviewing ${reviewing}`
              : waitingOnYou > 0
                ? `${waitingOnYou} ${waitingOnYou === 1 ? "reference is" : "references are"} waiting for your decision`
                : queued > 0
                  ? "Waiting for your approval to continue"
                  : "Library complete"}
          </b>
          <div className="small muted">
            {blockedOnStyle
              ? "Next: approve the style frame. Characters, extras, locations and props start drawing as soon as you do, and every later image follows its look."
              : `${approved} approved, ${waitingOnYou} waiting on you, ${drawing + reviewing} in progress, ${queued} queued. Updates appear here live.`}
          </div>
        </div>
        <div
          className="progress"
          style={{ width: 180 }}
          aria-label={`${approved} of ${v.assets.length} approved`}
        >
          <i style={{ width: `${(approved / Math.max(1, v.assets.length)) * 100}%` }} />
        </div>
      </div>

      <div className="tabs" role="tablist">
        {CATEGORIES.filter((c) => c.key === "all" || kinds.some((k) => k.key === c.key)).map(
          (c) => {
            const items = v.assets.filter((a) => c.key === "all" || a.kind === c.key);
            const waiting = items.filter(
              (a) => a.status === "awaiting_approval" || a.status === "needs_human",
            ).length;
            return (
              <button
                key={c.key}
                className="tab"
                role="tab"
                aria-selected={tab === c.key}
                onClick={() => setTab(c.key)}
              >
                {c.label} <span className={`chip ${waiting ? "warn" : ""}`}>{items.length}</span>
              </button>
            );
          },
        )}
      </div>

      {(tab === "all" ? kinds : kinds.filter((k) => k.key === tab)).map((k) => {
        const items = shown.filter((a) => a.kind === k.key);
        const waiting = items.filter((a) => a.status === "awaiting_approval").length;
        return (
          <section key={k.key} style={{ marginBottom: 28 }}>
            <div className="row between wrap" style={{ marginBottom: 12 }}>
              <div className="row">
                <h2>{k.label}</h2>
                <span
                  className={`chip ${items.every((a) => a.status === "approved") ? "pass" : waiting ? "warn" : ""}`}
                >
                  {items.every((a) => a.status === "approved")
                    ? "All approved"
                    : `${waiting} waiting`}
                </span>
              </div>
              {waiting > 0 && v.canEdit ? (
                <button
                  className="btn sm"
                  type="button"
                  disabled={approveAll.isPending}
                  onClick={() => approveAll.mutate(k.key)}
                >
                  Approve all passed {k.label.toLowerCase()}
                </button>
              ) : null}
            </div>
            <div
              className="grid"
              style={{
                gridTemplateColumns: `repeat(auto-fill, minmax(${k.key === "expression_sheet" || k.key === "prop" ? 170 : 240}px, 1fr))`,
              }}
            >
              {items.map((a) => (
                <AssetCard
                  key={a.id}
                  a={a}
                  projectId={p.id}
                  canEdit={v.canEdit}
                  onOpen={() => setViewing(a.id)}
                />
              ))}
            </div>
          </section>
        );
      })}
      {viewIndex >= 0 ? (
        <ImageViewer
          items={viewable.map(({ a, ver }) => ({
            key: a.id,
            title: a.name,
            sub: `Library, ${CATEGORIES.find((c) => c.key === a.kind)?.label.toLowerCase() ?? a.kind}`,
            url: ver?.url ?? null,
            busy: a.status === "generating" || a.status === "in_review",
            chip: STATUS[a.status] ?? { label: a.status, tone: "" },
          }))}
          index={viewIndex}
          onIndex={(i) => setViewing(viewable[i]?.a.id ?? null)}
          onClose={() => {
            setViewing(null);
            setActiveThread(null);
            setViewTab("review");
          }}
          tab={viewTab}
          onTab={setViewTab}
          markers={viewTab === "comments" ? comments.markers : []}
          activeMarker={activeThread}
          onMarker={(id) => {
            setViewTab("comments");
            setActiveThread(id);
          }}
          highlight={
            viewTab === "comments"
              ? (comments.threads.find(({ t }) => t.id === activeThread)?.t.area ?? null)
              : null
          }
          commentPending={createThread.isPending}
          onCommentArea={(area, draft) => {
            const target = viewable[viewIndex];
            if (!target) return;
            createThread.mutate(
              {
                targetType: "asset",
                targetId: target.a.id,
                targetVersionId: target.ver?.id ?? null,
                area,
                body: draft.text.trim(),
                mentions: draft.mentions.map((m) => m.id),
              },
              {
                onSuccess: (r) => {
                  setViewTab("comments");
                  setActiveThread(r.threadId);
                },
              },
            );
          }}
          tabs={[
            {
              key: "review",
              label: "AI review",
              render: () => {
                const r = viewable[viewIndex]?.ver?.review;
                return r ? (
                  <>
                    <div className="row between">
                      <b>Score</b>
                      <span className={`chip ${r.score >= 85 ? "pass" : "warn"}`}>
                        {r.score} / 100
                      </span>
                    </div>
                    <p className="small muted">{r.note}</p>
                    <div className="checks">
                      {r.attributes.map((c) => (
                        <div key={c.name} style={{ display: "contents" }}>
                          <span>
                            {c.name}
                            {c.verdict !== "pass" ? (
                              <span className="tiny muted" style={{ display: "block" }}>
                                {c.note}
                              </span>
                            ) : null}
                          </span>
                          <span className={`chip ${c.verdict === "pass" ? "pass" : "warn"}`}>
                            {c.verdict}
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="small muted">Not reviewed yet.</p>
                );
              },
            },
            {
              key: "comments",
              label: (
                <>
                  Comments{" "}
                  {comments.open > 0 ? <span className="chip">{comments.open}</span> : null}
                </>
              ),
              render: () => {
                const target = viewable[viewIndex];
                return target ? (
                  <CommentsPane
                    projectId={p.id}
                    targetType="asset"
                    targetId={target.a.id}
                    targetVersionId={target.ver?.id ?? null}
                    threads={comments.threads}
                    active={activeThread}
                    onSelect={setActiveThread}
                  />
                ) : null;
              },
            },
          ]}
        />
      ) : null}
    </>
  );
}

function AssetCard({
  a,
  projectId,
  canEdit,
  onOpen,
}: {
  a: LibraryAsset;
  projectId: string;
  canEdit: boolean;
  onOpen: () => void;
}) {
  const decide = useDecideAsset(projectId);
  const upload = useUploadReference(projectId);
  const [picked, setPicked] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState("");

  const current = a.versions.find((x) => x.id === (picked ?? a.currentVersionId)) ?? a.versions[0];
  const deciding = a.status === "awaiting_approval" || a.status === "needs_human";
  // Candidates from the latest round: the newest versions that have the same attempt, shown as a strip.
  const candidates = deciding
    ? a.versions.filter((x) => x.review && x.quality === "low").slice(0, 3)
    : [];
  const st = STATUS[a.status] ?? { label: a.status, tone: "" };
  const failed = current?.review?.attributes.filter((x) => x.verdict !== "pass") ?? [];

  return (
    <article
      className="card"
      style={{ overflow: "hidden", display: "flex", flexDirection: "column" }}
    >
      <div className="art" style={{ aspectRatio: ratio(a.kind), borderRadius: 0 }}>
        {current?.url ? (
          <button
            type="button"
            className="zoomable"
            aria-label={`View ${a.name} full size`}
            onClick={onOpen}
            style={{
              all: "unset",
              display: "block",
              width: "100%",
              height: "100%",
              cursor: "zoom-in",
            }}
          >
            <img
              src={current.url}
              alt={a.name}
              style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
            />
          </button>
        ) : (
          <div
            className="stack"
            style={{
              height: "100%",
              alignItems: "center",
              justifyContent: "center",
              textAlign: "center",
              padding: 12,
              gap: 6,
              color: "var(--ink-2)",
            }}
          >
            {a.status === "generating" || a.status === "in_review" ? (
              <span className="spinner" aria-hidden />
            ) : null}
            <span className="small">
              {a.status === "generating"
                ? "Drawing…"
                : a.status === "in_review"
                  ? "Reviewing…"
                  : a.waitingFor.length > 0
                    ? `Starts after ${a.waitingFor.join(" and ")} ${a.waitingFor.length > 1 ? "are" : "is"} approved`
                    : "Starting…"}
            </span>
          </div>
        )}
      </div>
      <div className="stack" style={{ padding: "12px 14px", gap: 8, flex: 1 }}>
        <div className="row between" style={{ alignItems: "flex-start" }}>
          <h3>{a.name}</h3>
          <span className={`chip ${st.tone}`}>{st.label}</span>
        </div>
        {candidates.length > 1 ? (
          <div className="row" style={{ gap: 6 }} role="radiogroup" aria-label="Candidates">
            {candidates.map((c, i) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={c.id === current?.id}
                onClick={() => setPicked(c.id)}
                style={{
                  width: 54,
                  aspectRatio: ratio(a.kind),
                  padding: 0,
                  borderRadius: 6,
                  overflow: "hidden",
                  border:
                    c.id === current?.id ? "2px solid var(--primary)" : "1px solid var(--line)",
                  cursor: "pointer",
                  background: "var(--surface-2)",
                }}
                title={`Candidate ${i + 1}${c.review ? `, score ${c.review.score}` : ""}`}
              >
                {c.url ? (
                  <img
                    src={c.url}
                    alt={`Candidate ${i + 1}`}
                    style={{ width: "100%", height: "100%", objectFit: "cover" }}
                  />
                ) : null}
              </button>
            ))}
          </div>
        ) : null}
        {current?.review ? (
          <div className="small">
            <span className={`chip ${current.review.score >= 85 ? "pass" : "warn"}`}>
              {current.review.score} / 100
            </span>{" "}
            <span className="muted">{current.review.note}</span>
          </div>
        ) : null}
        {a.note ? (
          <div className="small" style={{ color: "var(--attn)", fontWeight: 600 }}>
            {a.note}
          </div>
        ) : null}
        {failed.length > 0 && deciding ? (
          <div className="tiny muted">
            Check: {failed.map((f) => `${f.name} (${f.note})`).join("; ")}
          </div>
        ) : null}

        {canEdit && deciding ? (
          rejecting ? (
            <form
              className="stack"
              style={{ gap: 6 }}
              onSubmit={(e) => {
                e.preventDefault();
                decide.mutate(
                  { assetId: a.id, decision: "reject", versionId: current?.id, comment },
                  { onSuccess: () => setRejecting(false) },
                );
              }}
            >
              <input
                className="text"
                autoFocus
                placeholder="What should change? e.g. beard shorter"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                maxLength={400}
              />
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button className="btn sm" type="button" onClick={() => setRejecting(false)}>
                  Cancel
                </button>
                <button
                  className="btn primary sm"
                  type="submit"
                  disabled={comment.trim().length < 3 || decide.isPending}
                >
                  Redraw · about $0.05
                </button>
              </div>
            </form>
          ) : (
            <div className="row wrap" style={{ marginTop: "auto", gap: 6 }}>
              <button
                className="btn primary sm"
                type="button"
                disabled={decide.isPending}
                onClick={() =>
                  decide.mutate({ assetId: a.id, decision: "approve", versionId: current?.id })
                }
              >
                Approve
              </button>
              <button className="btn sm" type="button" onClick={() => setRejecting(true)}>
                Request a change
              </button>
            </div>
          )
        ) : null}
        {canEdit &&
        a.status !== "approved" &&
        (a.kind === "character" || a.kind === "location" || a.kind === "extra") ? (
          <label className="btn ghost sm" style={{ alignSelf: "flex-start" }}>
            {upload.isPending ? "Uploading…" : "Use my own image"}
            <input
              type="file"
              accept="image/png,image/jpeg"
              hidden
              onChange={(e) =>
                e.target.files?.[0] && upload.mutate({ assetId: a.id, file: e.target.files[0] })
              }
            />
          </label>
        ) : null}
        {decide.isError ? <p className="err">{decide.error.message}</p> : null}
        {upload.isError ? <p className="err">{upload.error.message}</p> : null}
      </div>
    </article>
  );
}
