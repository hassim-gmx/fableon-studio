/**
 * Web origins allowed to call the API: the web app's URL plus any extra origins (comma-separated),
 * for example an old URL kept working after a move. Anything that is not a bare origin is ignored.
 */
export function corsOrigins(webAppUrl: string, extra: string | undefined): string[] {
  const list = [webAppUrl, ...(extra ?? "").split(",")]
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter((o) => /^https?:\/\/[^/\s]+$/.test(o));
  return [...new Set(list)];
}
