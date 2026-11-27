import { Bell } from "lucide-react";

/** Notifications arrive in Phase 5; the bell is in place so the layout does not shift later. */
export function NotificationBell({ unread = 0 }: { unread?: number }) {
  return (
    <button
      type="button"
      className="iconbtn"
      aria-label={unread ? `${unread} unread notifications` : "Notifications"}
    >
      <Bell size={18} aria-hidden />
      {unread > 0 ? <span className="badge">{unread}</span> : null}
    </button>
  );
}
