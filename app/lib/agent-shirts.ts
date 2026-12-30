import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { GIFT_GUIDE_GROUPS, sectionsFromGroups, type GiftGuideGroup, type GiftGuideSection } from "@/app/lib/gift-guide";

/*
 * AI agent shirts (/ai-agent-shirts): the shop's tees and hoodies about AI agents, for the people
 * who build them, and a few for those who feel the AGI. For people who search for "AI agent shirt".
 * Built like the gift guide and the LLM shirts page (app/lib/gift-guide.ts, app/lib/llm-shirts.ts):
 * only handles and plain lines live here, each product is read from the catalog, so prices stay
 * current, and a product taken off sale, or one with no delivery time on record, drops out.
 *
 * Every pick is printed on a garment whose maker is on an independent labour group's list
 * (isFairMade in app/lib/fair-made.ts): no all-over prints, which have no maker on record.
 *
 * A click on a product link keeps the visit tag AGENT_SHIRTS_SOURCE_TAG (app/lib/source-tag.ts) for the
 * visit (the link's address stays plain), so an order
 * that started here shows "Came from: agent-shirts" in the owner's order email.
 */

/** The visit tag a click on the page's product links keeps. */
export const AGENT_SHIRTS_SOURCE_TAG = "agent-shirts";

/** The page's address, in the words people search for. */
export const AGENT_SHIRTS_PATH = "/ai-agent-shirts";

/** Search title and description (about 60 and 160 characters show in results). */
export const AGENT_SHIRTS_TITLE = "AI Agent T-Shirts and Hoodies: Jokes for AI Engineers · A-OK";
export const AGENT_SHIRTS_DESCRIPTION =
  "T-shirts and hoodies about AI agents, for the people who build them: long runs, auto-compact, sandboxes, orchestrators, and some for those who feel the AGI.";

/** A gift guide line, word for word, so the two pages explain a product the same way. */
function giftGuideJoke(handle: string): string {
  const pick = GIFT_GUIDE_GROUPS.flatMap((group) => group.picks).find((p) => p.handle === handle);
  if (!pick) throw new Error(`${handle} is not in the gift guide`);
  return pick.joke;
}

export const AGENT_SHIRTS_GROUPS: readonly GiftGuideGroup[] = [
  {
    id: "while-it-works",
    title: "While the agent works",
    intro: "An agent is an AI program that carries out a task on its own, sometimes for hours. These are about the hours.",
    picks: [
      { handle: "a-ok-escape-key-hoodie", joke: giftGuideJoke("a-ok-escape-key-hoodie") },
      { handle: "a-ok-long-running-tee", joke: giftGuideJoke("a-ok-long-running-tee") },
      { handle: "a-ok-auto-compact-tee", joke: giftGuideJoke("a-ok-auto-compact-tee") },
      { handle: "a-ok-virtual-machine-tee", joke: giftGuideJoke("a-ok-virtual-machine-tee") },
    ],
  },
  {
    id: "many-at-once",
    title: "Many agents at once",
    intro: "One agent hands out the work and others carry it out, side by side. Mostly in step.",
    picks: [
      { handle: "a-ok-recursive-monk-tee", joke: giftGuideJoke("a-ok-recursive-monk-tee") },
      {
        handle: "a-ok-off-by-one-tee",
        joke: "An orchestrator hands each agent its piece of the work. Miscount by one, and everyone gets their neighbor's. Five apes in a row, every cap one place over.",
      },
      {
        handle: "a-ok-sharded-tee",
        joke: "Work too big for one machine gets split, and the parts run side by side. The ape, cut into three neat slices, one per graphics card.",
      },
      {
        handle: "a-ok-resharded-tee",
        joke: "Resharding moves split-up work between machines while it keeps running. The ape stands in a three-box magic cabinet, middle box out of line, one hand still taking requests.",
      },
    ],
  },
  {
    id: "feel-the-agi",
    title: "For those who feel the AGI",
    intro: "Some people who build agents think general intelligence is close. These are for them, and for the colleagues who aren't so sure.",
    picks: [
      { handle: "a-ok-singularity-tee", joke: giftGuideJoke("a-ok-singularity-tee") },
      {
        handle: "a-ok-scaled-up-tee",
        joke: "Scaling means a bigger model, trained on more. The ape gets bigger each time; the tiny cap on its head can't keep up.",
      },
      { handle: "a-ok-embodied-tee", joke: giftGuideJoke("a-ok-embodied-tee") },
      { handle: "a-ok-world-model-tee", joke: giftGuideJoke("a-ok-world-model-tee") },
      { handle: "a-ok-bubble-hoodie", joke: giftGuideJoke("a-ok-bubble-hoodie") },
    ],
  },
];

/**
 * The colors this page shows some shirts in, where the first photo in the catalog would put too many red
 * tees in a row, or, for the Long-Running Tee, would hide the joke: its full stamina bar is red, and looks
 * empty on a red shirt. Each is a color the design reads well on; the rest keep the catalog's first photo.
 */
export const AGENT_SHIRTS_COLORS: Readonly<Record<string, string>> = {
  "a-ok-long-running-tee": "Navy",
  "a-ok-sharded-tee": "Black",
  "a-ok-singularity-tee": "Black",
  "a-ok-scaled-up-tee": "Navy",
  "a-ok-world-model-tee": "Black",
};

/**
 * `product` with the photo in this page's color first. A card starts on its first photo's color
 * (quickAddOptions in app/lib/cart-line.ts), so its picture, its Color box, its links and its Add all follow.
 */
function withPageColor(product: SimpleProduct): SimpleProduct {
  const color = AGENT_SHIRTS_COLORS[product.handle];
  const first = color && product.images.edges.find(({ node }) => node.color === color);
  if (!first) return product;
  const edges = [first, ...product.images.edges.filter((edge) => edge !== first)];
  return { ...product, images: { ...product.images, edges } };
}

/** The page as it stands in the catalog today: products on sale with a delivery time on record, in the page's order. */
export function agentShirtsSections(products: readonly SimpleProduct[] = getAllProducts()): GiftGuideSection[] {
  return sectionsFromGroups(AGENT_SHIRTS_GROUPS, products.map(withPageColor));
}
