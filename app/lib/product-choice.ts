import { useEffect, useRef, useState } from "react";

/*
 * The colour and size a shopper last chose on a product page, kept for the browser tab
 * (sessionStorage), so the page opens on them again when the shopper comes back: from Stripe's Back
 * arrow (app/lib/cart-open.ts), which returns to the page's plain address, or by any other link that
 * names no colour. A link that names one (?color=, as the shop's tiles send) still wins.
 *
 * The browser's own Back and Forward are not links: they return to a page the shopper was on, so there
 * the shopper's last pick wins, whatever the address said when the page opened (usePickAfterBack).
 */

export type ProductChoice = { color: string | null; size: string | null };

type ChoiceStorage = Pick<Storage, "getItem" | "setItem">;

const KEY_PREFIX = "a-ok:choice:";

/** The tab's storage, or null where the browser refuses it (some private modes). */
export function choiceStorage(): ChoiceStorage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function saveChoice(storage: ChoiceStorage | null, handle: string, choice: ProductChoice): void {
  if (!storage) return;
  try {
    storage.setItem(KEY_PREFIX + handle, JSON.stringify({ color: choice.color, size: choice.size }));
  } catch {
    // A full or refused store only loses the convenience.
  }
}

/**
 * The saved choice, kept only where it still holds: a colour the page offers, and a size sold in it
 * (`sizesIn`). Anything else is dropped, so a colour taken off sale since never comes back.
 */
export function savedChoice(
  storage: ChoiceStorage | null,
  handle: string,
  colors: readonly string[],
  sizesIn: (color: string | null) => readonly string[]
): ProductChoice | null {
  if (!storage) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(storage.getItem(KEY_PREFIX + handle) ?? "null");
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const { color, size } = raw as Record<string, unknown>;
  const keptColor = typeof color === "string" && colors.includes(color) ? color : null;
  const keptSize = typeof size === "string" && sizesIn(keptColor).includes(size) ? size : null;
  if (!keptColor && !keptSize) return null;
  return { color: keptColor, size: keptSize };
}

/**
 * The page Back or Forward is bringing the tab to, until it has opened. Null after a link, a fresh visit or a
 * reload. Every page loads this file (app/components/layout/SiteChrome.tsx), so none misses the browser's word.
 */
let returningTo: string | null = null;
if (typeof window !== "undefined") {
  const load = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (load?.type === "back_forward") returningTo = window.location.pathname; // Back from Stripe's page, say.
  window.addEventListener("popstate", () => {
    returningTo = window.location.pathname;
  });
}

/**
 * Keeps what the shopper picks for a product on this page, and hands it to `open` when Back or Forward
 * returns here; `open` gets null on any other visit, or when nothing picked is still sold. After Back, Next.js
 * redraws a page from what the server sent when it was first opened, with the colour that address named, so
 * neither the page's props nor its rewritten address can bring the pick back.
 *
 * True once the page has opened: from then on, a change of colour or size is the shopper's.
 */
export function usePickAfterBack(
  handle: string,
  { color, size }: ProductChoice,
  colors: readonly string[],
  sizesIn: (color: string | null) => readonly string[],
  open: (pick: ProductChoice | null) => void
): boolean {
  const [opened, setOpened] = useState(false);
  const key = useRef("");
  const openedOn = useRef<ProductChoice | null>(null);
  useEffect(() => {
    const page = window.location.pathname;
    // By page too: the gift guide, each topic page and the product's own page keep their own picks.
    key.current = `picked:${page}:${handle}`;
    open(returningTo === page ? savedChoice(choiceStorage(), key.current, colors, sizesIn) : null);
    setOpened(true);
    return () => {
      // Left by a link after a Back within the page (to a #section): the next link here is no return.
      if (returningTo === page) returningTo = null;
    };
    // Once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!opened) return;
    if (openedOn.current) {
      saveChoice(choiceStorage(), key.current, { color, size });
      return;
    }
    openedOn.current = { color, size };
    returningTo = null; // Only now: every card on the page has read it.
  }, [opened, color, size]);
  return opened;
}

/**
 * The product page's query string, with its "?", once it follows the shopper's pick, or null when it
 * already does. Only a colour or size the address names is rewritten: a link that opened on ?color=Black
 * (a shop tile) or ?size=XS (a Google item) then opens on what the shopper picked when it is reloaded,
 * bookmarked or shared. A plain address stays plain, as search
 * engines need (app/lib/product-link.ts), and the choice saved above brings the pick back there. Every
 * other part of the address, like a post's ?src= tag, is kept as it was.
 */
export function searchWithChoice(search: string, choice: ProductChoice): string | null {
  const params = new URLSearchParams(search);
  let changed = false;
  for (const [name, value] of [
    ["color", choice.color],
    ["size", choice.size],
  ] as const) {
    if (!value || !params.has(name)) continue;
    if (params.getAll(name).length === 1 && params.get(name) === value) continue;
    params.set(name, value);
    changed = true;
  }
  return changed ? `?${params.toString()}` : null;
}
