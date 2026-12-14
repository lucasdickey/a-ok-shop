/**
 * Run tickets for Run, Human, Run!: the server hands one out when a round starts, and the code
 * route (app/api/discount) gives a code only for a ticket it signed, that is old enough for an
 * honest win, and that hasn't printed a code yet. A game in the browser can't be made cheat-proof;
 * this only means a plain request to the code route (a script, a coupon site's bot) gets nothing.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";

/**
 * The fastest win the engine allows, with room to spare. A shortest-path bot the apes can't
 * catch needed at least 6.25 s for 10 credits over thousands of boards (tests/game-ticket.test.ts
 * re-runs it); no player beats that bot, so a claim sooner than 4 s didn't come from a real round.
 * The local dev game wins at 3 credits: 6 steps of 125 ms are the least that takes.
 */
export const FASTEST_WIN_MS = 4_000;
export const FASTEST_LOCAL_WIN_MS = 750;

/** A round can sit unplayed for a while, but a ticket from yesterday is no proof of anything. */
export const TICKET_MAX_AGE_MS = 2 * 60 * 60 * 1000;

/**
 * Without Stripe the route only makes mock codes, so the fallback needn't be secret: it lets local
 * dev and previews (where each function may run on its own server) still check the whole flow.
 */
const MOCK_ONLY_SECRET = "no Stripe key: mock codes only";

export function ticketSecret(): string {
  return process.env.STRIPE_SECRET_KEY || MOCK_ONLY_SECRET;
}

function ticketKey(secret: string): Buffer {
  return createHash("sha256").update(`a-ok game run ticket\n${secret}`).digest();
}

function sign(body: string, secret: string): string {
  return createHmac("sha256", ticketKey(secret)).update(body).digest("base64url");
}

/** A new ticket: when it was issued, a random id, and the signature over both. */
export function issueTicket(secret: string, now: number = Date.now()): string {
  const body = `${now.toString(36)}.${randomBytes(12).toString("base64url")}`;
  return `${body}.${sign(body, secret)}`;
}

export type TicketCheck =
  | { ok: true; id: string }
  | { ok: false; reason: "missing" | "forged" | "too-soon" | "expired" };

/** Whether `ticket` is ours and was issued at least `minAgeMs` and at most TICKET_MAX_AGE_MS ago. */
export function checkTicket(ticket: unknown, secret: string, minAgeMs: number, now: number = Date.now()): TicketCheck {
  if (typeof ticket !== "string" || ticket.length > 200) return { ok: false, reason: "missing" };
  const parts = ticket.split(".");
  if (parts.length !== 3) return { ok: false, reason: "forged" };
  const [issued, id, signature] = parts;
  const expected = Buffer.from(sign(`${issued}.${id}`, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: "forged" };

  const age = now - parseInt(issued, 36);
  if (!Number.isFinite(age) || age > TICKET_MAX_AGE_MS) return { ok: false, reason: "expired" };
  if (age < minAgeMs) return { ok: false, reason: "too-soon" };
  return { ok: true, id };
}
