import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { garmentFor } from "@/app/lib/fair-made";
import { sectionsFromGroups, type GiftGuideGroup, type GiftGuideSection } from "@/app/lib/gift-guide";
import { GIFT_MESSAGE_LABEL, GIFT_MESSAGE_MAX_LENGTH } from "@/app/lib/gift-message";
import { MAKERS } from "@/app/lib/product-questions";
import { shareMetadata, type ShareImage } from "@/app/lib/share";
import { GARMENTS, type GarmentKey } from "@/app/lib/size-charts";
import { CLOTHING_SIZES, sizesOnSale } from "@/app/lib/sizes";

/*
 * Topic pages built on jokes from inside the work, for the words people search for: machine learning
 * shirts, AI researcher shirts and software engineer shirts. Each is drawn by one shared page
 * (app/components/TopicPage.tsx) and built like the LLM shirts and gifts for data scientists pages:
 * only handles and plain lines live here, each product is read from the catalog through
 * sectionsFromGroups (app/lib/gift-guide.ts), so prices stay current, and a product taken off sale,
 * with no delivery time on record, or not fair-made (app/lib/fair-made.ts) drops out.
 *
 * Each page also answers a shopper's questions, built from the records the shop already keeps: the
 * garment makers and the labour groups that list them (MAKERS), the sizes on sale, and the gift note
 * at checkout. Nothing here is a new promise.
 *
 * A click on a product link keeps the page's visit tag (its id, also in IN_SHOP_SOURCE_TAGS in
 * app/lib/source-tag.ts), so an order that started on one shows "Came from: <id>" in the owner's
 * order email.
 */

export type TopicPageId = "machine-learning-shirts" | "ai-researcher-shirts" | "software-engineer-shirts";

export type TopicPage = {
  id: TopicPageId;
  /** The page's address, in the words people search for. */
  path: `/${TopicPageId}`;
  /** What the page is called in its list for search engines and its top line: the heading's words, "Machine learning t-shirts". */
  name: string;
  /** The page in a sentence, as the "More by topic" row links it, beside the older pages' "LLM shirts": "machine learning shirts". */
  linkLabel: string;
  /** Search title and description (about 60 and 160 characters show in results). */
  title: string;
  description: string;
  /** The big heading: plain words, then the red ones. */
  heading: { lead: string; accent: string };
  /** The first paragraph under the heading: who it is for and what the jokes are about. */
  intro: string;
  /** Who the jokes are written for, in the answer to the first question. */
  audience: string;
  /** The first question a shopper has: whether they need to do the work to get the jokes. */
  jokeQuestion: string;
  /** The visit tag on the page's product links: the page's id. */
  sourceTag: TopicPageId;
  /** The analytics event a view of the page sends (app/lib/analytics.ts). */
  viewedEvent: "machine_learning_shirts_viewed" | "ai_researcher_shirts_viewed" | "software_engineer_shirts_viewed";
  /** Where the Christmas line is shown, for analytics (app/components/ChristmasOrderBy.tsx). */
  placement: "machine_learning_shirts" | "ai_researcher_shirts" | "software_engineer_shirts";
  /** The card a shared link shows, drawn by `npm run share-cards -- topic-pages`. No price on it. */
  shareImage: ShareImage;
  groups: readonly GiftGuideGroup[];
};

