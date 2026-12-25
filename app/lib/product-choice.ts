import { useEffect, useRef, useState } from "react";

/*
 * The colour and size a shopper last chose on a product page, kept for the browser tab
 * (sessionStorage), so the page opens on them again when the shopper comes back: from Stripe's Back
 * arrow (app/lib/cart-open.ts), which returns to the page's plain address, or by any other link that
 * names no colour. A link that names one (?color=, as the shop's tiles send) still wins.
 *
 * The browser's own Back and Forward are not links: they return to one visit to a page, so they show what
 * the shopper last saw on that visit, never a pick from another one (useChoiceOfVisit).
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
  const kept = stillSold(raw, colors, sizesIn);
  return kept.color || kept.size ? kept : null;
}

function stillSold(
  choice: { color?: unknown; size?: unknown },
  colors: readonly string[],
  sizesIn: (color: string | null) => readonly string[]
): ProductChoice {
  const { color, size } = choice;
  const keptColor = typeof color === "string" && colors.includes(color) ? color : null;
  const keptSize = typeof size === "string" && sizesIn(keptColor).includes(size) ? size : null;
  return { color: keptColor, size: keptSize };
}

/** What a visit's page shows, by product: kept in the browser's own entry for the visit (history.state). */
type Shown = Record<string, ProductChoice>;

const SHOWN = "aokShown";

/**
 * The visit Back or Forward is bringing the tab to, until its page has opened: read at once, because Next.js
 * wipes the entry's note when it has to fetch the page again. Null after a link, a fresh visit or a reload.
 * SiteChrome loads this file on every page, so none misses the browser's word.
 */
let returningTo: { page: string; shown?: Shown } | null = null;
if (typeof window !== "undefined") {
  const returning = () => {
    returningTo = { page: window.location.pathname, shown: window.history.state?.[SHOWN] };
  };
  const load = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (load?.type === "back_forward") returning(); // Back from Stripe's page, say.
  window.addEventListener("popstate", returning);
}

/** On every page as it opens (SiteChrome): when a link has led elsewhere since, a later link there is no return. */
export function forgetPastReturn(): void {
  if (returningTo?.page !== window.location.pathname) returningTo = null;
}

let toNote: Shown | null = null;

/** Notes what `page` shows for a product. A page's cards are noted together: Safari limits how often it may be done. */
function noteShown(page: string, handle: string, choice: ProductChoice): void {
  if (toNote) {
    toNote[handle] = choice;
    return;
  }
  const noted: Shown = (toNote = { [handle]: choice });
  queueMicrotask(() => {
    toNote = null;
    if (window.location.pathname !== page) return; // Back was pressed, and this page is on its way out.
    const state = window.history.state;
    window.history.replaceState({ ...state, [SHOWN]: { ...state?.[SHOWN], ...noted } }, "", window.location.href);
  });
}

/**
 * Notes the colour and size a page shows for a product with this visit to the page, and hands them to `open`
 * when Back or Forward returns to the visit, less what is no longer sold. `open` gets null on any other
 * opening, and when the visit left no note. It isn't called for a shopper who picked or added before the page
 * worked (app/lib/early-taps.ts). After Back, Next.js redraws a page from what the server sent when it was
 * first opened, with the colour that address named, so neither the page's props nor its rewritten address can
 * bring the choice back.
 *
 * True once the page has opened: from then on, a change of colour or size is the shopper's.
 */
export function useChoiceOfVisit(
  handle: string,
  { color, size }: ProductChoice,
  colors: readonly string[],
  sizesIn: (color: string | null) => readonly string[],
  open: (seen: ProductChoice | null) => void
): boolean {
  const [opened, setOpened] = useState(false);
  const page = useRef("");
  useEffect(() => {
    page.current = window.location.pathname;
    const seen = returningTo?.page === page.current ? returningTo.shown?.[handle] : undefined;
    // Not once the shopper has picked or added on the page as it is (app/lib/early-taps.ts).
    if (!window.earlyChoice?.()) open(seen ? stillSold(seen, colors, sizesIn) : null);
    setOpened(true);
    // Once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (opened) returningTo = null; // Only now: every card on the page has read it.
  }, [opened]);
  useEffect(() => {
    if (!opened) return;
    const note = () => noteShown(page.current, handle, { color, size });
    note();
    // The page stays when the address only gains or loses a #section, which is an entry of its own.
    const moved = () => {
      const seen = returningTo?.shown?.[handle];
      if (window.location.pathname !== page.current) return;
      if (seen) open(stillSold(seen, colors, sizesIn));
      else note();
    };
    window.addEventListener("popstate", moved);
    return () => window.removeEventListener("popstate", moved);
    // The rest only feeds `open`, and is the same for a product from one drawing to the next.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, handle, color, size]);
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
