import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { GIFT_GUIDE_GROUPS, sectionsFromGroups, type GiftGuideGroup, type GiftGuideSection } from "@/app/lib/gift-guide";

/*
 * LLM shirts (/llm-shirts): the shop's tees and hoodie about how large language models work and
 * fail, for people who search for "LLM shirts". Built like the gift guide (app/lib/gift-guide.ts):
 * only handles and plain lines live here, each product is read from the catalog, so prices stay
 * current, and a product taken off sale, or one with no delivery time on record, drops out.
 *
 * A click on a product link keeps the visit tag LLM_SHIRTS_SOURCE_TAG (app/lib/source-tag.ts) for the
 * visit (the link's address stays plain), so an order
 * that started here shows "Came from: llm-shirts" in the owner's order email.
 */

/** The visit tag a click on the page's product links keeps. */
export const LLM_SHIRTS_SOURCE_TAG = "llm-shirts";

/** The page's address. */
export const LLM_SHIRTS_PATH = "/llm-shirts";

/** Search title and description (about 60 and 160 characters show in results). */
export const LLM_SHIRTS_TITLE = "LLM T-Shirts: Jokes About Large Language Models · A-OK";
export const LLM_SHIRTS_DESCRIPTION =
  "LLM joke t-shirts and a hoodie on how large language models work and fail: tokens, context windows, hallucinations, fine-tuning. Printed when you order.";

/** A gift guide line, word for word, so the two pages explain a product the same way. */
function giftGuideJoke(handle: string): string {
  const pick = GIFT_GUIDE_GROUPS.flatMap((group) => group.picks).find((p) => p.handle === handle);
  if (!pick) throw new Error(`${handle} is not in the gift guide`);
  return pick.joke;
}

export const LLM_SHIRTS_GROUPS: readonly GiftGuideGroup[] = [
  {
    id: "what-goes-in",
    title: "What goes in",
    intro: "A model reads text as tokens, and only so many at a time. These are about what it is given.",
    picks: [
      { handle: "a-ok-long-context-tee", joke: giftGuideJoke("a-ok-long-context-tee") },
      {
        handle: "a-ok-insert-token-tee",
        joke: "Models read and charge for text in tokens, as arcades once took them for a game. The ape waits at the continue screen, on your budget.",
      },
      { handle: "a-ok-auto-compact-tee", joke: giftGuideJoke("a-ok-auto-compact-tee") },
    ],
  },
  {
    id: "what-comes-out",
    title: "What comes out",
    intro: "A model writes its answer one token at a time, picking each from the likely ones. Mostly that works.",
    picks: [
      {
        handle: "hallucination-club-2026-edition",
        joke: "A hallucination is a confident answer that isn't true. Models now have tools, memory and browsers, and still do it. The club's current edition.",
      },
      {
        handle: "hallucination-club-inference-error-edition",
        joke: "The original club tee: the ape frozen mid-answer, realizing that wasn't in the training data.",
      },
      { handle: "a-ok-refusal-tee", joke: giftGuideJoke("a-ok-refusal-tee") },
      { handle: "a-ok-temperature-zero-tee", joke: giftGuideJoke("a-ok-temperature-zero-tee") },
      {
        handle: "a-ok-out-of-distribution-tee",
        joke: "A model is out of distribution when it meets something unlike its training data. The 8-bit ape steps past the edge of the level, onto grid nobody drew.",
      },
      {
        handle: "a-ok-voice-mode-tee",
        joke: "Voice mode lets you talk to a model out loud. A service cutaway shows the ape's open mouth is a loudspeaker.",
      },
    ],
  },
  {
    id: "how-it-gets-made",
    title: "How it gets made",
    intro: "Training, the layers inside, and the hardware it runs on.",
    picks: [
      { handle: "a-ok-fine-tuning-tee", joke: giftGuideJoke("a-ok-fine-tuning-tee") },
      {
        handle: "a-ok-distilled-tee",
        joke: "A small model can be trained on a big one's answers and keep much of what it knows. The ape, run through a pot still, comes out pocket-sized and bottled in red.",
      },
      { handle: "a-ok-transformer-unit-exploded-view-tee", joke: giftGuideJoke("a-ok-transformer-unit-exploded-view-tee") },
      { handle: "a-ok-similarity-search-tee", joke: giftGuideJoke("a-ok-similarity-search-tee") },
      {
        handle: "a-ok-deep-learning-tee",
        joke: "Deep learning means a network with many layers. The ape took it literally, and reads far below the waterline.",
      },
      {
        handle: "a-ok-neural-net-tee",
        joke: "In a fully connected layer, every node links to every node in the next. The ape strung a hammock from one.",
      },
      { handle: "a-ok-local-minimum-tee", joke: giftGuideJoke("a-ok-local-minimum-tee") },
      {
        handle: "a-ok-sharded-tee",
        joke: "A model too big for one graphics card is split across several. The ape in three slices, on three cards, as an assembly diagram.",
      },
      {
        handle: "a-ok-drift-tee",
        joke: "Same weights, new world: a model keeps what it learned while the data it meets keeps changing. The ape sits stunned on his keyboard.",
      },
      { handle: "a-ok-drift-hoodie", joke: giftGuideJoke("a-ok-drift-hoodie") },
    ],
  },
];

/** The page as it stands in the catalog today: products on sale with a delivery time on record, in the page's order. */
export function llmShirtsSections(products: readonly SimpleProduct[] = getAllProducts()): GiftGuideSection[] {
  return sectionsFromGroups(LLM_SHIRTS_GROUPS, products);
}
