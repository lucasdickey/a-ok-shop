import { createHash, createHmac, timingSafeEqual } from "crypto";
import { findCatalogVariant } from "@/app/lib/catalog";
import { isOrderRef } from "@/app/lib/gift-card-link";
import { DOWNLOAD_HELP_EMAIL } from "@/app/lib/shipping";
import { TOTAL_LABEL, receiptLineText, receiptMoney, type OrderReceipt } from "@/app/lib/order-receipt";
import { absoluteUrl } from "@/app/lib/site";
import { printFilePage, type ArchiveKeyCheck } from "@/app/lib/archive-file";

/*
 * Downloads a person buys in the shop's cart: a product tagged "digital" whose catalog `download` is a
 * file in the private print-files archive (lucasdickey/a-ok-print-files), under downloads/, such as
 * downloads/desk-kit/a-ok-desk-kit-v1.zip. (The machine-payable sticker's file is a public site path
 * instead, handed to AI agents as an open link: orderDownloads in app/lib/catalog.ts.)
 *
 * How the buyer gets the file:
 *   1. After paying, Stripe sends them to the thank-you page (app/checkout/success/page.tsx). Its order
 *      lookup (app/lib/order-summary.ts) checks the order is paid and not refunded, then gives a link for
 *      each download in it, signed for that order and file and good for DOWNLOAD_LINK_MINUTES.
 *   2. The link (app/api/download/route.ts) checks the signature and time, then sends the browser on to
 *      GitHub's own short-lived download address for that one file (app/lib/archive-file.ts), as the
 *      print-file links do for Printful. An expired link goes back to the order page, which makes a new one.
 *   3. The Stripe webhook emails the buyer once, with a link to their order page (downloadEmail), so they
 *      can come back for a fresh link at any time.
 *
 * Links are signed with PRINT_FILES_GITHUB_TOKEN, the archive's reading key, under their own label, so a
 * print-file signature can never pass for a download link. No new service, package or secret. Without the
 * key no link can be made: the page says so, and the owner's order email tells them to send the file by hand.
 */

/** How long a download link works. The order page makes a new one each time it opens. */
export const DOWNLOAD_LINK_MINUTES = 60;

/** The route a download link points at. */
export const DOWNLOAD_ROUTE = "/api/download";


type Env = Record<string, string | undefined>;

/** The key download links are signed with, or null when downloads can't be handed over. */
export function downloadLinkSecret(env: Env = process.env): string | null {
  return env.PRINT_FILES_GITHUB_TOKEN?.trim() || null;
}

/** A file in the archive's downloads folder: downloads/<folder>/<name>.zip, plain names only. */
export function isArchiveDownloadPath(path: string): boolean {
  const parts = path.split("/");
  return (
    parts.length === 3 &&
    parts[0] === "downloads" &&
    parts.slice(1).every((part) => /^[A-Za-z0-9._-]+$/.test(part) && part !== "." && part !== "..") &&
    /\.zip$/i.test(parts[2])
  );
}

function linkKey(secret: string): Buffer {
  return createHash("sha256").update(`a-ok download link\n${secret}`).digest();
}

function signature(order: string, path: string, expires: number, secret: string): string {
  return createHmac("sha256", linkKey(secret)).update(`${order}\n${path}\n${expires}`).digest("base64url");
}

/** A Checkout order reference: only cart orders have a thank-you page to hand a download over on. */
function isCartOrder(order: unknown): order is string {
  return isOrderRef(order) && order.startsWith("cs_");
}

/**
 * A link that downloads one file of one order until DOWNLOAD_LINK_MINUTES from `now`, as a path on this
 * site. Make it only for an order already checked as paid and holding that file (order-summary.ts).
 */
export function downloadLink(order: string, path: string, secret: string, now: Date = new Date()): string {
  const expires = Math.floor(now.getTime() / 1000) + DOWNLOAD_LINK_MINUTES * 60;
  const query = new URLSearchParams({ order, file: path, expires: String(expires), sig: signature(order, path, expires, secret) });
  return `${DOWNLOAD_ROUTE}?${query.toString()}`;
}

/** What a download link's query says: good, out of time (its order is then known), or not one of ours. */
export type DownloadLinkCheck =
  | { status: "ok"; order: string; path: string }
  | { status: "expired"; order: string }
  | { status: "invalid" };

/** Checks a download link's query. The signature is checked before the time, so only a real link learns it ran out. */
export function checkDownloadLink(query: URLSearchParams, secret: string, now: Date = new Date()): DownloadLinkCheck {
  const order = query.get("order") ?? "";
  const path = query.get("file") ?? "";
  const expiresText = query.get("expires") ?? "";
  const given = Buffer.from(query.get("sig") ?? "");
  if (!isCartOrder(order) || !isArchiveDownloadPath(path) || !/^\d{1,12}$/.test(expiresText)) return { status: "invalid" };
  const expires = Number(expiresText);
  const expected = Buffer.from(signature(order, path, expires, secret));
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { status: "invalid" };
  if (now.getTime() / 1000 >= expires) return { status: "expired", order };
  return { status: "ok", order, path };
}

/** A download a cart order holds: its product, and the file's path in the archive. */
export type CartDownload = { handle: string; title: string; path: string };

