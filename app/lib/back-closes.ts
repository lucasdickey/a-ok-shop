import { useEffect, useRef } from "react";

/*
 * Back closes the open cart or game and leaves the shopper on the page, as people expect on a phone. Browsers only
 * know pages, so an open panel gets a step of its own in the browser's history: the same address again, with the
 * panel's name noted in it. Back steps off it, and Forward steps on it again.
 *
 * Nothing else may ever leave from that step, or it would stay behind and cost an extra press of Back later. So a
 * panel closed any other way takes its step out, and a link pressed in or beside it, or Checkout, first steps back
 * and then goes on, from the page itself.
 *
 * And while another page is on its way, no panel touches the history: a step back then calls the browser off, so a
 * cart opened and closed while Stripe's page was loading kept the shopper from paying. A panel opened in that time
 * gets no step, and Back does what it did before there were any: it leaves the page.
 */

const PANEL = "aokPanel";

/** The panel whose step the browser is on. */
const panelHere = (): string | undefined => window.history.state?.[PANEL];

/** While our own step back is on its way: what to do once there. The browser takes a moment over it. */
let onArrival: (() => void)[] | null = null;

/** The browser is loading another page, Stripe's say. It never tells if it gave up, so this holds until a page is shown. */
let leaving = false;

/** Where a link was pressed, while Next.js fetches its page; `samePage` when only the ?query will change. */
let pressedOn: { pathname: string; search: string; samePage: boolean } | null = null;

function pageOnItsWay(): boolean {
  if (leaving) return true;
  const { pathname, search } = window.location;
  // A color or size picked meanwhile changes the ?query too, so for another page only the path counts.
  return pressedOn?.pathname === pathname && (!pressedOn.samePage || pressedOn.search === search);
}

/** Notes where the shop's router was sent. A page that is already here isn't on its way. */
function sentTo(to: { origin: string; pathname: string; search: string }): void {
  const { origin, pathname, search } = window.location;
  const samePage = to.origin === origin && to.pathname === pathname;
  pressedOn = samePage && to.search === search ? null : { pathname, search, samePage };
}

/** Leaves the app for another address, from the page itself. Every such trip goes through here. */
export function goAway(url: string): void {
  leavePanelStep(() => {
    leaving = true;
    window.location.href = url;
  });
}

/** Has the shop's router open a page when no link is pressed. */
export function goInShop(path: string, open: (path: string) => void): void {
  leavePanelStep(() => {
    open(path);
    sentTo(new URL(path, window.location.href));
  });
}

/** Takes an open panel's step out of the history, then goes on; at once when there is none, or a page is on its way. */
function leavePanelStep(goOn: () => void = () => {}): void {
  if (onArrival) {
    onArrival.push(goOn);
    return;
  }
  if (!panelHere() || pageOnItsWay()) {
    goOn();
    return;
  }
  onArrival = [goOn];
  const arrived = () => {
    window.clearTimeout(tooLong);
    window.removeEventListener("popstate", arrived);
    const next = onArrival ?? [];
    onArrival = null;
    next.forEach((run) => run());
  };
  // Never seen, but a press on Checkout must not hang on it: go on from the step itself, as a plain page.
  const tooLong = window.setTimeout(() => {
    window.history.replaceState({ ...window.history.state, [PANEL]: undefined }, "");
    arrived();
  }, 1000);
  window.addEventListener("popstate", arrived);
  window.history.back();
}

/** The link a plain press opens in this tab, or null. */
function linkPressed(event: MouseEvent): HTMLAnchorElement | null {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
  return link && (!link.target || link.target === "_self") && !link.hasAttribute("download") ? link : null;
}

/** Lets Back close a panel, and Forward open it again. `setOpen` must stay the same function. */
export function useBackCloses(panel: string, open: boolean, setOpen: (open: boolean) => void): void {
  const wanted = useRef(false);

  useEffect(() => {
    const follow = () => {
      pressedOn = null; // Back and Forward call a link's page off.
      if (!onArrival) setOpen(panelHere() === panel);
    };
    // Back from Stripe can show this page as it was left.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) leaving = false;
    };
    // The page was loaded on the panel's step: a reload, say.
    if (panelHere() === panel) setOpen(true);
    // Holds a link pressed while the panel has its step, and presses it again from the page. On the window, and
    // on the way down, so nothing else sees the press twice.
    const onClick = (event: MouseEvent) => {
      const link = panelHere() === panel ? linkPressed(event) : null;
      if (!link) return;
      event.preventDefault();
      event.stopPropagation();
      leavePanelStep(() => {
        link.click();
        setOpen(false);
      });
    };
    // On the way up, once the page has taken the press. The game's own link never gets here: it opens no page.
    const onPressed = (event: MouseEvent) => {
      const link = linkPressed(event);
      if (link?.protocol.startsWith("http")) sentTo(link);
    };
    window.addEventListener("popstate", follow);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("click", onClick, true);
    window.addEventListener("click", onPressed);
    return () => {
      window.removeEventListener("popstate", follow);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("click", onPressed);
    };
  }, [panel, setOpen]);

  useEffect(() => {
    if (open === wanted.current) return;
    wanted.current = open;
    if (!open) {
      if (panelHere() === panel) leavePanelStep();
      return;
    }
    const step = () => {
      if (!wanted.current || panelHere() === panel || pageOnItsWay()) return;
      // No address, so Next.js leaves the page alone; its own notes and the color picked (product-choice.ts) go along.
      window.history.pushState({ ...window.history.state, [PANEL]: panel }, "");
    };
    // Opened again at once, while the last step is still being taken out.
    if (onArrival) onArrival.push(step);
    else step();
  }, [open, panel]);
}
