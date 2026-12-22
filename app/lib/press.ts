import { AGENT_SHIRTS_GROUPS } from "@/app/lib/agent-shirts";
import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { DATA_SCIENTISTS_GROUPS } from "@/app/lib/data-scientist-gifts";
import { garmentFor } from "@/app/lib/fair-made";
import { GIFT_GUIDE_GROUPS, sectionsFromGroups, type GiftGuideGroup, type GiftGuideSection } from "@/app/lib/gift-guide";
import { LLM_SHIRTS_GROUPS } from "@/app/lib/llm-shirts";
import { MAKERS } from "@/app/lib/product-questions";
import { OTHER_COMPANY_MARK_HANDLES } from "@/app/lib/wallpapers";

/*
 * The press page (/press): one page for writers, newsletter authors and podcasters who hear about
 * the shop, to read, quote and take photos from. It says only what the site already says: the home
 * page's line on who the clothes are for, the Chaos Monkeys page on how the art is made, the agents
 * page on what an AI agent can do here, the Return Policy page on returns, and the shop's own
 * shipping and maker records. No history, numbers, founder details or quotes of its own.
 *
 * The shirts it features are read like a topic page's (sectionsFromGroups in app/lib/gift-guide.ts):
 * on sale, with a delivery time on record, and printed on a garment whose maker is on an independent
 * labour group's list (isFairMade in app/lib/fair-made.ts). Each keeps the one-line explanation a
 * topic page already gives it, so the shop explains a shirt the same way everywhere.
 *
 * A click on a product link keeps the visit tag PRESS_SOURCE_TAG (app/lib/source-tag.ts) for the
 * visit (the link's address stays plain), so an order that started
 * here shows "Came from: press" in the owner's order email.
 */

/** The visit tag a click on the page's product links keeps. */
export const PRESS_SOURCE_TAG = "press";

/** The page's address. */
export const PRESS_PATH = "/press";

/** Search title and description (about 60 and 160 characters show in results). */
export const PRESS_TITLE = "Press: About Apes On Keys, Photos and Facts · A-OK";
export const PRESS_DESCRIPTION =
  "For writers and podcasters: what Apes On Keys is, shirts to feature, product photos to use, plain facts on how they're made and shipped, and how to reach us.";

/**
 * What a screen reader says for the page's full-size photo link `index` (from 0) of `product`: the
 * catalog's own description when it has one, else the photo's shirt colour from the catalog and the
 * shirt's name, else the name and the photo's number, ending "made by an image model" when one made it. The
 * catalog fills a missing description with the product's title, so that title counts as none.
 */
export function pressPhotoLabel(product: SimpleProduct, index: number): string {
  const photo = product.images.edges[index]?.node;
  const made = photo && isAiMadePhoto(photo) ? `, ${AI_MADE_WORDS}` : "";
  if (photo?.altText && photo.altText !== product.title) return `${photo.altText}${made}`;
  if (photo?.color) return `${photo.color} ${product.title}, photo ${index + 1}${made}`;
  return `${product.title}, photo ${index + 1}${made}`;
}

/** How the page says a photo is AI-made. */
export const AI_MADE_WORDS = "made by an image model";

/**
 * Whether an image model made this photo. The design tool's model photos are the shop's AI-made photos, and the
 * catalog describes each as "<colour> <title>, worn by a model" (all-over prints: "… on a model"). The same photos
 * carry IPTC's mark for AI-made pictures in their files, which tests/press.test.ts checks this against.
 */
export function isAiMadePhoto(photo: { altText?: string | null }): boolean {
  return /, (worn by a model|[^,]* on a model)$/.test(photo.altText ?? "");
}

/**
 * What a product page says under a photo an image model made, or null for any other. Not "made by an image model"
 * there: right after the caption's "worn by a model", readers stopped at the second "model".
 */
export function aiPhotoCaption(photo: { altText?: string | null }): string | null {
  return isAiMadePhoto(photo) ? "AI-made picture. The person isn't real." : null;
}

