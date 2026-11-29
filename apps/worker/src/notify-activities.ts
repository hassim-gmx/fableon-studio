import { APP_NAME } from "@storyforge/shared";
import { type Database, tables, withTenant } from "@storyforge/db";
import type { NotifyActivities } from "@storyforge/workflows";
import { ApplicationFailure } from "@temporalio/activity";
import { and, eq, inArray, isNull } from "drizzle-orm";

export interface NotifyDeps {
  db: Database;
  resendApiKey?: string | undefined;
  emailFrom?: string | undefined;
  slackWebhookUrl?: string | undefined;
  /** Injected for tests. */
  fetch?: typeof fetch;
  log?: (msg: string, data?: Record<string, unknown>) => void;
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

/** Plain, accessible email: who, where, what they said, one button that opens the exact spot. */
export function notificationEmail(p: {
  title: string;
  body: string;
  projectName: string;
  url: string;
}): { subject: string; html: string; text: string } {
  const subject = p.title;
  const text = `${p.title}\n\n${p.projectName}\n\n"${p.body}"\n\nOpen in ${APP_NAME}: ${p.url}\n`;
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f6efe6;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#2a2724">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px">
<tr><td>
<p style="margin:0 0 4px;font-size:13px;color:#6b645c">${esc(p.projectName)}</p>
<h1 style="margin:0 0 16px;font-size:18px;line-height:1.35">${esc(p.title)}</h1>
<blockquote style="margin:0 0 20px;padding:12px 14px;background:#f6efe6;border-radius:8px;font-size:15px;line-height:1.5">${esc(p.body)}</blockquote>
<a href="${esc(p.url)}" style="display:inline-block;background:#2f4a8a;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:600">Open in ${esc(APP_NAME)}</a>
<p style="margin:20px 0 0;font-size:12px;color:#6b645c">You get this because someone mentioned you or replied in a thread you are part of.</p>
</td></tr></table></body></html>`;
  return { subject, html, text };
}

export function createNotifyActivities(deps: NotifyDeps): NotifyActivities {
  const http = deps.fetch ?? fetch;

  async function sendEmail(id: string, to: string, p: Record<string, unknown>) {
    if (!deps.resendApiKey || !deps.emailFrom) {
      deps.log?.("Email skipped: RESEND_API_KEY or EMAIL_FROM is not set", { notificationId: id });
      return;
    }
    const s = (k: string) => (typeof p[k] === "string" ? p[k] : "");
    const mail = notificationEmail({
      title: s("title"),
      body: s("body"),
      projectName: s("projectName"),
      url: s("url"),
    });
    const res = await http("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${deps.resendApiKey}`,
        "Content-Type": "application/json",
        // Resend drops a repeat with the same key, so an activity retry never sends twice.
        "Idempotency-Key": `notification-${id}`,
      },
      body: JSON.stringify({ from: deps.emailFrom, to: [to], ...mail }),
    });
    if (res.ok) return;
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    // 4xx other than rate limits will not get better with a retry.
    if (res.status >= 400 && res.status < 500 && res.status !== 429)
      throw ApplicationFailure.nonRetryable(
        `Email refused (${res.status}): ${detail}`,
        "EmailRefused",
      );
    throw new Error(`Email provider error (${res.status}): ${detail}`);
  }

  async function sendSlack(p: Record<string, unknown>) {
    if (!deps.slackWebhookUrl) return;
    const s = (k: string) => (typeof p[k] === "string" ? p[k] : "");
    const res = await http(deps.slackWebhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: `${s("title")}: "${s("body")}" <${s("url")}|Open in ${APP_NAME}>`,
      }),
    });
    if (!res.ok) throw new Error(`Slack webhook error (${res.status})`);
  }

  return {
    async deliverNotifications(input) {
      const rows = await withTenant(deps.db, input.tenantId, (tx) =>
        tx
          .select({ n: tables.notification, email: tables.member.email })
          .from(tables.notification)
          .innerJoin(tables.member, eq(tables.member.id, tables.notification.memberId))
          .where(
            and(inArray(tables.notification.id, input.ids), isNull(tables.notification.sentAt)),
          ),
      );
      let sent = 0;
      for (const { n, email } of rows) {
        const p = n.payload as Record<string, unknown>;
        if (n.channels.includes("email")) await sendEmail(n.id, email, p);
        if (n.channels.includes("slack")) await sendSlack(p);
        await withTenant(deps.db, input.tenantId, (tx) =>
          tx
            .update(tables.notification)
            .set({ sentAt: new Date() })
            .where(eq(tables.notification.id, n.id)),
        );
        sent++;
      }
      return { sent };
    },
  };
}