/**
 * The downloads in a cart order, once per product, in the order's order: each line whose catalog product
 * is tagged "digital" and keeps its file in the archive. Archived products count, so an old order still
 * gets its file. Empty when the order holds none.
 */
export function cartDownloads(variantIds: readonly string[]): CartDownload[] {
  const found: CartDownload[] = [];
  for (const variantId of variantIds) {
    const product = findCatalogVariant(variantId)?.product;
    const path = product?.download;
    if (!product || !path || !isArchiveDownloadPath(path)) continue;
    if (!product.tags.some((tag) => tag.toLowerCase() === "digital")) continue;
    if (!found.some((download) => download.handle === product.handle)) {
      found.push({ handle: product.handle, title: product.title, path });
    }
  }
  return found;
}

/** True when every line of a cart order is one of its downloads: nothing in it is printed or shipped. */
export function cartDownloadsOnly(variantIds: readonly string[]): boolean {
  return variantIds.length > 0 && variantIds.every((variantId) => cartDownloads([variantId]).length > 0);
}

/** The buyer's thank-you page for a cart order, where their download links are made. */
export function orderPagePath(order: string): string {
  return `/checkout/success?session_id=${encodeURIComponent(order)}`;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The buyer's one email for a cart order with a download: where to get it. It links to their order page,
 * not to a download link, which would run out before many people open their mail. `downloadsOnly` leaves
 * out the line about the printed part of the order, and names what was paid (`receipt`): such an order gets
 * no other email from the shop (app/lib/order-email.ts).
 */
export function downloadEmail(input: {
  order: string;
  titles: readonly string[];
  downloadsOnly: boolean;
  receipt?: OrderReceipt | null;
}): {
  subject: string;
  text: string;
  html: string;
} {
  const page = absoluteUrl(orderPagePath(input.order));
  const what = input.titles.join(", ");
  const paid =
    input.downloadsOnly && input.receipt
      ? [...input.receipt.lines.map(receiptLineText), `${TOTAL_LABEL}: ${receiptMoney(input.receipt.total)}`]
      : [];
  const lines = [
    "Thanks for your A-OK order.",
    `Your download: ${what}.`,
    ...(paid.length ? [paid.join("\n")] : []),
    `Get it from your order page: ${page}`,
    "The page makes a fresh download link each time you open it, so keep this email.",
    ...(input.downloadsOnly ? [] : ["The rest of your order is printed for you, and has its own email."]),
    `If the file won't download or open, email ${DOWNLOAD_HELP_EMAIL} with your order ID: ${input.order.slice(-12)}.`,
  ];
  const html = `
    <div style="font-family: Arial, sans-serif; color: #111; line-height: 1.5;">
      <h1 style="font-size: 22px;">Thanks for your A-OK order.</h1>
      <p>Your download: ${escapeHtml(what)}.</p>
      ${paid.length ? `<p>${paid.map(escapeHtml).join("<br/>")}</p>` : ""}
      <p><a href="${escapeHtml(page)}" style="display: inline-block; padding: 10px 16px; background: #111; color: #fff; text-decoration: none;">Get it from your order page</a></p>
      <p>The page makes a fresh download link each time you open it, so keep this email.</p>
      ${input.downloadsOnly ? "" : "<p>The rest of your order is printed for you, and has its own email.</p>"}
      <p>If the file won't download or open, email ${DOWNLOAD_HELP_EMAIL} with your order ID: ${escapeHtml(input.order.slice(-12))}.</p>
    </div>
  `;
  return { subject: "Your A-OK download", text: lines.join("\n\n"), html };
}

/**
 * What the owner's order email says about the downloads in an order: that the buyer gets them from their
 * order page, or, when no link can be made or GitHub refused the key as the order came in (`archiveKey`,
 * the webhook's look at it), that the owner has to send the file. Empty for no download.
 */
export function downloadOwnerLines(
  variantIds: readonly string[],
  env: Env = process.env,
  archiveKey?: ArchiveKeyCheck
): string[] {
  const downloads = cartDownloads(variantIds);
  if (downloads.length === 0) return [];
  const named = downloads.map((download) => download.title).join(", ");
  const files = `the file from the print-files archive (${downloads.map((download) => download.path).join(", ")})`;
  // Each file's GitHub page, which opens with the owner's own sign-in whatever happens to the shop's key.
  // Never a signed download link (downloadLink): anyone holding one could fetch the file.
  const pages = downloads.map((download) => `${download.path} on GitHub: ${printFilePage(download.path, env)}`);
  if (!downloadLinkSecret(env)) {
    return [
      `Download: ${named}. The shop can't make download links, because PRINT_FILES_GITHUB_TOKEN isn't set, so the buyer can't get it.`,
      `Email the buyer ${files}.`,
      ...pages,
    ];
  }
  if (archiveKey?.kind === "refused") {
    // The order page still makes a link, but the download route (app/api/download/route.ts) asks GitHub
    // with the same key, so the link ends on "The download isn't available right now".
    return [
      `Download: ${named}. The buyer can't get it yet: their order page gives them a download link, but it fails while GitHub refuses the print-files key. Once the key works again, the same page works.`,
      `To get it to them sooner, email the buyer ${files}.`,
      ...pages,
    ];
  }
  return [`Download: ${named}. The buyer gets it from their order page, and the shop emails them a link to that page.`];
}
