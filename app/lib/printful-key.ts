import { createHash } from "crypto";
import { escapeHtml, type OwnerEmail } from "@/app/lib/paid-orders";
import { printfulFetch, type PrintfulSettings } from "@/app/lib/printful";

/*
 * Whether Printful still takes the shop's key (PRINTFUL_API_TOKEN), and the email that tells the owner when it
 * doesn't. The daily run asks (app/lib/waiting-orders.ts), so the owner hears within a day, order or no order.
 *
 * Printful's private tokens can have an end date, but its API documents no way to read it
 * (https://developers.printful.com/docs, read 1 January 2027), so nothing here can warn before that day.
 */

/** "refused" is Printful saying no to the key itself. "unknown" says nothing about the key. */
export type PrintfulKeyCheck = { kind: "works" } | { kind: "refused" } | { kind: "unknown"; why: string };

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Asks Printful for the key's list of stores (GET /stores), which changes nothing and holds nothing of any
 * buyer. Only a 401 counts as a refusal: a 403 can be a working key without the right to this list, and any
 * other answer, or none, can be Printful being busy or down. Never throws, and keeps only Printful's status.
 */
export async function checkPrintfulKey(
  settings: Pick<PrintfulSettings, "token" | "storeId">,
  timeoutMs: number,
  fetchImpl: FetchLike = fetch
): Promise<PrintfulKeyCheck> {
  try {
    const response = await printfulFetch(settings, fetchImpl, "/stores", { method: "GET", timeoutMs });
    void response.body?.cancel().catch(() => {});
    if (response.ok) return { kind: "works" };
    return response.status === 401 ? { kind: "refused" } : { kind: "unknown", why: `Printful answered ${response.status}` };
  } catch {
    // The error's own words could hold the key, so they go no further.
    return { kind: "unknown", why: "Printful gave no answer" };
  }
}

/** One plain line for the log of the daily run. Never the key. */
export function printfulKeyLine(check: PrintfulKeyCheck): string {
  const words = check.kind === "works" ? "works" : check.kind === "refused" ? "REFUSED by Printful (401)" : `couldn't tell, ${check.why}`;
  return `Printful key (PRINTFUL_API_TOKEN): ${words}.`;
}

/** A name for this key that doesn't give it away, so that a new key that is refused too is told of at once. */
export function printfulKeyName(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 16);
}

/** What the owner is told when Printful refuses the key, at most once a week for the same key. */
export function refusedKeyEmail(): OwnerEmail {
  const intro = [
    "Printful refused the shop's key today. Most likely the key has reached its end date, was deleted, or was pasted into Vercel with a part missing.",
    "Buyers can still pay. But until the shop has a new key, it can't send their orders to Printful: it emails you each one to place by hand. Buyers also get no email with their tracking link.",
    "To fix it:",
  ];
  const steps = [
    "Sign in at https://developers.printful.com and open Your tokens. If the shop's token is still there, its end date (if it has one) is after today, and you haven't just changed it in Vercel, leave everything as it is: Printful may have had a passing fault.",
    "Otherwise make a new token with the same access and rights as the old one, and the latest end date offered. Copy it at once, as Printful shows it only one time.",
    "In Vercel, open the shop's project, then Environment Variables. Edit PRINTFUL_API_TOKEN, paste the new token as its value, and save.",
    "Still in Vercel, open Deployments and press Redeploy in the menu of the newest production one, then Redeploy again in the window that opens. The shop uses the new key once that is done.",
  ];
  const end = "The shop looks again every day. While Printful refuses this same key, it writes about it once a week at most.";
  const paragraph = (line: string) => `<p>${escapeHtml(line)}</p>`;
  return {
    subject: "Printful refused the shop's key: orders can't go through by themselves",
    text: [...intro, steps.map((step, i) => `${i + 1}. ${step}`).join("\n"), end].join("\n\n"),
    html: `<div style="font-family: Arial, sans-serif; color: #111; line-height: 1.5;">${intro.map(paragraph).join("")}<ol>${steps
      .map((step) => `<li>${escapeHtml(step)}</li>`)
      .join("")}</ol>${paragraph(end)}</div>`,
  };
}
