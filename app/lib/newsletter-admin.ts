import { timingSafeEqual } from "crypto";

/**
 * The owner-only subscriber export's key check (server only). The key must come in the X-Admin-Token
 * header, never in the address: request logs record the address, query string and all.
 * False when NEWSLETTER_ADMIN_TOKEN isn't set, so the export doesn't exist without it.
 */
export function exportTokenMatches(request: Request): boolean {
  const expected = process.env.NEWSLETTER_ADMIN_TOKEN;
  const given = request.headers.get("x-admin-token");
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
