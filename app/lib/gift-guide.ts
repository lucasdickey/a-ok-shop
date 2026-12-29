import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { NO_DELIVERY_TIME } from "@/app/lib/christmas-delivery";
import { isFairMade } from "@/app/lib/fair-made";
import { isUsOnly, usOnlyColors, usOnlyPlace } from "@/app/lib/us-only";

/*
 * The gift guide (/gift-guide): products grouped by the kind of person they suit, each with one
 * plain line on the joke, for someone buying for a person who works in AI or follows it closely.
 *
 * Only handles live here, never prices or names: each product is read from the catalog, so the
 * guide shows today's price, and a product taken off sale drops out of the guide by itself. Only
 * products with a delivery time on record are picked (none from NO_DELIVERY_TIME), so the
 * Christmas line and the shipping notes on the page hold for every product on it. Only products
 * printed on a garment whose maker is on a labour group's list are picked (isFairMade in
 * app/lib/fair-made.ts), the owner's no-sweatshop rule.
 *
 * A click on a product link keeps the visit tag GIFT_GUIDE_SOURCE_TAG (app/lib/source-tag.ts) for the
 * visit (the link's address stays plain), so an order
 * that started from the guide shows "Came from: gift-guide" in the owner's order email.
 */

/** The visit tag a click on the page's product links keeps. */
export const GIFT_GUIDE_SOURCE_TAG = "gift-guide";

/** The guide's address. */
export const GIFT_GUIDE_PATH = "/gift-guide";

/**
 * Search title and description (about 60 and 160 characters show in results), in the words people
 * search for: gifts for AI and machine learning engineers.
 */
export const GIFT_GUIDE_TITLE = "Gifts for AI and ML Engineers: Joke T-Shirts, Hoodies · A-OK";
export const GIFT_GUIDE_DESCRIPTION =
  "Gift ideas for someone who works in AI: t-shirts and hoodies with jokes for machine learning engineers, researchers and agent builders, each explained.";

export type GiftGuidePick = {
  handle: string;
  /** The joke, said plainly for someone who doesn't follow AI. One sentence or two, no selling. */
  joke: string;
};

export type GiftGuideGroup = {
  id: string;
  /** Who the group suits. */
  title: string;
  /** One line on what these people do, in plain words. */
  intro: string;
  picks: readonly GiftGuidePick[];
};

export const GIFT_GUIDE_GROUPS: readonly GiftGuideGroup[] = [
  {
    id: "trains-models",
    title: "For an ML engineer who trains models",
    intro: "They feed data to a model for days and watch a number go down. These are about that.",
    picks: [
      {
        handle: "a-ok-local-minimum-tee",
        joke: "Training means looking for the lowest point on a curve. The ape keeps skating the first small dip, with a deeper one right next door.",
      },
      {
        handle: "a-ok-fine-tuning-tee",
        joke: "Fine-tuning adjusts a model that is already trained, just slightly. Drawn as a repair manual: one screw, a fraction of a turn.",
      },
      {
        handle: "a-ok-flops-tee",
        joke: "FLOPS counts how many calculations a chip does per second. Trillions per second, and the ape still falls off.",
      },
      {
        handle: "a-ok-temperature-zero-tee",
        joke: "Temperature sets how much a model varies its answers. At zero it never does: same prompt, same answer, same face.",
      },
    ],
  },
  {
    id: "builds-agents",
    title: "For an AI engineer who builds agents",
    intro: "Agents are AI programs that carry out tasks on their own, sometimes for hours. These are about living with them.",
    picks: [
      {
        handle: "a-ok-long-running-tee",
        joke: "Agents now work on one task for hours or days. The ape is 72 hours in, stamina bar still full.",
      },
      {
        handle: "a-ok-auto-compact-tee",
        joke: "When a session gets too long for the model to hold, tools squeeze it down so work can go on. The ape, vacuum-sealed.",
      },
      {
        handle: "a-ok-virtual-machine-tee",
        joke: "Agents often run inside a machine inside another machine. An ape at a screen, watching an ape at a screen.",
      },
      {
        handle: "a-ok-recursive-monk-tee",
        joke: "A hoodie of apes meditating while they run tasks: calm on the surface, many things at once underneath.",
      },
    ],
  },
  {
    id: "reads-papers",
    title: "For a researcher who reads every paper",
    intro: "They know how the models work inside, and like a diagram that gets it right.",
    picks: [
      {
        handle: "a-ok-long-context-tee",
        joke: "Given a very long text, models read the start and the end well and lose the middle. The ape holds up a long red scroll, with writing only at its two ends.",
      },
      {
        handle: "a-ok-transformer-unit-exploded-view-tee",
        joke: "The transformer is the design behind today's language models. Here the ape is taken apart, with 18 numbered callouts.",
      },
      {
        handle: "a-ok-similarity-search-tee",
        joke: "Search by meaning finds the nearest match to a question. The ape searches the whole sky and finds himself.",
      },
      {
        handle: "a-ok-world-model-tee",
        joke: "A world model predicts what comes next in a scene. The ground under the ape is drawn one tile ahead, and no further.",
      },
    ],
  },
  {
    id: "where-its-going",
    title: "For someone who thinks about AI safety",
    intro: "They read about AI safety and the long run, and take it seriously. These take it seriously too, mostly.",
    picks: [
      {
        handle: "a-ok-embodied-tee",
        joke: "Embodied AI gives a model a body to act with. Here the robot's head is a glass dome, and the ape inside works the levers.",
      },
      {
        handle: "a-ok-full-pads-tee",
        joke: "Guardrails, taken literally: an ape in full pads still takes a steep hill at full speed.",
      },
      {
        handle: "a-ok-refusal-tee",
        joke: "Safety training teaches a model to turn some requests down. In 8-bit, refusal is a power-up: the ape stands in a shield while question marks bounce off.",
      },
      {
        handle: "a-ok-singularity-tee",
        joke: "The singularity is the point where AI outruns us. Here it is a black hole pulling in the ape's hoodie strings.",
      },
      {
        handle: "a-ok-sovereign-tee",
        joke: "Countries want AI of their own, on their own servers. A crowned ape on a throne made of one server rack.",
      },
    ],
  },
  {
    id: "always-cold",
    title: "For someone who is always cold at their desk",
    intro: "Warm hoodies, for long sessions in air-conditioned rooms.",
    picks: [
      {
        handle: "a-ok-escape-key-hoodie",
        joke: "The escape key stops a program, or an agent, mid-run. The ape uses it to climb out of the keyboard.",
      },
      {
        handle: "a-ok-drift-hoodie",
        joke: "A model stays the same after training while the world moves on. The ape sits adrift on his keyboard.",
      },
      {
        handle: "a-ok-deepfake-hoodie",
        joke: "AI can fake a face. The ape holds up a flawless mask of his own.",
      },
      {
        handle: "a-ok-bubble-hoodie",
        joke: "Some people call AI a bubble. The ape blows one in red gum, huge and perfectly round, and looks as stunned by it as anyone.",
      },
      {
        handle: "same-vibes-but-more",
        joke: "The ape's face as a second version: redrawn simpler and friendlier, and still a little shocked to be self-aware.",
      },
    ],
  },
];

