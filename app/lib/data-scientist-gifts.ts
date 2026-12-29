import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { sectionsFromGroups, type GiftGuideGroup, type GiftGuideSection } from "@/app/lib/gift-guide";

/*
 * Gifts for data scientists (/gifts-for-data-scientists): the shop's tees and hoodie whose joke a
 * data scientist gets (data that drifts, values that go missing, a loss curve, embeddings), for
 * people who search for "gifts for data scientists". Built like the LLM shirts and AI agent shirts
 * pages (app/lib/llm-shirts.ts, app/lib/agent-shirts.ts): only handles and plain lines live here,
 * each product is read from the catalog, so prices stay current, and a product taken off sale, or
 * one with no delivery time on record, drops out.
 *
 * Every pick is printed on a garment whose maker is on an independent labour group's list
 * (MAKERS in app/lib/product-questions.ts): the Bella + Canvas 3001 tee and the Gildan 18500
 * hoodie. The lines are this page's own, not the gift guide's.
 *
 * A click on a product link keeps the visit tag DATA_SCIENTISTS_SOURCE_TAG (app/lib/source-tag.ts) for the
 * visit (the link's address stays plain), so an
 * order that started here shows "Came from: data-scientists" in the owner's order email.
 */

/** The visit tag a click on the page's product links keeps. */
export const DATA_SCIENTISTS_SOURCE_TAG = "data-scientists";

/** The page's address, in the words people search for. */
export const DATA_SCIENTISTS_PATH = "/gifts-for-data-scientists";

/** Search title and description (about 60 and 160 characters show in results). */
export const DATA_SCIENTISTS_TITLE = "Gifts for Data Scientists: Joke T-Shirts and a Hoodie · A-OK";
export const DATA_SCIENTISTS_DESCRIPTION =
  "Gift ideas for a data scientist: t-shirts and a hoodie with jokes about drift, missing values, loss curves and embeddings, each explained in one line.";

export const DATA_SCIENTISTS_GROUPS: readonly GiftGuideGroup[] = [
  {
    id: "when-the-data-changes",
    title: "When the data changes",
    intro: "A model learns from one set of data, then meets the real world, which has gaps and keeps moving.",
    picks: [
      {
        handle: "a-ok-out-of-distribution-tee",
        joke: "Out of distribution: an input unlike anything the model saw in training. The ape has walked off the edge of the level, onto grid nobody drew.",
      },
      {
        handle: "a-ok-drift-tee",
        joke: "Drift is the world changing while the model stays as it was trained. The ape sits on his keyboard, unchanged, staring as things move on.",
      },
      {
        handle: "a-ok-drift-hoodie",
        joke: "The same drift on a hoodie: the ape and his keyboard afloat on black waves. Same weights, new world.",
      },
      {
        handle: "a-ok-inpainting-tee",
        joke: "Inpainting fills a hole in a picture with a confident guess, as imputing does for a missing value. Someone tore the ape's poster; he painted his shoulder back in.",
      },
    ],
  },
  {
    id: "while-it-trains",
    title: "While the model trains",
    intro: "Training adjusts a model step by step until its errors on the data get small. Then there is waiting.",
    picks: [
      {
        handle: "a-ok-local-minimum-tee",
        joke: "Training hunts for the lowest error it can reach. This ape keeps skating the first dip on the curve, with a deeper one right beside him.",
      },
      {
        handle: "a-ok-backprop-tee",
        joke: "Backprop is how a network learns from its errors, sent backward layer by layer. The ape walks off with a potted cutting strapped on: propagation, carried on his back.",
      },
      {
        handle: "a-ok-neural-net-tee",
        joke: "One fully connected layer of a neural network: red nodes, black wires. The ape has slung a hammock from it and put his feet up.",
      },
      {
        handle: "a-ok-deep-learning-tee",
        joke: "Deep learning means a network with many layers. The ape took the word literally and went deep underwater, with a book.",
      },
    ],
  },
  {
    id: "what-is-close",
    title: "Finding what is close",
    intro: "Much of the job is working out which things resemble each other, and which are really linked.",
    picks: [
      {
        handle: "a-ok-similarity-search-tee",
        joke: "An embedding turns each item into a point, so similar items sit close together. The ape searched a sky of them, and the nearest match is his own face.",
      },
      {
        handle: "a-ok-knowledge-graph-tee",
        joke: "A knowledge graph links facts to one another. The ape's wall holds five cards joined by red string: all linked, none checked.",
      },
    ],
  },
];

/** The page as it stands in the catalog today: products on sale with a delivery time on record, in the page's order. */
export function dataScientistsSections(products: readonly SimpleProduct[] = getAllProducts()): GiftGuideSection[] {
  return sectionsFromGroups(DATA_SCIENTISTS_GROUPS, products);
}
