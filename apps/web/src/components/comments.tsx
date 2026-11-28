"use client";

import { Check, RotateCcw } from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { timeAgo } from "../lib/format";
import {
  type TargetType,
  type Thread,
  useCreateThread,
  useMe,
  useMembers,
  useReply,
  useThreads,
  useThreadStatus,
} from "../lib/queries";
import { Avatar } from "./avatar";

/**
 * Comment box with @mention autocomplete of organisation members. The text keeps "@Name"; the
 * mentioned member IDs travel alongside and are re-checked on the server.
 */
export function MentionInput({
  value,
  onChange,
  onSubmit,
  placeholder,
  autoFocus,
  disabled,
}: {
  value: { text: string; mentions: { id: string; name: string }[] };
  onChange: (v: { text: string; mentions: { id: string; name: string }[] }) => void;
  onSubmit?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  const members = useMembers();
  const me = useMe();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [query, setQuery] = useState<{ start: number; text: string } | null>(null);
  const [active, setActive] = useState(0);

  const options = useMemo(() => {
    if (!query) return [];
    const q = query.text.toLowerCase();
    return (members.data?.items ?? [])
      .filter((m) => m.id !== me.data?.member.id)
      .filter((m) => m.displayName.toLowerCase().includes(q) || m.email.toLowerCase().startsWith(q))
      .slice(0, 6);
  }, [query, members.data, me.data]);

  const update = (text: string, caret: number) => {
    // An open "@word" right before the caret starts the autocomplete.
    const m = /(^|\s)@([\p{L}\p{N}._-]{0,30})$/u.exec(text.slice(0, caret));
    setQuery(m ? { start: caret - (m[2]?.length ?? 0) - 1, text: m[2] ?? "" } : null);
    setActive(0);
    // Drop mentions whose "@Name" was deleted from the text.
    onChange({ text, mentions: value.mentions.filter((x) => text.includes(`@${x.name}`)) });
  };

  const pick = (m: { id: string; displayName: string }) => {
    if (!query) return;
    const caret = ref.current?.selectionStart ?? value.text.length;
    const text = `${value.text.slice(0, query.start)}@${m.displayName} ${value.text.slice(caret)}`;
    const mentions = value.mentions.some((x) => x.id === m.id)
      ? value.mentions
      : [...value.mentions, { id: m.id, name: m.displayName }];
    onChange({ text, mentions });
    setQuery(null);
    requestAnimationFrame(() => {
      const pos = query.start + m.displayName.length + 2;
      ref.current?.focus();
      ref.current?.setSelectionRange(pos, pos);
    });
  };

  return (
    <div className="mwrap">
      {options.length > 0 ? (
        <div className="mlist" role="listbox" aria-label="Mention someone">
          {options.map((m, i) => (
            <button
              key={m.id}
              type="button"
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(m);
              }}
            >
              <Avatar id={m.id} name={m.displayName} />
              <span>
                {m.displayName}
                {m.title ? <span className="tiny muted"> · {m.title}</span> : null}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <textarea
        ref={ref}
        className="text"
        value={value.text}
        placeholder={placeholder ?? "Write a comment. Type @ to mention someone."}
        autoFocus={autoFocus}
        disabled={disabled}
        maxLength={4000}
        aria-label="Comment"
        onChange={(e) => update(e.target.value, e.target.selectionStart)}
        onKeyDown={(e) => {
          if (options.length > 0) {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => (a + 1) % options.length);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => (a - 1 + options.length) % options.length);
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              const o = options[active];
              if (o) pick(o);
              return;
            }
            if (e.key === "Escape") {
              e.stopPropagation();
              setQuery(null);
              return;
            }
          }
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onSubmit?.();
          }
        }}
      />
    </div>
  );
}

