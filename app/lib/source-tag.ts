/*
 * Which post or ad brought a visitor, for the launch posts' links (for example
 * a-ok.ai/products/a-ok-long-context-tee?src=x01). The tag is read from the address the
 * visitor lands on, kept in this tab's session storage for the visit, sent with checkout,
 * and written on the Stripe Checkout Session as `source_tag` (app/lib/checkout-labels.ts),
 * so a paid order shows which post brought it. A post's or ad's tag is also kept on the device
 * for SOURCE_TAG_KEEP_DAYS, so a visitor who closes the tab and comes back later to buy (the
 * cart itself is kept in local storage) still credits it.
 *
 * A visit from Google's free listings, which carry no tag of ours, gets GOOGLE_FREE_SOURCE_TAG
 * from the mark Google adds to the link (hasGoogleListingMark).
 *
 * Only the tag is kept, with the time it was kept: a short code of letters, digits, dashes and
 * underscores. Nothing about the visitor, no cookie, and nothing is sent anywhere but the shop's
 * own checkout.
 */

/** The longest tag kept. Longer ones are ignored, not cut, so two tags never merge into one. */
export const SOURCE_TAG_MAX_LENGTH = 40;

const SOURCE_TAG_PATTERN = new RegExp(`^[a-z0-9][a-z0-9_-]{0,${SOURCE_TAG_MAX_LENGTH - 1}}$`);

/** The session storage key the tag is kept under. */
export const SOURCE_TAG_STORAGE_KEY = "aok_source_tag";

/** The local storage key a post's or ad's tag is kept under between visits, as { tag, at }. */
export const SOURCE_TAG_LASTING_KEY = "aok_source_tag_lasting";

/** How many days a post's or ad's tag still counts on a later visit with no tag of its own. */
export const SOURCE_TAG_KEEP_DAYS = 30;

const KEEP_MS = SOURCE_TAG_KEEP_DAYS * 24 * 60 * 60 * 1000;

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

/** The tag a visit from Google's free listings gets, written on the Stripe session like any other. */
export const GOOGLE_FREE_SOURCE_TAG = "google-free";

/**
 * Whether the address carries Google's free-listing mark: `srsltid`, which Merchant Center's
 * auto-tagging adds to a click on a product in Google's free listings
 * (https://support.google.com/merchants/answer/15191080). Its value is Google's id for the click and
 * is never kept: only that the visit came from Google. An address that also has a paid ad's `gclid`
 * isn't counted, so a paid click never shows as a free one.
 */
export function hasGoogleListingMark(search: string): boolean {
  const params = new URLSearchParams(search);
  return (params.get("srsltid") ?? "").trim() !== "" && !params.has("gclid");
}

/** The same tag, from the search params Next hands a server page (`src`, else `utm_content`). */
export function sourceTagFromParams(params: Record<string, string | string[] | undefined>): string | null {
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  return parseSourceTag(first(params.src)) ?? parseSourceTag(first(params.utm_content));
}

/**
 * `href` carrying the tag of the address the visitor asked for, if it had one, for a server
 * redirect (such as an off-sale product's page moving to its category), so the post's or ad's
 * credit isn't dropped on the way.
 */
export function keepSourceTag(href: string, params: Record<string, string | string[] | undefined>): string {
  const tag = sourceTagFromParams(params);
  return tag ? withSourceTag(href, tag) : href;
}

// removeItem is optional, so a stand-in storage needs only the two it always uses.
type TagStorage = Pick<Storage, "getItem" | "setItem"> & Partial<Pick<Storage, "removeItem">>;

/** This tab's session storage, or null on the server or where the browser blocks it. */
function sessionStore(): TagStorage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** This device's local storage, kept between visits, or null on the server or where the browser blocks it. */
export function deviceStore(): TagStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Keeps a post's or ad's tag on the device, with the time, for a later visit. */
function keepLasting(tag: string, lasting: TagStorage | null, now: number): void {
  if (!lasting) return;
  try {
    lasting.setItem(SOURCE_TAG_LASTING_KEY, JSON.stringify({ tag, at: now }));
  } catch {
    // Storage full or blocked: the tag still counts for this visit.
  }
}