export const MACHINE_LEARNING_SHIRTS: TopicPage = {
  id: "machine-learning-shirts",
  path: "/machine-learning-shirts",
  name: "Machine learning t-shirts",
  linkLabel: "machine learning shirts",
  title: "Machine Learning Joke T-Shirts and a Hoodie · A-OK",
  description:
    "Gifts for people who train models: machine learning t-shirts and a hoodie with jokes about neural nets, loss curves, fine-tuning, FLOPS and drift.",
  heading: { lead: "Machine learning", accent: "t-shirts." },
  intro:
    "T-shirts and a hoodie for people who train models, or wait on one. Each takes a real idea from the work (a layer, a loss curve, data the model never saw) and has the ape live through it.",
  audience: "people who train and ship models",
  jokeQuestion: "Do you have to work in machine learning to get them?",
  sourceTag: "machine-learning-shirts",
  viewedEvent: "machine_learning_shirts_viewed",
  placement: "machine_learning_shirts",
  shareImage: {
    url: "/images/share/machine-learning-shirts.jpg",
    width: 1200,
    height: 630,
    alt: "A-OK machine learning shirts: tees and a hoodie about neural nets, loss curves, fine-tuning and drift, with each joke explained.",
  },
  groups: [
    {
      id: "inside-the-network",
      title: "Inside the network",
      intro: "A neural network is layers of simple units, wired together, that learn patterns from examples.",
      picks: [
        {
          handle: "a-ok-neural-net-tee",
          joke: "A fully connected layer links every unit to every unit in the next. The ape has strung a hammock from one: red nodes, black wires, sneakers up.",
        },
        {
          handle: "a-ok-deep-learning-tee",
          joke: "Deep learning means a network with many layers. The ape read that as depth, and lies far below the waterline with a book.",
        },
        {
          handle: "a-ok-similarity-search-tee",
          joke: "Models store meaning as points in space, close together when alike. Through a telescope, the ape finds the nearest match: a constellation of his own face.",
        },
      ],
    },
    {
      id: "while-it-trains",
      title: "While it trains",
      intro: "Training nudges a model, step by step, until its errors get small. It takes a great deal of computing.",
      picks: [
        {
          handle: "a-ok-local-minimum-tee",
          joke: "Gradient descent rolls downhill toward the lowest error it can find. The ape stopped in the first comfortable dip; a deeper bowl sits next door.",
        },
        {
          handle: "a-ok-backprop-tee",
          joke: "Backpropagation passes each error back through the network so every layer can adjust. To a gardener, propagation means rooting a cutting. The ape carries his on his back.",
        },
        {
          handle: "a-ok-fine-tuning-tee",
          joke: "Fine-tuning takes a trained model and adjusts it slightly for a new job. Drawn as a service manual: a screwdriver, one red screw, a fraction of a turn.",
        },
        {
          handle: "a-ok-flops-tee",
          joke: "A chip's speed is counted in FLOPS, the calculations it does each second. The ape's skateboard is a graphics card, and he still bails mid-air.",
        },
        {
          handle: "a-ok-sharded-tee",
          joke: "A model too big for one graphics card is trained in pieces across several. The ape, cut into three neat slices, one per card, drawn as an assembly diagram.",
        },
      ],
    },
    {
      id: "out-in-the-world",
      title: "Out in the world",
      intro: "Then the model meets data it wasn't trained on, and has to answer anyway.",
      picks: [
        {
          handle: "a-ok-out-of-distribution-tee",
          joke: "An input unlike the training data is out of distribution. The ape, as an 8-bit sprite, one step past the edge of the level, over grid that was never drawn.",
        },
        {
          handle: "a-ok-drift-tee",
          joke: "Drift: the world changes and the model doesn't. The ape sits on his keyboard, unchanged since training, jaw dropped.",
        },
        {
          handle: "a-ok-drift-hoodie",
          joke: "Drift again, warmer: the ape cross-legged on a keyboard adrift on black waves, eyes wide.",
        },
        {
          handle: "a-ok-inpainting-tee",
          joke: "Inpainting: an image model fills a missing patch with a plausible guess. With his street poster torn, the ape picked up a brush and painted his own shoulder back in.",
        },
      ],
    },
  ],
};

