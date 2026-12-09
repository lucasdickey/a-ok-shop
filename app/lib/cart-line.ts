import type { CardProduct } from "@/app/lib/card-product";
import { CLOTHING_SIZES, getClothingSizes, isClothing, sizesInColor } from "@/app/lib/sizes";

/*
 * The cart line for one colour and size of a product. The product page and the gift guide's Add
 * buttons both build their lines here, so an add from either makes the same line (same id, title,
 * photo and variant) and the cart merges them. Kept free of server imports: both run in the browser.
 */

export type LineVariant = {
  id: string;
  available?: boolean;
  selectedOptions?: readonly { name: string; value: string }[];
};

export type LineImage = { url: string; color?: string; presentation?: string };

/** A cart line before its quantity: the fields of CartItem (app/components/cart/CartProvider.tsx). */
export type CartLine = {
  id: string;
  title: string;
  price: number;
  image: string;
  variantId: string;
  handle: string;
  size?: string;
  color?: string;
};

export const optionOf = (variant: LineVariant, name: string): string | undefined =>
  variant.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

/**
 * The line for `color` and `size` (either may be null). The variant is picked by colour, preferring
 * the one carrying the size, as checkout does; `variant` is undefined when nothing in that colour is on
 * sale. One line per variant + size + colour, so a second size or colour doesn't merge into the first.
 */
export function cartLineFor({
  product,
  variants,
  images,
  price,
  color,
  size,
  fallbackImage,
}: {
  product: { id: string; handle: string; title: string };
  variants: readonly LineVariant[];
  images: readonly LineImage[];
  price: number;
  color: string | null;
  size: string | null;
  /** The photo when this colour has none: the product page passes the one on screen. */
  fallbackImage?: LineImage;
}): { line: CartLine; variant?: LineVariant } {
  const variantsHaveColor = variants.some((v) => optionOf(v, "color"));
  const matchesColor = (v: LineVariant) =>
    v.available !== false &&
    (!variantsHaveColor || !color || optionOf(v, "color")?.toLowerCase() === color.toLowerCase());
  const variant = variants.find((v) => matchesColor(v) && optionOf(v, "size") === size) || variants.find(matchesColor);
  const variantId = variant?.id || "";
  // Keep the cart's garment photo tied to its colour, even while viewing artwork.
  const image =
    images.find((img) => img.color === color && !img.presentation) ||
    images.find((img) => img.color === color) ||
    fallbackImage;
  return {
    variant,
    line: {
      id: [variantId || product.id, size, color].filter(Boolean).join(":"),
      title: product.title + (size ? ` - ${size}` : "") + (color ? ` - ${color}` : ""),
      price,
      image: image?.url || "/product-placeholder.jpg",
      variantId,
      handle: product.handle,
      size: size || undefined,
      color: color || undefined,
    },
  };
}

/** A catalog product's variants and photos as the product page passes them (app/products/[handle]/page.tsx). */
export function lineInputs(product: CardProduct): { variants: LineVariant[]; images: LineImage[]; price: number } {
  return {
    variants: product.variants.edges.map(({ node }) => ({
      id: node.id,
      available: node.availableForSale,
      selectedOptions: node.selectedOptions,
    })),
    images: product.images.edges.map(({ node }) => ({
      url: node.url?.startsWith("//") ? `https:${node.url}` : node.url,
      color: node.color,
      presentation: node.presentation,
    })),
    price: parseFloat(product.priceRange.minVariantPrice.amount),
  };
}

/**
 * What a gift guide card offers: the colours on sale, in the product's own order, starting on the colour
 * its photo shows (as the product page does when the card's link opens it), and the sizes sold in a
 * colour. Null for anything that takes no size, which keeps its link to the product page only.
 */
export function quickAddOptions(product: CardProduct): {
  colors: string[];
  startColor: string | null;
  sizesIn: (color: string | null) => string[];
} | null {
  if (!isClothing(product.productType, product.tags)) return null;
  const { variants, images } = lineInputs(product);
  const onSale = variants.filter((v) => v.available !== false);
  const variantColors = Array.from(
    new Set(onSale.map((v) => optionOf(v, "color")).filter((c): c is string => Boolean(c)))
  );
  const listed = product.options?.find((option) => option.name.toLowerCase() === "color")?.values ?? [];
  const colors = [...listed.filter((c) => variantColors.includes(c)), ...variantColors.filter((c) => !listed.includes(c))];
  const firstPhoto = images[0]?.color;
  const startColor =
    (firstPhoto && colors.includes(firstPhoto) ? firstPhoto : undefined) ||
    colors.find((c) => c.toLowerCase() === "black") ||
    colors[0] ||
    null;
  const sizes = [...getClothingSizes(product)].sort((a, b) => CLOTHING_SIZES.indexOf(a) - CLOTHING_SIZES.indexOf(b));
  const sized = variants.map((v) => ({ color: optionOf(v, "color"), size: optionOf(v, "size"), available: v.available }));
  return { colors, startColor, sizesIn: (color) => sizesInColor(sizes, sized, color) };
}

/**
 * What a cart line's price reads: the line's total (price times quantity), and from a quantity of 2 the
 * single price as "each", so "$60.00" with "$30.00 each" beside it. Summed in cents, so 3 × $29.99 is
 * $89.97, not a float's $89.97000000000001.
 */
export function linePriceText(price: number, quantity: number): { total: string; each?: string } {
  const cents = Math.round(price * 100);
  const count = Math.max(1, Math.floor(quantity));
  const money = (value: number) => `$${(value / 100).toFixed(2)}`;
  return count > 1 ? { total: money(cents * count), each: `${money(cents)} each` } : { total: money(cents) };
}
