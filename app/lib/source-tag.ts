/*
 * Which post or ad brought a visitor, for the launch posts' links (for example
 * a-ok.ai/products/a-ok-long-context-tee?src=x01). The tag is read from the address the
 * visitor lands on, kept in this tab's session storage for the visit, sent with checkout,
 * and written on the Stripe Checkout Session as `source_tag` (app/lib/checkout-labels.ts),
 * so a paid order shows which post brought it.
 *
 * Only the tag is kept: a short code of letters, digits, dashes and underscores. Nothing
 * about the visitor, no cookie, and nothing is sent anywhere but the shop's own checkout.
 */

/** The longest tag kept. Longer ones are ignored, not cut, so two tags never merge into one. */
export const SOURCE_TAG_MAX_LENGTH = 40;

const SOURCE_TAG_PATTERN = new RegExp(`^[a-z0-9][a-z0-9_-]{0,${SOURCE_TAG_MAX_LENGTH - 1}}$`);

/** The session storage key the tag is kept under. */
export const SOURCE_TAG_STORAGE_KEY = "aok_source_tag";

/**
 * A tag as the shop keeps it: trimmed and lower-cased, or null when it is missing, too long,
 * or holds anything but letters, digits, dashes and underscores.
 */
export function parseSourceTag(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const tag = value.trim().toLowerCase();
  return SOURCE_TAG_PATTERN.test(tag) ? tag : null;
}

/**
 * The tag in a page address's query string: `src`, or else `utm_content`, which links written
 * before `src` carry (`?utm_source=x&...&utm_content=x01`).
 */
export function sourceTagFromSearch(search: string): string | null {
  const params = new URLSearchParams(search);
  return parseSourceTag(params.get("src")) ?? parseSourceTag(params.get("utm_content"));
}

type TagStorage = Pick<Storage, "getItem" | "setItem">;

/** This tab's session storage, or null on the server or where the browser blocks it. */
function sessionStore(): TagStorage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Keeps the tag of the address the visitor landed on, for the rest of the visit. A later link
 * with its own tag replaces it; a page without one leaves it as it is.
 */
export function rememberSourceTag(search: string, storage: TagStorage | null = sessionStore()): void {
  const tag = sourceTagFromSearch(search);
  if (!tag || !storage) return;
  try {
    storage.setItem(SOURCE_TAG_STORAGE_KEY, tag);
  } catch {
    // Storage full or blocked: checkout simply goes without a tag.
  }
}

/** The tag kept for this visit, checked again, or null. */
export function getSourceTag(storage: TagStorage | null = sessionStore()): string | null {
  if (!storage) return null;
  try {
    return parseSourceTag(storage.getItem(SOURCE_TAG_STORAGE_KEY));
  } catch {
    return null;
  }
}
