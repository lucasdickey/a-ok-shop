"use client";

import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import CartButton from "../cart/CartButton";
import { NAV_LINKS, currentNavHref } from "@/app/lib/nav-links";

/** Hands its children the menu entry for this address, category included (Tees on /products?category=t-shirts). */
function AtAddress({ children }: { children: (current: string | null) => ReactNode }) {
  const pathname = usePathname();
  const category = useSearchParams().get("category");
  return <>{children(currentNavHref(pathname, category))}</>;
}

/**
 * The menu entry for this address, for marking it. A page built ahead of time (such as the terms) has no
 * query when it is built, so Next.js wants the query read inside Suspense; until then the entry comes from
 * the path alone, which is all such a page needs. The shop page is drawn on each visit, so its first HTML
 * already marks Tees or Hoodies, and a category switch on that page (history.pushState) updates the mark.
 */
function CurrentEntry({ children }: { children: (current: string | null) => ReactNode }) {
  const pathname = usePathname();
  return (
    <Suspense fallback={children(currentNavHref(pathname, null))}>
      <AtAddress>{children}</AtAddress>
    </Suspense>
  );
}

/**
 * Calls onChange whenever the address changes, query included: a link, Back or Forward, or a list switch
 * on the shop page, which changes only the query (/products?category=hats to ?category=t-shirts). Placed
 * inside Suspense, as CurrentEntry is, because it reads the query.
 *
 * Not when it first appears: on a page built ahead of time it appears just after the Menu button starts
 * working, so a call then would shut a menu the shopper had just tapped open.
 */
function OnAddressChange({ onChange }: { onChange: () => void }) {
  const address = `${usePathname()}?${useSearchParams().toString()}`;
  const seen = useRef(address);
  useEffect(() => {
    if (seen.current === address) return;
    seen.current = address;
    onChange();
  }, [address, onChange]);
  return null;
}

export default function Navbar() {
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  return (
    <header className="sticky top-0 z-40 border-b-2 border-dark bg-club-yellow">
      {/* Close the phone menu whenever the page changes. */}
      <Suspense fallback={null}>
        <OnAddressChange onChange={closeMenu} />
      </Suspense>
      {/* Under 360px wide, the logo and gaps shrink a little so the row still fits on one line, and once more where
          text is enlarged (snug). With very large text it can't fit: the buttons go on a second line. An upright phone
          that letter-room.ts hasn't marked may do so too, so Menu never runs off if it can't tell. No other row may: it
          would break before its words do, on a laptop with letters at 125%, or as "Close" replaces "Cart" at 120%. */}
      <div className="flex narrow:flex-wrap [:root:not([data-room])_&]:max-[479px]:flex-wrap items-center gap-4 px-4 py-4 max-[359px]:gap-2 max-[359px]:px-3 snug:!gap-1 snug:!px-2 narrow:!gap-y-2 narrow:py-2 sm:px-6 lg:gap-5 lg:px-8 lg:py-5 xl:gap-7 xl:px-10">
        <Link
          href="/"
          className="flex min-h-[44px] items-center whitespace-nowrap font-[Arial,sans-serif] text-[40px] font-bold leading-[0.9] tracking-[-4px] no-underline max-[359px]:text-[34px] max-[359px]:tracking-[-3px] snug:!text-[28px] narrow:min-h-0 lg:text-[48px] lg:tracking-[-5px]"
          aria-label="A-OK home"
        >
          A–OK
        </Link>
        <span className="micro hidden leading-tight xl:block">
          Apes on keys
          <br />
          Humans in clothes.
        </span>

        <nav aria-label="Main navigation" className="ml-auto hidden gap-4 text-sm lg:flex xl:gap-6">
          {/* One CurrentEntry for each link: React sends a bigger piece after the rest of the page, and until then
              the wrong entry would be marked. */}
          {NAV_LINKS.map((link) => (
            <CurrentEntry key={link.href}>
              {(current) => (
                <Link
                  href={link.href}
                  aria-current={link.href === current ? "page" : undefined}
                  className="flex min-h-[44px] items-center no-underline decoration-2 underline-offset-[6px] hover:underline aria-[current=page]:underline"
                >
                  {link.label}
                </Link>
              )}
            </CurrentEntry>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2 snug:gap-1 narrow:w-full narrow:justify-between lg:ml-0">
          <CartButton />
          <button
            type="button"
            className="min-h-[44px] whitespace-nowrap px-2 text-sm font-semibold narrow:px-0 lg:hidden"
            aria-expanded={menuOpen}
            aria-controls="mobile-nav"
            data-early-tap="open"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? "Close −" : "Menu +"}
          </button>
        </div>
      </div>

      {menuOpen && (
        <nav
          id="mobile-nav"
          aria-label="Mobile navigation"
          // Drops over the page (instead of pushing it down) so nothing below moves. Never taller than the screen
          // below the header (100% is the header's height), so with large text its last links can be scrolled to.
          className="absolute inset-x-0 top-full max-h-[calc(100dvh-100%)] overflow-y-auto border-y-2 border-dark bg-club-paper px-4 py-3 shadow-[0_6px_0_#22221E] lg:hidden"
        >
          <CurrentEntry>
            {(current) =>
              NAV_LINKS.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={link.href === current ? "page" : undefined}
                  className="group flex justify-between border-b border-dashed border-dark/50 py-3 no-underline last:border-b-0"
                  onClick={() => setMenuOpen(false)}
                >
                  {/* Only the label is underlined on the current page, not the arrow. */}
                  <span className="decoration-2 underline-offset-[6px] group-aria-[current=page]:underline">{link.label}</span>{" "}
                  <span aria-hidden="true">↗</span>
                </Link>
              ))
            }
          </CurrentEntry>
        </nav>
      )}
    </header>
  );
}
