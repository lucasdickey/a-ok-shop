import { isClothing } from "@/app/lib/sizes";

/**
 * A category's own page in search: its title and description, and the line under its heading. A category
 * without one shares the shop page's title and address (/products), so search sees no copies of it.
 */
export type CategorySearch = { title: string; description: string; intro: string };

type CategoryFilter = { label: string; category: string; title: string; search?: CategorySearch };

/** Category chips on the shop page. `title` finishes the heading: "Shop <title>." */
export const CATEGORY_FILTERS: readonly CategoryFilter[] = [
  { label: "All pieces", category: "", title: "all products" },
  { label: "Tees", category: "t-shirts", title: "tees" },
  {
    label: "Hoodies & sweatshirts",
    category: "hoodies",
    title: "hoodies & sweatshirts",
    search: {
      title: "Hoodies and Sweatshirts for People in AI · A-OK",
      description:
        "Hoodies and sweatshirts for people who work in AI, with dry jokes about deepfakes, model drift, agents and alignment. Printed when you order.",
      intro: "Hoodies and sweatshirts for people who work in AI.",
    },
  },
  { label: "Hats", category: "hats", title: "hats" },
];

/**
 * The search title, description and own address of the shop page for one category
 * (/products?category=hoodies), or null when the category has none and the page is the shop's.
 */
export function categorySearchPage(category: string): { path: string; title: string; description: string } | null {
  const filter = CATEGORY_FILTERS.find((item) => item.category && item.category === category.toLowerCase());
  if (!filter?.search) return null;
  return { path: `/products?category=${filter.category}`, title: filter.search.title, description: filter.search.description };
}

const CARD_LABELS = { hoodie: "Hoodies", sweatshirt: "Sweatshirts", hat: "Hats", "t-shirt": "Tees" } as const;

/**
 * The kind of item a product card names above its title ("Tees", "Hoodies", "Sweatshirts", "Hats").
 * The product's own type decides when it names a garment, so a tee tagged "red hoodie" (describing
 * the artwork) still reads as a tee. Tags only count when it doesn't. Other clothing reads as a tee;
 * anything else (a sticker) shows its own type.
 */
export function productCardLabel(productType: string, tags: readonly string[]): string {
  const typeText = productType.toLowerCase();
  const typeIsGarment = ["hoodie", "sweatshirt", "hat", "cap", "shirt", "tee"].some((word) => typeText.includes(word));
  const isType = (type: string) =>
    typeText.includes(type) || (!typeIsGarment && tags.some((tag) => tag.toLowerCase().includes(type)));
  const cardType = isType("hoodie")
    ? "hoodie"
    : isType("sweatshirt")
      ? "sweatshirt"
      : isType("hat")
        ? "hat"
        : "t-shirt";
  return isClothing(productType, tags) || cardType !== "t-shirt" ? CARD_LABELS[cardType] : productType || "Goods";
}

const CARD_LABEL_CATEGORIES: Readonly<Record<string, string>> = {
  Tees: "t-shirts",
  Hoodies: "hoodies",
  Sweatshirts: "hoodies",
  Hats: "hats",
};

/**
 * Where an off-sale (archived) product's old address sends a visitor, for good: its category on the
 * shop page ("/products?category=t-shirts"), or the shop page for anything outside the chips. None of
 * the archived designs lives on in another product, so its kind of item is the closest page on sale.
 */
export function offSaleProductPath(productType: string, tags: readonly string[]): string {
  const category = CARD_LABEL_CATEGORIES[productCardLabel(productType, tags)];
  return category ? `/products?category=${category}` : "/products";
}
