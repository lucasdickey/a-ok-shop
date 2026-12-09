import { isClothing } from "@/app/lib/sizes";

/** Category chips on the shop page. `title` finishes the heading: "Shop <title>." */
export const CATEGORY_FILTERS = [
  { label: "All pieces", category: "", title: "all products" },
  { label: "Tees", category: "t-shirts", title: "tees" },
  { label: "Hoodies & sweatshirts", category: "hoodies", title: "hoodies & sweatshirts" },
  { label: "Hats", category: "hats", title: "hats" },
];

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