/** Comment text with mentions highlighted. */
export function CommentText({ text, names }: { text: string; names: string[] }) {
  if (names.length === 0) return <span className="text">{text}</span>;
  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = text.split(new RegExp(`(@(?:${escaped.join("|")}))`, "g"));
  return (
    <span className="text">
      {parts.map((p, i) =>
        p.startsWith("@") && names.includes(p.slice(1)) ? (
          <span key={i} className="mention">
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </span>
  );
}

export const emptyDraft = () => ({ text: "", mentions: [] as { id: string; name: string }[] });

/** One thread: its comments, reply box, resolve and reopen. */
export function ThreadCard({
  projectId,
  thread,
  number,
  active,
  onSelect,
  header,
}: {
  projectId: string;
  thread: Thread;
  number?: number | undefined;
  active?: boolean;
  onSelect?: () => void;
  header?: ReactNode;
}) {
  const members = useMembers();
  const reply = useReply(projectId);
  const status = useThreadStatus(projectId);
  const [draft, setDraft] = useState(emptyDraft);
  const [open, setOpen] = useState(false);
  const names = (members.data?.items ?? []).map((m) => m.displayName);
  const send = () => {
    if (!draft.text.trim()) return;
    reply.mutate(
      { threadId: thread.id, body: draft.text.trim(), mentions: draft.mentions.map((m) => m.id) },
      {
        onSuccess: () => {
          setDraft(emptyDraft());
          setOpen(false);
        },
      },
    );
  };

  return (
    <article
      className={`thread ${active ? "active" : ""} ${thread.status === "resolved" ? "resolved" : ""}`}
      onClick={onSelect}
      aria-label={`Thread on ${thread.targetLabel}`}
    >
      <div className="row between" style={{ gap: 8 }}>
        <span className="row" style={{ gap: 6 }}>
          {number !== undefined ? <span className="chip">{number}</span> : null}
          {header}
          {thread.kind === "change" ? <span className="chip warn">Change request</span> : null}
          {thread.status === "resolved" ? <span className="chip pass">Resolved</span> : null}
        </span>
        <button
          type="button"
          className="tlink"
          disabled={status.isPending}
          onClick={(e) => {
            e.stopPropagation();
            status.mutate({
              threadId: thread.id,
              status: thread.status === "open" ? "resolved" : "open",
            });
          }}
        >
          {thread.status === "open" ? (
            <>
              <Check size={12} aria-hidden /> Resolve
            </>
          ) : (
            <>
              <RotateCcw size={12} aria-hidden /> Reopen
            </>
          )}
        </button>
      </div>
      {thread.comments.map((c) => (
        <div key={c.id} className="msg">
          <Avatar id={c.author.id} name={c.author.name} />
          <div>
            <span className="who">{c.author.name}</span>
            <span className="when">{timeAgo(c.createdAt)}</span>
            <div>
              <CommentText text={c.body} names={names} />
            </div>
          </div>
        </div>
      ))}
      {open ? (
        <div className="composer" onClick={(e) => e.stopPropagation()}>
          <MentionInput
            value={draft}
            onChange={setDraft}
            onSubmit={send}
            autoFocus
            placeholder="Reply. Type @ to mention someone."
          />
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="btn sm" type="button" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button
              className="btn primary sm"
              type="button"
              disabled={!draft.text.trim() || reply.isPending}
              onClick={send}
            >
              Reply
            </button>
          </div>
          {reply.isError ? <p className="err">{reply.error.message}</p> : null}
        </div>
      ) : (
        <button
          type="button"
          className="tlink"
          style={{ alignSelf: "flex-start" }}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(true);
          }}
        >
          Reply
        </button>
      )}
    </article>
  );
}

/** Threads on one target, numbered oldest first (the numbers match the markers on the image). */
export function useTargetComments(
  projectId: string,
  targetType: TargetType,
  targetId: string | null,
) {
  const q = useThreads(projectId, { targetType, targetId: targetId ?? "" }, !!targetId);
  const numbered = [...(q.data?.items ?? [])]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((t, i) => ({ t, n: i + 1 }));
  const markers = numbered.flatMap(({ t, n }) =>
    t.area ? [{ id: t.id, n, area: t.area, resolved: t.status === "resolved" }] : [],
  );
  const open = numbered.filter(({ t }) => t.status === "open").length;
  return { threads: numbered, markers, open, loading: q.isLoading };
}

/** Side pane: a general comment box, then every thread on the target (open first). */
export function CommentsPane({
  projectId,
  targetType,
  targetId,
  targetVersionId,
  threads,
  active,
  onSelect,
}: {
  projectId: string;
  targetType: TargetType;
  targetId: string;
  targetVersionId: string | null;
  threads: { t: Thread; n: number }[];
  active: string | null;
  onSelect: (id: string) => void;
}) {
  const create = useCreateThread(projectId);
  const [draft, setDraft] = useState(emptyDraft);
  const [kind, setKind] = useState<"comment" | "change">("comment");
  const send = () => {
    if (!draft.text.trim()) return;
    create.mutate(
      {
        targetType,
        targetId,
        targetVersionId,
        kind,
        body: draft.text.trim(),
        mentions: draft.mentions.map((m) => m.id),
      },
      {
        onSuccess: (r) => {
          setDraft(emptyDraft());
          onSelect(r.threadId);
        },
      },
    );
  };
  const sorted = [...threads].sort(
    (a, b) => Number(a.t.status === "resolved") - Number(b.t.status === "resolved") || b.n - a.n,
  );
  return (
    <>
      <div className="composer">
        <MentionInput value={draft} onChange={setDraft} onSubmit={send} />
        <div className="row between wrap" style={{ gap: 8 }}>
          <label className="row small" style={{ gap: 6 }}>
            <input
              type="checkbox"
              checked={kind === "change"}
              onChange={(e) => setKind(e.target.checked ? "change" : "comment")}
            />
            Request a change
          </label>
          <button
            className="btn primary sm"
            type="button"
            disabled={!draft.text.trim() || create.isPending}
            onClick={send}
          >
            Comment
          </button>
        </div>
        <span className="tiny muted">
          To point at one part of the image, pick the dashed box tool, then drag or click.
        </span>
        {create.isError ? <p className="err">{create.error.message}</p> : null}
      </div>
      {sorted.length === 0 ? (
        <p className="small muted">No comments yet.</p>
      ) : (
        sorted.map(({ t, n }) => (
          <ThreadCard
            key={t.id}
            projectId={projectId}
            thread={t}
            number={t.area ? n : undefined}
            active={t.id === active}
            onSelect={() => onSelect(t.id)}
          />
        ))
      )}
    </>
  );
}

const DRAWER_FILTERS = [
  { key: "open", label: "Open" },
  { key: "mentions", label: "Mentions me" },
  { key: "mine", label: "Started by me" },
  { key: "resolved", label: "Resolved" },
] as const;

/** Every thread in the project, filtered; each opens its target at the exact spot. */
export function CommentsDrawer({
  projectId,
  onClose,
  onOpen,
}: {
  projectId: string;
  onClose: () => void;
  onOpen: (link: string) => void;
}) {
  const [filter, setFilter] = useState<(typeof DRAWER_FILTERS)[number]["key"]>("open");
  const q = useThreads(projectId, {
    status: filter === "resolved" ? "resolved" : filter === "open" ? "open" : "all",
    ...(filter === "mine" ? { mine: true } : {}),
    ...(filter === "mentions" ? { mentions: true } : {}),
  });
  return (
    <>
      <div className="drawer-scrim" onClick={onClose} aria-hidden />
      <aside
        className="drawer"
        role="dialog"
        aria-label="Comments"
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <header>
          <h2 className="grow">Comments</h2>
          <button className="iconbtn" type="button" aria-label="Close" onClick={onClose} autoFocus>
            ✕
          </button>
        </header>
        <div style={{ padding: "10px 18px 0" }}>
          <div className="seg" role="radiogroup" aria-label="Filter">
            {DRAWER_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                role="radio"
                aria-checked={filter === f.key}
                onClick={() => setFilter(f.key)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
        <div className="content">
          {q.isLoading ? <p className="small muted">Loading…</p> : null}
          {q.data?.items.length === 0 ? <p className="small muted">No comments here.</p> : null}
          {q.data?.items.map((t) => (
            <ThreadCard
              key={t.id}
              projectId={projectId}
              thread={t}
              header={
                <button
                  type="button"
                  className="tlink"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen(t.link);
                  }}
                >
                  {t.targetLabel}
                  {t.area ? (t.area.w > 0 ? " · area" : " · pin") : ""}
                </button>
              }
            />
          ))}
        </div>
      </aside>
    </>
  );
}