export const AI_RESEARCHER_SHIRTS: TopicPage = {
  id: "ai-researcher-shirts",
  path: "/ai-researcher-shirts",
  name: "AI researcher t-shirts",
  linkLabel: "AI researcher shirts",
  title: "AI Researcher T-Shirts and a Hoodie · A-OK",
  description:
    "T-shirts and a hoodie for AI researchers: a transformer taken apart, long context, world models, scaling, and how little anyone sees inside a model.",
  heading: { lead: "AI researcher", accent: "t-shirts." },
  intro:
    "T-shirts and a hoodie for people who read the papers, and some who write them. Diagrams of how models are built, and jokes about how little anyone can see inside one.",
  audience: "people who read the papers",
  jokeQuestion: "Do you have to work in AI research to get them?",
  sourceTag: "ai-researcher-shirts",
  viewedEvent: "ai_researcher_shirts_viewed",
  placement: "ai_researcher_shirts",
  shareImage: {
    url: "/images/share/ai-researcher-shirts.jpg",
    width: 1200,
    height: 630,
    alt: "A-OK AI researcher shirts: tees and a hoodie about transformers, long context, world models, scaling and what goes on inside a model, each joke explained.",
  },
  groups: [
    {
      id: "how-models-are-built",
      title: "How the models are built",
      intro: "The ideas research keeps coming back to: the architecture, how much text a model can take in, and size.",
      picks: [
        {
          handle: "a-ok-transformer-unit-exploded-view-tee",
          joke: "The transformer is the architecture behind most language models today. Here the ape is taken apart for inspection, with 18 numbered guesses at what goes on inside.",
        },
        {
          handle: "mixture-of-apes-finetuned-personalities-tee",
          joke: "A mixture of experts splits a model into specialists and sends each input to a few of them. Here the experts are apes, each tuned to a different personality.",
        },
        {
          handle: "a-ok-long-context-tee",
          joke: "Long-context models are given more text than they reliably use: the start and end get read, the middle less so. The ape holds both ends of the scroll; the middle sags to the floor.",
        },
        {
          handle: "a-ok-world-model-tee",
          joke: "A world model predicts what happens next in a scene. The pixel ape steps onto ground drawn one tile ahead, and no further.",
        },
        {
          handle: "a-ok-scaled-up-tee",
          joke: "A good part of recent progress came from making models bigger. A three-frame power-up: the ape triples in size, and the cap stays the same.",
        },
        {
          handle: "a-ok-distilled-tee",
          joke: "Distillation trains a small model to match a large one's answers. A copper still boils the ape down to pocket size and bottles him, cap, headphones and stunned look intact.",
        },
      ],
    },
    {
      id: "looking-inside",
      title: "Looking inside",
      intro: "Interpretability asks how a model reaches its answers. Evaluations test what it can do. Neither is finished.",
      picks: [
        {
          handle: "a-ok-all-angles-tee",
          joke: "An evaluation tests a model from a few angles. Here: front, side and back of the ape in one graphic, and the confidence to call that a complete assessment.",
        },
        // The Operator Turnaround hoodie is off sale until its art is redrawn; restore its pick here when it is back:
        // { handle: "a-ok-operator-turnaround-hoodie", joke: "A turnaround sheet shows a character from every side. The ape, documented front, side and back, and his reasoning still nowhere in view." },
        {
          handle: "a-ok-deepfake-hoodie",
          joke: "Some evaluations ask whether anyone can tell a model's output from the real thing. The ape holds up a mask of his own face on a stick, and the two are hard to tell apart.",
        },
        {
          // In place of the Embodied tee, so that fewer than half of this page's picks are also the gift guide's.
          handle: "a-ok-voice-mode-tee",
          joke: "Interpretability opens a model up to see what is making the sound. In this service cutaway of the ape, the open mouth turns out to be the front of a red loudspeaker.",
        },
        {
          handle: "a-ok-knowledge-graph-tee",
          joke: "Interpretability maps which parts of a model connect to which. The ape's version: five cards on a wall, joined by red string, all linked, none checked.",
        },
      ],
    },
  ],
};

