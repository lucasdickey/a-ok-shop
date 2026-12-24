import { AGENT_SHIRTS_GROUPS } from "@/app/lib/agent-shirts";
import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { DATA_SCIENTISTS_GROUPS } from "@/app/lib/data-scientist-gifts";
import { isDrawnMockup } from "@/app/lib/drawn-mockup";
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

/** A made-up person wears it: the design tool's model photos, which the catalog describes this way (all-over prints: "… on a model"). */
const ON_AI_PERSON = /, (worn by a model|[^,]* on a model)$/;

/** The garment on its own, with no person: made with AI, the print laid on it. The words may be followed by what the print shows. */
const ON_ITS_OWN = /, on its own(:|$)/;

/**
 * Whether an image model made this photo, read from the catalog's own description of it: a made-up person wearing the
 * garment, or the garment on its own. The same photos carry IPTC's mark for AI-made pictures in their files, which
 * tests/press.test.ts checks this against.
 */
export function isAiMadePhoto(photo: { altText?: string | null }): boolean {
  return ON_AI_PERSON.test(photo.altText ?? "") || ON_ITS_OWN.test(photo.altText ?? "");
}

/**
 * What a product page says under a photo an image model made, or null for any other. Not "made by an image model"
 * there: right after the caption's "worn by a model", readers stopped at the second "model". Only a picture with a
 * person in it says the person isn't real.
 */
export function aiPhotoCaption(photo: { altText?: string | null }): string | null {
  if (!isAiMadePhoto(photo)) return null;
  return ON_AI_PERSON.test(photo.altText ?? "") ? "AI-made picture. The person isn't real." : "AI-made picture.";
}

/** "2", "1 and 4" or "1, 3 and 4". */
const inWords = (numbers: number[]) => (numbers.length < 2 ? numbers.join() : `${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`);

/**
 * The note under a shirt's full-size photo links saying which are AI-made, and in which of those the person isn't
 * real, or null when none is AI-made.
 */
export function pressAiPhotoNote(product: SimpleProduct): string | null {
  const edges = product.images.edges;
  const numbersOf = (test: (photo: { altText?: string | null }) => boolean) => edges.flatMap(({ node }, i) => (test(node) ? [i + 1] : []));
  const made = numbersOf(isAiMadePhoto);
  if (made.length === 0) return null;
  const people = numbersOf((photo) => ON_AI_PERSON.test(photo.altText ?? ""));
  let note: string;
  if (made.length === edges.length) note = made.length === 1 ? `This photo is ${AI_MADE_WORDS}.` : `All ${AI_MADE_WORDS}.`;
  else note = made.length === 1 ? `Photo ${made[0]} is ${AI_MADE_WORDS}.` : `Photos ${inWords(made)} are ${AI_MADE_WORDS}.`;
  if (people.length === 0) return note;
  if (people.length === made.length) return `${note} The person in ${made.length === 1 ? "it" : "them"} is not real.`;
  return `${note} The person in ${people.length === 1 ? `photo ${people[0]}` : `photos ${inWords(people)}`} is not real.`;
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
  "a-ok-virtual-machine-tee",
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
 * Photos of a person that no record says a camera or an image model made, and that carry no AI-made mark. A writer
 * would print one as a real photo of a real person, so the page leaves any listed here out until its origin is known:
 * then mark it (scripts/chaos-monkeys/lib/ai-photo.ts) and take it off this list. None of the page's shirts has one now.
 */
export const PRESS_UNRECORDED_PHOTOS: ReadonlySet<string> = new Set<string>([]);

/** `product` with only the photos the page offers, and no drawn mockup: its card and full-size links show no other. */
export function withPressPhotos(product: SimpleProduct): SimpleProduct {
  const edges = product.images.edges.filter(({ node }) => !PRESS_UNRECORDED_PHOTOS.has(node.url) && !isDrawnMockup(node));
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