/**
 * The tag kept on the device by an earlier visit, if it is still within SOURCE_TAG_KEEP_DAYS. One
 * past that, or one that can't be read, is removed.
 */
function lastingTag(lasting: TagStorage | null, now: number): string | null {
  if (!lasting) return null;
  let tag: string | null = null;
  try {
    const raw = lasting.getItem(SOURCE_TAG_LASTING_KEY);
    if (raw === null) return null;
    const kept: unknown = JSON.parse(raw);
    if (typeof kept === "object" && kept !== null && "tag" in kept && "at" in kept) {
      const at = kept.at;
      const fresh = typeof at === "number" && Number.isFinite(at) && at <= now && now - at <= KEEP_MS;
      tag = fresh ? parseSourceTag(kept.tag) : null;
    }
  } catch {
    tag = null;
  }
  if (tag === null) forgetLastingSourceTag(lasting);
  return tag;
}

/**
 * Removes the post's or ad's tag kept on the device, once a paid order has carried it (the
 * thank-you pages), so a later order on the same device, perhaps by someone else, isn't credited
 * to it. This visit's own tag stays, as before.
 */
export function forgetLastingSourceTag(lasting: TagStorage | null = deviceStore()): void {
  try {
    lasting?.removeItem?.(SOURCE_TAG_LASTING_KEY);
  } catch {
    // Storage blocked: the time limit still applies.
  }
}

/**
 * The shop's own pages' tags, kept for the visit when a link on the page is clicked (the links
 * themselves carry no tag, so search engines see one address per product), such as the gift guide's product links
 * (GIFT_GUIDE_SOURCE_TAG in app/lib/gift-guide.ts) and the "Send your agent" page's and its agent
 * guide's (AGENTS_SOURCE_TAG in app/lib/agents-page.ts), the team orders page's
 * (TEAM_ORDERS_SOURCE_TAG in app/lib/team-orders.ts), the LLM shirts page's
 * (LLM_SHIRTS_SOURCE_TAG in app/lib/llm-shirts.ts), the AI agent shirts page's
 * (AGENT_SHIRTS_SOURCE_TAG in app/lib/agent-shirts.ts), the gifts for data scientists page's
 * (DATA_SCIENTISTS_SOURCE_TAG in app/lib/data-scientist-gifts.ts), the machine learning, AI researcher
 * and software engineer shirts pages' (each page's id in app/lib/topic-pages.ts), the press page's
 * (PRESS_SOURCE_TAG in app/lib/press.ts), and the free wallpapers page's (WALLPAPERS_SOURCE_TAG in
 * app/lib/wallpapers.ts). They credit the shop's own page only when
 * no post or ad brought the visitor: they never replace a tag the visit already has, on a click,
 * a reload, or a new tab that starts with this tab's storage.
 */
export const IN_SHOP_SOURCE_TAGS: ReadonlySet<string> = new Set([
  "gift-guide",
  "agents",
  "team",
  "llm-shirts",
  "agent-shirts",
  "data-scientists",
  "machine-learning-shirts",
  "ai-researcher-shirts",
  "software-engineer-shirts",
  "press",
  "wallpaper",
]);

/** Whether `tag` is one of the shop's own link tags rather than a post's or ad's. */
export function isInShopSourceTag(tag: string): boolean {
  return IN_SHOP_SOURCE_TAGS.has(tag);
}

/**
 * Keeps the tag of the address the visitor landed on, for the rest of the visit, and a post's or
 * ad's tag on the device for SOURCE_TAG_KEEP_DAYS. A later post's or ad's link with its own tag
 * replaces it; a page without one leaves it as it is. A tag from the shop's own links
 * (IN_SHOP_SOURCE_TAGS) is kept only for this visit, and only when it has none yet, so reloading a
 * page reached from the gift guide doesn't take a post's credit away. An address with no tag but
 * Google's free-listing mark keeps GOOGLE_FREE_SOURCE_TAG the same way as a post's tag, except that
 * a post's or ad's tag the visit or device already has (such as the team's own `team-check`) wins:
 * Google adds its mark by itself, so it never takes the credit of a link someone chose.
 */