export const SOFTWARE_ENGINEER_SHIRTS: TopicPage = {
  id: "software-engineer-shirts",
  path: "/software-engineer-shirts",
  name: "Software engineer t-shirts",
  linkLabel: "software engineer shirts",
  title: "Software Engineer Joke T-Shirts and a Hoodie · A-OK",
  description:
    "Software engineer t-shirts about the servers, keys and versions under AI: serverless, pinned dependencies, key rotation, runtimes. Each joke explained.",
  heading: { lead: "Software engineer", accent: "t-shirts." },
  intro:
    "T-shirts and a hoodie for the people who keep the software under AI running: the servers that answer each request, the keys, the pinned versions, the keyboard. An engineer reads each one at a glance.",
  audience: "people who build and run software",
  jokeQuestion: "Do you have to be an engineer to get them?",
  sourceTag: "software-engineer-shirts",
  viewedEvent: "software_engineer_shirts_viewed",
  placement: "software_engineer_shirts",
  shareImage: {
    url: "/images/share/software-engineer-shirts.jpg",
    width: 1200,
    height: 630,
    alt: "A-OK software engineer shirts: tees and a hoodie about serverless, pinned dependencies, key rotation and runtimes, with each joke explained.",
  },
  groups: [
    {
      id: "where-the-code-runs",
      title: "Where the code runs",
      intro: "Every request lands on a machine somewhere, whatever the name of the service says.",
      picks: [
        {
          handle: "a-ok-serverless-tee",
          joke: "Serverless means you never manage a server. There still is one: the lid comes off the cloud, and the ape inside hand-cranks the box that answers your request.",
        },
        {
          handle: "a-ok-virtual-machine-tee",
          joke: "A virtual machine is a computer running inside another computer. The ape at a beige screen turns around, and so does the ape on it, again and again.",
        },
        {
          handle: "a-ok-runtime-tee",
          joke: "Runtime is where a program runs, and how long it lasts. The ape stands very still, a red wind-up key in his back.",
        },
        {
          handle: "a-ok-sovereign-tee",
          joke: "Sovereign AI means a country runs its own models on servers inside its own borders. The ape sits crowned on a throne made of one server rack.",
        },
      ],
    },
    {
      id: "keeping-it-running",
      title: "Keeping it running",
      intro: "The work after launch: keep it secure, keep it the same, keep it up.",
      picks: [
        {
          handle: "a-ok-pinned-tee",
          joke: "Pinning a dependency locks it to one version, so an update can't break the build. The ape hangs by his hood from a giant safety pin, on one version for good.",
        },
        {
          handle: "a-ok-key-rotation-tee",
          joke: "Rotating a key means swapping a secret for a new one on a schedule. In pixel art, the ape throws his arms up as the red key spins overhead, like an item in a game.",
        },
        {
          handle: "a-ok-resharded-tee",
          joke: "Resharding moves data between servers while they keep answering. The ape in a magic-trick cabinet, the middle box slid out of line, one hand still taking requests.",
        },
        {
          handle: "a-ok-cron-job-tee",
          joke: "A cron job runs on a schedule, every hour if you ask, and remembers nothing of the last run. The ape bursts out of a cuckoo clock at twelve, surprised again.",
        },
        {
          handle: "a-ok-ape-in-the-middle-tee",
          joke: "A man-in-the-middle attack sits between two parties who think they are talking to each other. Two tin-can telephones, and both strings run into the ape's headphones.",
        },
      ],
    },
    {
      id: "at-the-desk",
      title: "At the desk",
      intro: "Keys, cursors, and the one key that stops everything.",
      picks: [
        {
          handle: "a-ok-mechanical-tee",
          joke: "A mechanical keyboard switch as an exploded diagram: keycap, spring, housing, and an ape inside with his arms up.",
        },
        {
          handle: "a-ok-drag-and-drop-tee",
          joke: "Drag and drop, from the other side: a giant cursor hand lifts the ape by his hood, leaving a dashed outline where he stood.",
        },
        {
          handle: "a-ok-escape-key-hoodie",
          joke: "The escape key stops whatever is running. The ape climbs out through the top of the keycap, one red sneaker over the edge.",
        },
      ],
    },
  ],
};

/** The pages, in the order the footer and product pages list them. */
export const TOPIC_PAGES: readonly TopicPage[] = [MACHINE_LEARNING_SHIRTS, AI_RESEARCHER_SHIRTS, SOFTWARE_ENGINEER_SHIRTS];

/**
 * Every topic page in the shop, older ones first, for the "More by topic" row at the foot of each
 * (app/components/MoreByTopic.tsx). A new topic page added here is linked from all the others.
 */
export const TOPIC_LINKS: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/gift-guide", label: "gifts for people in AI" },
  { href: "/llm-shirts", label: "LLM shirts" },
  { href: "/ai-agent-shirts", label: "AI agent shirts" },
  { href: "/gifts-for-data-scientists", label: "gifts for data scientists" },
  ...TOPIC_PAGES.map((page) => ({ href: page.path, label: page.linkLabel })),
];

