/** The site header's menu, on desktop and in the phone menu. */
export const NAV_LINKS: readonly { href: string; label: string }[] = [
  { href: "/products", label: "The collection" },
  { href: "/products?category=t-shirts", label: "Tees" },
  { href: "/products?category=hoodies", label: "Hoodies" },
  // The gift pages (the gift guide links on to the rest, such as gifts for data scientists).
  { href: "/gift-guide", label: "Gifts" },
  { href: "/chaos-monkeys", label: "Chaos Monkeys" },
  { href: "/game", label: "Run, Human, Run!" },
];

/**
 * The menu entry for the page at this address, which the header marks as current: the entry for the
 * page and its category when it has one (Tees on /products?category=t-shirts), else the entry for the
 * page itself (The collection, also for a category without an entry of its own, such as hats). A page
 * without an entry, such as a product's own page, marks none.
 */
export function currentNavHref(pathname: string | null, category: string | null): string | null {
  if (!pathname) return null;
  const categoryHref = category ? `${pathname}?category=${category.toLowerCase()}` : null;
  const entry =
    NAV_LINKS.find((link) => link.href === categoryHref) ?? NAV_LINKS.find((link) => link.href === pathname);
  return entry?.href ?? null;
}
