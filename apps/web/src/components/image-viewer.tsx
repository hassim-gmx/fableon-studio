"use client";

import {
  ChevronLeft,
  ChevronRight,
  Maximize,
  SquareDashed,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { emptyDraft, MentionInput } from "./comments";

export interface ViewerArea {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ViewerItem {
  key: string;
  title: string;
  sub?: string;
  url: string | null;
  /** Shimmer over the image while it is being redrawn. */
  busy?: boolean;
  chip?: { label: string; tone: string };
}

export interface ViewerTab {
  key: string;
  label: ReactNode;
  render: () => ReactNode;
}

const ZOOMS = [1, 1.5, 2, 3, 4];

/** A comment thread anchored on the image: an area, or a pin when w and h are 0. */
export interface ViewerMarker {
  id: string;
  n: number;
  area: ViewerArea;
  resolved: boolean;
}

export type CommentDraft = ReturnType<typeof emptyDraft>;

/**
 * Full-screen image viewer and editor (mockup "editor"): zoom, previous and next, side tabs, and,
 * when `onAskArea` is given, drag a box over the image and ask AI to change only that area.
 */
export function ImageViewer({
  items,
  index,
  onIndex,
  onClose,
  tabs = [],
  actions,
  onAskArea,
  askLabel = "Ask AI to change",
  askPending = false,
  highlight = null,
  onCommentArea,
  commentPending = false,
  markers = [],
  activeMarker = null,
  onMarker,
  tab: tabProp,
  onTab,
}: {
  items: ViewerItem[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  tabs?: ViewerTab[];
  actions?: ReactNode;
  onAskArea?: (area: ViewerArea, comment: string) => void;
  askLabel?: string;
  askPending?: boolean;
  /** An area to show on the image (a reviewer's problem region, or the area a fix will touch). */
  highlight?: ViewerArea | null;
  /** When given, an area or a pin can carry a comment for the team instead of an AI change. */
  onCommentArea?: (area: ViewerArea, draft: CommentDraft) => void;
  commentPending?: boolean;
  markers?: ViewerMarker[];
  activeMarker?: string | null;
  onMarker?: (id: string) => void;
  /** Controlled side tab (for example to jump to Comments from a marker or a link). */
  tab?: string;
  onTab?: (key: string) => void;
}) {
  const item = items[index];
  const canvas = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const [zoom, setZoom] = useState(0);
  const [fit, setFit] = useState<{ w: number; h: number } | null>(null);
  const [tool, setTool] = useState<"view" | "area">("view");
  const [drag, setDrag] = useState<{ x0: number; y0: number; area: ViewerArea } | null>(null);
  const [area, setArea] = useState<ViewerArea | null>(null);
  const [comment, setComment] = useState("");
  const [draft, setDraft] = useState(emptyDraft);
  const [mode, setMode] = useState<"ai" | "comment">(onAskArea ? "ai" : "comment");
  const [tabState, setTabState] = useState(tabs[0]?.key ?? "");
  const tab = tabProp ?? tabState;
  const setTab = onTab ?? setTabState;
  const dialog = useRef<HTMLDivElement>(null);

  const go = useCallback(
    (d: number) => {
      const n = index + d;
      if (n >= 0 && n < items.length) onIndex(n);
    },
    [index, items.length, onIndex],
  );

  // Reset the selection and zoom when moving to another image.
  useEffect(() => {
    setArea(null);
    setComment("");
    setDraft(emptyDraft());
    setZoom(0);
  }, [item?.key]);
  // Without an AI change available (locked or busy), the area tool only comments.
  useEffect(() => {
    if (!onAskArea) setMode("comment");
  }, [onAskArea]);

  // Focus and scroll lock once per opening, so a re-render never steals focus from an input.
  useEffect(() => {
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      prev?.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A confirmation dialog opened on top of the viewer owns the keyboard.
      if (e.target instanceof Element && e.target.closest(".modal")) return;
      const typing =
        e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (e.key === "Escape") {
        if (area) setArea(null);
        else onClose();
      } else if (!typing && e.key === "ArrowLeft") go(-1);
      else if (!typing && e.key === "ArrowRight") go(1);
      else if (!typing && (e.key === "+" || e.key === "="))
        setZoom((z) => Math.min(ZOOMS.length - 1, z + 1));
      else if (!typing && e.key === "-") setZoom((z) => Math.max(0, z - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [area, go, onClose]);

  // Fit the image to the canvas; zoom multiplies the fitted size.
  const measure = useCallback(() => {
    const c = canvas.current;
    const i = img.current;
    if (!c || !i?.naturalWidth) return;
    const pad = window.innerWidth < 760 ? 28 : 56;
    const s = Math.min(
      (c.clientWidth - pad) / i.naturalWidth,
      (c.clientHeight - pad) / i.naturalHeight,
    );
    setFit({ w: Math.max(80, i.naturalWidth * s), h: Math.max(45, i.naturalHeight * s) });
  }, []);
  useLayoutEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ro = new ResizeObserver(measure);
    ro.observe(c);
    return () => ro.disconnect();
  }, [measure]);

  const scale = ZOOMS[zoom] ?? 1;
  const pct = (e: React.PointerEvent) => {
    const r = img.current?.getBoundingClientRect();
    if (!r) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)),
      y: Math.max(0, Math.min(100, ((e.clientY - r.top) / r.height) * 100)),
    };
  };
  const canArea = !!onAskArea || !!onCommentArea;
  const selecting = tool === "area" && canArea && !!item?.url;

  if (!item) return null;
  const shown = drag?.area ?? area;
  const activeTab = tabs.find((t) => t.key === tab) ?? tabs[0];

  return (
    <div
      className="ed-wrap"
      role="dialog"
      aria-modal="true"
      aria-label={`${item.title}, full size`}
    >
      <div className="ed" ref={dialog} tabIndex={-1}>
        <div className="ed-head">
          <button
            className="iconbtn"
            type="button"
            aria-label="Previous"
            disabled={index === 0}
            onClick={() => go(-1)}
          >
            <ChevronLeft size={18} aria-hidden />
          </button>
          <div className="grow" style={{ minWidth: 160 }}>
            {item.sub ? <div className="small muted">{item.sub}</div> : null}
            <h2>{item.title}</h2>
          </div>
          {item.chip ? <span className={`chip ${item.chip.tone}`}>{item.chip.label}</span> : null}
          <span className="small muted">
            {index + 1} of {items.length}
          </span>
          <button
            className="iconbtn"
            type="button"
            aria-label="Next"
            disabled={index === items.length - 1}
            onClick={() => go(1)}
          >
            <ChevronRight size={18} aria-hidden />
          </button>
          {actions ? <span className="row">{actions}</span> : null}
          <button className="iconbtn" type="button" aria-label="Close" onClick={onClose}>
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className={`ed-body ${tabs.length === 0 ? "solo" : ""}`}>
          <div className="ed-tools" role="toolbar" aria-label="Canvas tools">
            {canArea ? (
              <button
                className="tool"
                type="button"
                aria-pressed={tool === "area"}
                title={
                  onAskArea
                    ? "Select an area to change or comment on"
                    : "Select an area or drop a pin to comment"
                }
                aria-label="Select an area"
                onClick={() => setTool((t) => (t === "area" ? "view" : "area"))}
              >
                <SquareDashed size={18} aria-hidden />
              </button>
            ) : null}
            <button
              className="tool"
              type="button"
              aria-label="Zoom in"
              disabled={zoom === ZOOMS.length - 1}
              onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))}
            >
              <ZoomIn size={18} aria-hidden />
            </button>
            <button
              className="tool"
              type="button"
              aria-label="Zoom out"
              disabled={zoom === 0}
              onClick={() => setZoom((z) => Math.max(0, z - 1))}
            >
              <ZoomOut size={18} aria-hidden />
            </button>
            <button
              className="tool"
              type="button"
              aria-label="Fit to screen"
              onClick={() => setZoom(0)}
            >
              <Maximize size={18} aria-hidden />
            </button>
          </div>
          <div className="ed-canvas" ref={canvas}>
            {item.url ? (
              <div
                className={`cv ${selecting ? "selecting" : ""}`}
                style={fit ? { width: fit.w * scale } : { maxWidth: "100%" }}
                onPointerDown={(e) => {
                  if (!selecting || (e.target as HTMLElement).closest(".popover")) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const p = pct(e);
                  setArea(null);
                  setDrag({ x0: p.x, y0: p.y, area: { x: p.x, y: p.y, w: 0, h: 0 } });
                }}
                onPointerMove={(e) => {
                  if (!drag) return;
                  const p = pct(e);
                  setDrag({
                    ...drag,
                    area: {
                      x: Math.min(drag.x0, p.x),
                      y: Math.min(drag.y0, p.y),
                      w: Math.abs(p.x - drag.x0),
                      h: Math.abs(p.y - drag.y0),
                    },
                  });
                }}
                onPointerUp={() => {
                  if (!drag) return;
                  if (drag.area.w >= 3 && drag.area.h >= 3) setArea(drag.area);
                  else if (onCommentArea) {
                    // A click without a drag drops a comment pin.
                    setArea({ x: drag.x0, y: drag.y0, w: 0, h: 0 });
                    setMode("comment");
                  }
                  setDrag(null);
                }}
              >
                <img
                  ref={img}
                  src={item.url}
                  alt={item.title}
                  draggable={false}
                  onLoad={measure}
                  style={{ width: "100%" }}
                />
                {item.busy ? <div className="shimmer" aria-hidden /> : null}
                {!shown && highlight ? (
                  <div
                    className="sel hl"
                    aria-hidden
                    style={{
                      left: `${highlight.x}%`,
                      top: `${highlight.y}%`,
                      width: `${highlight.w}%`,
                      height: `${highlight.h}%`,
                    }}
                  />
                ) : null}
                {markers.map((m) => (
                  <div
                    key={m.id}
                    className={`marker ${m.area.w === 0 ? "pin" : ""} ${m.resolved ? "res" : ""} ${m.id === activeMarker ? "hot" : ""}`}
                    style={{
                      left: `${m.area.x}%`,
                      top: `${m.area.y}%`,
                      width: `${m.area.w}%`,
                      height: `${m.area.h}%`,
                    }}
                  >
                    <button
                      type="button"
                      className="n"
                      aria-label={`Open comment ${m.n}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => onMarker?.(m.id)}
                    >
                      {m.n}
                    </button>
                  </div>
                ))}
                {shown && shown.w > 0 ? (
                  <div
                    className="sel"
                    style={{
                      left: `${shown.x}%`,
                      top: `${shown.y}%`,
                      width: `${shown.w}%`,
                      height: `${shown.h}%`,
                    }}
                  />
                ) : null}
                {area && canArea ? (
                  <form
                    className="popover"
                    style={{
                      left: `min(${area.x}%, calc(100% - 318px))`,
                      top: area.y + area.h > 70 ? undefined : `calc(${area.y + area.h}% + 8px)`,
                      bottom: area.y + area.h > 70 ? `calc(${100 - area.y}% + 8px)` : undefined,
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (mode === "ai" && onAskArea) {
                        onAskArea(area, comment.trim());
                        setComment("");
                      } else if (onCommentArea) {
                        onCommentArea(area, draft);
                        setDraft(emptyDraft());
                      }
                      setArea(null);
                      setTool("view");
                    }}
                  >
                    {onAskArea && onCommentArea && area.w > 0 ? (
                      <div className="seg" role="radiogroup" aria-label="What to do">
                        <button
                          type="button"
                          role="radio"
                          aria-checked={mode === "ai"}
                          onClick={() => setMode("ai")}
                        >
                          Ask AI to change
                        </button>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={mode === "comment"}
                          onClick={() => setMode("comment")}
                        >
                          Comment
                        </button>
                      </div>
                    ) : (
                      <b className="small">
                        {mode === "ai"
                          ? "Change only this area"
                          : area.w > 0
                            ? "Comment on this area"
                            : "Comment on this spot"}
                      </b>
                    )}
                    {mode === "ai" && onAskArea && area.w > 0 ? (
                      <input
                        className="text"
                        autoFocus
                        placeholder="e.g. make the lantern glow brighter"
                        value={comment}
                        maxLength={400}
                        onChange={(e) => setComment(e.target.value)}
                      />
                    ) : (
                      <MentionInput
                        value={draft}
                        onChange={setDraft}
                        autoFocus
                        placeholder="Comment for the team. Type @ to mention someone."
                      />
                    )}
                    <div className="row" style={{ justifyContent: "flex-end" }}>
                      <button className="btn sm" type="button" onClick={() => setArea(null)}>
                        Cancel
                      </button>
                      {mode === "ai" && onAskArea && area.w > 0 ? (
                        <button
                          className="btn primary sm"
                          type="submit"
                          disabled={comment.trim().length < 3 || askPending || !!item.busy}
                        >
                          {askLabel}
                        </button>
                      ) : (
                        <button
                          className="btn primary sm"
                          type="submit"
                          disabled={!draft.text.trim() || commentPending}
                        >
                          Comment
                        </button>
                      )}
                    </div>
                  </form>
                ) : null}
              </div>
            ) : (
              <div
                className="stack"
                style={{ alignItems: "center", gap: 8, color: "var(--ink-2)" }}
              >
                {item.busy ? <span className="spinner" aria-hidden /> : null}
                <span>{item.busy ? "Drawing…" : "No image yet."}</span>
              </div>
            )}
            {selecting && !area && !drag ? (
              <div
                className="small"
                style={{
                  position: "absolute",
                  bottom: 10,
                  left: 0,
                  right: 0,
                  textAlign: "center",
                  color: "var(--ink-2)",
                }}
              >
                {onCommentArea
                  ? "Drag over an area, or click to drop a pin."
                  : "Drag over the part you want changed."}
              </div>
            ) : null}
          </div>
          {tabs.length > 0 ? (
            <div className="ed-side">
              <div className="tabs" role="tablist">
                {tabs.map((t) => (
                  <button
                    key={t.key}
                    className="tab"
                    type="button"
                    role="tab"
                    aria-selected={activeTab?.key === t.key}
                    onClick={() => setTab(t.key)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="side-pane" role="tabpanel">
                {activeTab?.render()}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