/** The page's search title, description, address and share card. */
export function topicPageMetadata(page: TopicPage) {
  return shareMetadata({ path: page.path, title: page.title, description: page.description, image: page.shareImage });
}

/** The page as it stands in the catalog today: products on sale with a delivery time on record, fair-made, in the page's order. */
export function topicPageSections(page: TopicPage, products: readonly SimpleProduct[] = getAllProducts()): GiftGuideSection[] {
  return sectionsFromGroups(page.groups, products);
}

export type TopicQuestion = { id: "joke" | "maker" | "sizes" | "gift"; question: string; answer: string };

/** "a, b and c" */
function listWords(words: readonly string[]): string {
  return words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** "a, b or c" */
function orWords(words: readonly string[]): string {
  return words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
}

/**
 * Who makes the garments the page's products are printed on, from the shop's maker record (MAKERS,
 * the same one the product page's "Who makes it?" reads). Every product a page shows is fair-made, so
 * each has a garment with a listed maker; one that somehow hasn't is left out rather than guessed.
 */
function makerAnswer(products: readonly SimpleProduct[], all: readonly SimpleProduct[]): string {
  const garments: GarmentKey[] = [];
  for (const product of products) {
    const garment = garmentFor(product, all);
    if (garment && MAKERS[garment] && !garments.includes(garment)) garments.push(garment);
  }
  const decorations = Array.from(new Set(garments.map((garment) => GARMENTS[garment].decoration ?? "printed")));
  const sentences = [`Each is ${orWords(decorations)} for your order on ${orWords(garments.map((garment) => `a ${GARMENTS[garment].name}`))}.`];
  // Makers listed by the same group share one sentence.
  const byGroup = new Map<string, string[]>();
  for (const garment of garments) {
    const { maker, listedBy } = MAKERS[garment]!;
    const makers = byGroup.get(listedBy) ?? [];
    if (!makers.includes(maker)) makers.push(maker);
    byGroup.set(listedBy, makers);
  }
  for (const [listedBy, makers] of Array.from(byGroup)) {
    sentences.push(`${listWords(makers)} ${makers.length > 1 ? "are each" : "is"} ${listedBy}.`);
  }
  return sentences.join(" ");
}

/** The smallest and largest size on sale across the page's products. */
function sizeAnswer(products: readonly SimpleProduct[]): string {
  const onSale = new Set(products.flatMap((product) => sizesOnSale(product)));
  const sizes = CLOTHING_SIZES.filter((size) => onSale.has(size));
  const range = sizes.length > 1 ? `from ${sizes[0]} to ${sizes.at(-1)}` : `in ${sizes[0]}`;
  const uneven = products.some((product) => sizesOnSale(product).length < sizes.length);
  return [
    `Sizes on this page run ${range}${uneven ? ", though not every piece comes in every size" : ""}.`,
    "Each product page lists the sizes on sale, with a size chart in inches and centimetres.",
  ].join(" ");
}

/** The page's questions, in the order it shows them; each answer from the shop's own records. */
export function topicPageQuestions(
  page: TopicPage,
  sections: readonly GiftGuideSection[] = topicPageSections(page),
  all: readonly SimpleProduct[] = getAllProducts()
): TopicQuestion[] {
  const products = sections.flatMap((section) => section.items.map((item) => item.product));
  return [
    {
      id: "joke",
      question: page.jokeQuestion,
      answer: `No. The jokes are written for ${page.audience}, but the line under each one says what it is about, in plain words.`,
    },
    { id: "maker", question: "Who makes them?", answer: makerAnswer(products, all) },
    { id: "sizes", question: "What sizes are there?", answer: sizeAnswer(products) },
    {
      id: "gift",
      question: "Can I send one as a gift?",
      answer: `Yes. Checkout has an optional "${GIFT_MESSAGE_LABEL}", up to ${GIFT_MESSAGE_MAX_LENGTH} characters. It goes in the box on the packing slip, which shows no prices on US orders.`,
    },
  ];
}