export function rememberSourceTag(
  search: string,
  storage: TagStorage | null = sessionStore(),
  lasting: TagStorage | null = deviceStore(),
  now: number = Date.now()
): void {
  const tag = sourceTagFromSearch(search);
  if (!tag) {
    if (hasGoogleListingMark(search)) rememberGoogleListingVisit(storage, lasting, now);
    return;
  }
  if (isInShopSourceTag(tag)) {
    rememberSourceTagIfNone(tag, storage);
    return;
  }
  keepPostTag(tag, storage, lasting, now);
}

/** Keeps GOOGLE_FREE_SOURCE_TAG unless a post's or ad's tag is already kept; a shop page's own tag gives way to it. */
function rememberGoogleListingVisit(storage: TagStorage | null, lasting: TagStorage | null, now: number): void {
  const kept = getSourceTag(storage, lasting, now);
  if (kept && kept !== GOOGLE_FREE_SOURCE_TAG && !isInShopSourceTag(kept)) return;
  keepPostTag(GOOGLE_FREE_SOURCE_TAG, storage, lasting, now);
}

/** Keeps a post's or ad's tag for this visit and on the device. */
function keepPostTag(tag: string, storage: TagStorage | null, lasting: TagStorage | null, now: number): void {
  keepLasting(tag, lasting, now);
  if (!storage) return;
  try {
    storage.setItem(SOURCE_TAG_STORAGE_KEY, tag);
  } catch {
    // Storage full or blocked: checkout goes with the device's tag, or none.
  }
}

/**
 * The post's or ad's tag kept on this device within SOURCE_TAG_KEEP_DAYS, which is always the
 * latest one the device came from, in any tab; else the tag kept for this visit, checked again
 * (such as a shop page's own tag); else null. So a later post's link wins over an earlier one still
 * open in another tab, and a shop page's own tag never wins over a post's.
 */
export function getSourceTag(
  storage: TagStorage | null = sessionStore(),
  lasting: TagStorage | null = deviceStore(),
  now: number = Date.now()
): string | null {
  return lastingTag(lasting, now) ?? visitTag(storage);
}

/** The tag kept for this visit alone, checked again, or null. */
function visitTag(storage: TagStorage | null): string | null {
  if (!storage) return null;
  try {
    return parseSourceTag(storage.getItem(SOURCE_TAG_STORAGE_KEY));
  } catch {
    return null;
  }
}

/**
 * Keeps `tag` for the visit only when the visit has none yet. For a click on a link inside the
 * shop, such as the gift guide's product links (app/lib/gift-guide.ts), which carry no tag in their
 * address, so a post or ad that brought the visitor keeps its credit.
 */
export function rememberSourceTagIfNone(tag: string, storage: TagStorage | null = sessionStore()): void {
  const kept = parseSourceTag(tag);
  // Only this visit's own tag is checked: a post's tag on the device wins over it anyway
  // (getSourceTag), and if that one runs out during the visit, the shop page's tag still counts.
  if (!kept || !storage || visitTag(storage)) return;
  try {
    storage.setItem(SOURCE_TAG_STORAGE_KEY, kept);
  } catch {
    // Storage full or blocked: checkout simply goes without a tag.
  }
}

/** `href` with `?src=<tag>` added (or `&src=`), keeping any query and fragment it has. An invalid tag adds nothing. */
export function withSourceTag(href: string, tag: string): string {
  const kept = parseSourceTag(tag);
  if (!kept) return href;
  const [beforeHash, ...hash] = href.split("#");
  const joined = `${beforeHash}${beforeHash.includes("?") ? "&" : "?"}src=${kept}`;
  return hash.length > 0 ? `${joined}#${hash.join("#")}` : joined;
}
