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
 * Tags that the shop's own links carry, such as the gift guide's product links
 * (GIFT_GUIDE_SOURCE_TAG in app/lib/gift-guide.ts) and the "Send your agent" page's and its agent
 * guide's (AGENTS_SOURCE_TAG in app/lib/agents-page.ts), the team orders page's
 * (TEAM_ORDERS_SOURCE_TAG in app/lib/team-orders.ts), the LLM shirts page's
 * (LLM_SHIRTS_SOURCE_TAG in app/lib/llm-shirts.ts), the AI agent shirts page's
 * (AGENT_SHIRTS_SOURCE_TAG in app/lib/agent-shirts.ts), the gifts for data scientists page's
 * (DATA_SCIENTISTS_SOURCE_TAG in app/lib/data-scientist-gifts.ts), the machine learning, AI researcher
 * and software engineer shirts pages' (each page's id in app/lib/topic-pages.ts), and the press page's
 * (PRESS_SOURCE_TAG in app/lib/press.ts). They credit the shop's own page only when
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
]);

/** Whether `tag` is one of the shop's own link tags rather than a post's or ad's. */
export function isInShopSourceTag(tag: string): boolean {
  return IN_SHOP_SOURCE_TAGS.has(tag);
}

/**
 * Keeps the tag of the address the visitor landed on, for the rest of the visit. A later post's
 * or ad's link with its own tag replaces it; a page without one leaves it as it is. A tag from
 * the shop's own links (IN_SHOP_SOURCE_TAGS) is kept only when the visit has none yet, so
 * reloading a page reached from the gift guide doesn't take a post's credit away.
 */
export function rememberSourceTag(search: string, storage: TagStorage | null = sessionStore()): void {
  const tag = sourceTagFromSearch(search);
  if (!tag || !storage) return;
  if (isInShopSourceTag(tag)) {
    rememberSourceTagIfNone(tag, storage);
    return;
  }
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

/**
 * Keeps `tag` for the visit only when the visit has none yet. For a link inside the shop, such as
 * the gift guide's product links (app/lib/gift-guide.ts): moving between pages doesn't reload the
 * site, so the address's tag isn't read on its own, and a post or ad that brought the visitor
 * keeps its credit.
 */
export function rememberSourceTagIfNone(tag: string, storage: TagStorage | null = sessionStore()): void {
  const kept = parseSourceTag(tag);
  if (!kept || !storage || getSourceTag(storage)) return;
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
