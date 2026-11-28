"use client";

import { Bell } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { timeAgo } from "../lib/format";
import { useMarkRead, useNotifications } from "../lib/queries";

/** In-app notifications: unread badge, a list, and links that open the exact spot. */
export function NotificationBell() {
  const q = useNotifications();
  const read = useMarkRead();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const unread = q.data?.unread ?? 0;

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === "Escape" : !wrap.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div ref={wrap} style={{ position: "relative" }}>
      <button
        type="button"
        className="iconbtn"
        aria-label={unread ? `${unread} unread notifications` : "Notifications"}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
      >
        <Bell size={18} aria-hidden />
        {unread > 0 ? <span className="badge">{unread > 99 ? "99+" : unread}</span> : null}
      </button>
      {open ? (
        <div className="notif-pop" role="dialog" aria-label="Notifications">
          <div className="row between" style={{ padding: "6px 8px" }}>
            <b>Notifications</b>
            {unread > 0 ? (
              <button type="button" className="tlink" onClick={() => read.mutate("all")}>
                Mark all read
              </button>
            ) : null}
          </div>
          {(q.data?.items ?? []).length === 0 ? (
            <p className="small muted" style={{ padding: "8px 12px" }}>
              Nothing yet. Mentions and replies show up here.
            </p>
          ) : (
            q.data?.items.map((n) => (
              <button
                key={n.id}
                type="button"
                className={`notif ${n.read ? "" : "unread"}`}
                onClick={() => {
                  if (!n.read) read.mutate([n.id]);
                  setOpen(false);
                  if (n.link) router.push(n.link);
                }}
              >
                <b>{n.title}</b>
                {n.body ? <span className="small">“{n.body}”</span> : null}
                <span className="tiny muted">
                  {n.projectName} · {timeAgo(n.createdAt)}
                </span>
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