/** The note under a shirt's full-size photo links saying which are AI-made, or null when none is. */
export function pressAiPhotoNote(product: SimpleProduct): string | null {
  const edges = product.images.edges;
  const numbers = edges.flatMap(({ node }, i) => (isAiMadePhoto(node) ? [i + 1] : []));
  if (numbers.length === 0) return null;
  const person = "The person in them is not real.";
  if (numbers.length === edges.length) {
    return edges.length === 1 ? `This photo is ${AI_MADE_WORDS}. The person in it is not real.` : `All ${AI_MADE_WORDS}. ${person}`;
  }
  if (numbers.length === 1) return `Photo ${numbers[0]} is ${AI_MADE_WORDS}. The person in it is not real.`;
  const list = `${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;
  return `Photos ${list} are ${AI_MADE_WORDS}. ${person}`;
}

/** The line a topic page already gives `handle`, read from the first page that lists it. */
export function topicLineFor(handle: string): string {
  const groups: readonly GiftGuideGroup[] = [...GIFT_GUIDE_GROUPS, ...LLM_SHIRTS_GROUPS, ...AGENT_SHIRTS_GROUPS, ...DATA_SCIENTISTS_GROUPS];
  const pick = groups.flatMap((group) => group.picks).find((p) => p.handle === handle);
  if (!pick) throw new Error(`${handle} is on no topic page, so it has no line to reuse`);
  return pick.joke;
}

/**
 * Products the page never features: the page offers its photos for coverage, so none may show another
 * company's mark. The wallpapers page's list (OTHER_COMPANY_MARK_HANDLES), and Long Context, whose photos
 * show a red pointed patch on each sneaker's side, close to a streetwear brand's side star.
 */
export const PRESS_LEFT_OUT: readonly string[] = [...OTHER_COMPANY_MARK_HANDLES, "a-ok-long-context-tee"];

/** The handles the page features, in its order. */
export const PRESS_PICK_HANDLES: readonly string[] = [
  "hallucination-club-2026-edition",
  "a-ok-inpainting-tee",
  "a-ok-voice-mode-tee",
  "a-ok-insert-token-tee",
  "a-ok-deepfake-hoodie",
  "a-ok-march-of-the-agents-tee",
  "a-ok-auto-compact-tee",
  "a-ok-local-minimum-tee",
  "a-ok-escape-key-hoodie",
];

export const PRESS_GROUPS: readonly GiftGuideGroup[] = [
  {
    id: "shirts",
    title: "Shirts to feature",
    intro: "Each is printed on a garment whose maker an independent labour group lists. One line under each says what it is about.",
    picks: PRESS_PICK_HANDLES.map((handle) => ({ handle, joke: topicLineFor(handle) })),
  },
];

/**
 * Photos of a person the page does not offer, though their shirts stay on it: they carry no AI-made mark, and no
 * record says how they were made. Hallucination Club's are copies of mockups supplied for the shop (0d6ab066), March
 * of the Agents' came over from the old store (d9301bac); neither the history, the files nor the print archive says
 * whether a camera or an image model made them. A writer would print them as real photos of a real person, so the
 * page leaves them out until their origin is known: then mark them (scripts/chaos-monkeys/lib/ai-photo.ts) and take
 * them off this list. The product pages keep them.
 */
export const PRESS_UNRECORDED_PHOTOS: ReadonlySet<string> = new Set([
  "/images/products/hallucination-club-2026-edition-0.webp",
  "/images/products/hallucination-club-2026-edition-1.webp",
  "/images/products/hallucination-club-2026-edition-2.webp",
  "/images/products/a-ok-march-of-the-agents-tee-0.png",
  "/images/products/a-ok-march-of-the-agents-tee-2.png",
  "/images/products/a-ok-march-of-the-agents-tee-3.png",
]);

/** `product` with only the photos the page offers: its card and full-size links show no other. */
export function withPressPhotos(product: SimpleProduct): SimpleProduct {
  const edges = product.images.edges.filter(({ node }) => !PRESS_UNRECORDED_PHOTOS.has(node.url));
  return edges.length === product.images.edges.length ? product : { ...product, images: { ...product.images, edges } };
}

/** The page's shirts as they stand in the catalog today, filtered by the topic pages' shared rule, with the photos it offers. */
export function pressSections(products: readonly SimpleProduct[] = getAllProducts()): GiftGuideSection[] {
  return sectionsFromGroups(PRESS_GROUPS, products.map(withPressPhotos));
}

/** The makers of the garments the page features, each with the labour group's listing, from the shop's maker record. */
export function pressMakers(sections: readonly GiftGuideSection[] = pressSections()): Array<{ maker: string; listedBy: string }> {
  const seen = new Map<string, string>();
  for (const { product } of sections.flatMap((section) => section.items)) {
    const garment = garmentFor(product);
    const record = garment ? MAKERS[garment] : undefined;
    if (record && !seen.has(record.maker)) seen.set(record.maker, record.listedBy);
  }
  return Array.from(seen, ([maker, listedBy]) => ({ maker, listedBy }));
}