export type GiftGuideItem = {
  product: SimpleProduct;
  joke: string;
  /** A plain line on US-only shipping, from app/lib/us-only.ts, or null when every color reaches Canada too. */
  shippingNote: string | null;
};

export type GiftGuideSection = Omit<GiftGuideGroup, "picks"> & { items: GiftGuideItem[] };

/**
 * Groups of picks as they stand in the catalog today: each group's products that are on sale, have
 * a delivery time on record and are fair-made (isFairMade, app/lib/fair-made.ts), in the group's
 * order, with the product page's own shipping note. A group left with no products is left out. The gift guide and the LLM shirts page
 * (app/lib/llm-shirts.ts) both read their products this way.
 */
export function sectionsFromGroups(
  groups: readonly GiftGuideGroup[],
  products: readonly SimpleProduct[] = getAllProducts()
): GiftGuideSection[] {
  const byHandle = new Map(products.map((product) => [product.handle, product]));
  return groups
    .map(({ picks, ...group }) => ({
      ...group,
      items: picks
        .filter((pick) => !NO_DELIVERY_TIME.has(pick.handle))
        .map((pick) => ({ pick, product: byHandle.get(pick.handle) }))
        .filter((entry): entry is { pick: GiftGuidePick; product: SimpleProduct } => Boolean(entry.product))
        .filter(({ product }) => isFairMade(product))
        .map(({ pick, product }) => ({ product, joke: pick.joke, shippingNote: giftGuideShippingNote(product) })),
    }))
    .filter((section) => section.items.length > 0);
}

/** The colors a product sells, as its Color option lists them. */
function colorsOf(product: SimpleProduct): string[] {
  return product.options?.find((option) => option.name.toLowerCase() === "color")?.values ?? [];
}

/**
 * The product page's own words on where it ships (app/products/[handle]/ProductPageClient.tsx):
 * the whole product US only, or the colors that are.
 */
export function giftGuideShippingNote(product: Pick<SimpleProduct, "handle" | "options">): string | null {
  const colors = colorsOf(product as SimpleProduct);
  const slow = usOnlyColors(product.handle, colors);
  if (isUsOnly(product.handle) || (colors.length > 0 && slow.length === colors.length)) {
    return usOnlyPlace() === "the US only" ? "Ships to US addresses only." : `Ships to ${usOnlyPlace()}.`;
  }
  if (slow.length === 0) return null;
  return `${slow.join(" and ")} ${slow.length > 1 ? "ship" : "ships"} to ${usOnlyPlace()}.`;
}

/**
 * The guide as it stands in the catalog today: each group's products that are on sale and have a
 * delivery time on record, in the guide's order. A group left with no products is left out.
 */
export function giftGuideSections(products: readonly SimpleProduct[] = getAllProducts()): GiftGuideSection[] {
  return sectionsFromGroups(GIFT_GUIDE_GROUPS, products);
}
