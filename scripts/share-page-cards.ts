/*
 * The share cards of the shop's own pages (the gift guide, the agents page, the topic pages, the
 * game): what each one draws, its words and its photo. scripts/generate-share-cards.ts draws them
 * from this list and keeps a record of each in app/data/share-cards.json, under "pages", with a
 * fingerprint of the photo's bytes (scripts/share-photo-hash.ts). The shop test compares the two,
 * so a photo replaced under the same file name, or a page renamed, fails it until the card is redrawn.
 *
 * Node only, like the fingerprint: it runs in the card script and the tests, never per request.
 */
import shareCards from "@/app/data/share-cards.json";
import {
  AGENT_SHIRTS_SHARE_IMAGE,
  AGENTS_SHARE_IMAGE,
  DATA_SCIENTISTS_SHARE_IMAGE,
  GAME_SHARE_IMAGE,
  GIFT_GUIDE_SHARE_IMAGE,
  LLM_SHIRTS_SHARE_IMAGE,
} from "@/app/lib/share";
import { TOPIC_PAGES, type TopicPageId } from "@/app/lib/topic-pages";
import { readPublicPhoto, sharePhotoChanged } from "@/scripts/share-photo-hash";

/** Everything a page card shows in words, and how its photo sits in the frame. */
export type PageCardWords = {
  /** The top line, after "Apes On Keys / ". */
  kind: string;
  /** The headline. */
  name: string;
  line: string;
  slipTop: [string, string];
  slipBottom: string;
  big: string;
  /** "contain" shows the whole photo; "cover" fills the frame. */
  fit: "contain" | "cover";
  /** The part of the photo to draw, when the whole garment leaves its print too small to read on a phone. */
  crop?: PhotoCrop;
};

/** A part of a photo, as shares (0 to 1) of its width and height. */
export type PhotoCrop = { left: number; top: number; width: number; height: number };

export type PageCard = PageCardWords & {
  /** The card's key in the record, and the word that draws it alone: `npm run share-cards -- <id>`. */
  id: string;
  /** A word that draws a set of cards together, such as topic-pages. */
  group?: string;
  /** Where the drawn card is served, as the page's tags give it. */
  file: string;
  /** The photo drawn on it, from public/. */
  photo: string;
};

/** A drawn page card, as it was drawn. */
export type PageCardRecord = PageCardWords & { file: string; photo: string; photoHash: string };

/** The topic pages' cards (app/lib/topic-pages.ts): a short line and a photo of one of each page's picks. */
const TOPIC_PAGE_CARDS: Readonly<Record<TopicPageId, { name: string; line: string; photo: string }>> = {
  "machine-learning-shirts": {
    name: "ML shirts",
    line: "Layers, loss curves, drift.",
    photo: "/images/products/a-ok-local-minimum-tee-black-alone.webp",
  },
  "ai-researcher-shirts": {
    name: "AI researcher shirts",
    line: "Transformers, scale, what's inside.",
    photo: "/images/products/a-ok-transformer-unit-exploded-view-tee-0.webp",
  },
  "software-engineer-shirts": {
    name: "Engineer shirts",
    line: "Servers, keys, runtimes.",
    photo: "/images/products/a-ok-mechanical-tee-blue-alone.webp",
  },
};

/** Every page card, in the order the script draws them. None shows a price, so a price change never dates one. */
export const PAGE_CARDS: readonly PageCard[] = [
  {
    // app/agents; the photo is the Virtual Machine tee: the ape at a computer.
    id: "agents",
    file: AGENTS_SHARE_IMAGE.url,
    kind: "For AI agents",
    name: "Send your agent",
    line: "Copy one prompt. You pay.",
    slipTop: ["It opens checkout", "a-ok.ai/agents"],
    slipBottom: "Printed when you order",
    big: "A–OK",
    photo: "/images/products/a-ok-virtual-machine-tee-white-alone.webp",
    fit: "contain",
  },
  {
    // app/gift-guide; the photo is the Long Context Tee, one of the guide's picks.
    id: "gift-guide",
    file: GIFT_GUIDE_SHARE_IMAGE.url,
    kind: "Gift guide",
    name: "Gift guide",
    line: "For someone who works in AI. Each joke explained.",
    slipTop: ["Printed when you order", "a-ok.ai/gift-guide"],
    slipBottom: "Grouped by who they suit",
    big: "A–OK",
    photo: "/images/products/a-ok-long-context-tee-black-alone.webp",
    fit: "contain",
  },
  {
    // app/llm-shirts; the photo is the Temperature 0.0 Tee, one of the page's picks.
    id: "llm-shirts",
    file: LLM_SHIRTS_SHARE_IMAGE.url,
    kind: "LLM shirts",
    name: "LLM shirts",
    line: "Tees about how language models work and fail.",
    slipTop: ["Printed when you order", "a-ok.ai/llm-shirts"],
    slipBottom: "Each joke explained",
    big: "A–OK",
    photo: "/images/products/a-ok-temperature-zero-tee-black-alone.webp",
    fit: "contain",
  },
  {
    // app/ai-agent-shirts; the photo is the Escape Key Hoodie, one of the page's picks, cropped to its print.
    id: "agent-shirts",
    // The file itself, without the "?v=" its address carries.
    file: AGENT_SHIRTS_SHARE_IMAGE.url.split("?")[0],
    kind: "AI agent shirts",
    name: "AI agent shirts",
    line: "For people who build agents.",
    slipTop: ["Printed to order", "a-ok.ai/ai-agent-shirts"],
    slipBottom: "Each joke explained",
    big: "A–OK",
    photo: "/images/products/a-ok-escape-key-hoodie-black-alone.webp",
    fit: "cover",
    crop: { left: 0.15, top: 0.11, width: 0.7, height: 0.65 },
  },
  {
    // app/gifts-for-data-scientists; the photo is the Out of Distribution Tee, one of the page's picks.
    id: "data-scientists",
    file: DATA_SCIENTISTS_SHARE_IMAGE.url,
    kind: "Gifts for data scientists",
    name: "For data scientists",
    line: "Drift, missing values, loss curves.",
    slipTop: ["Printed to order", "Tees and a hoodie"],
    slipBottom: "Each joke explained",
    big: "A–OK",
    photo: "/images/products/a-ok-out-of-distribution-tee-black-alone.webp",
    fit: "contain",
  },
  ...TOPIC_PAGES.map(
    (page): PageCard => ({
      id: page.id,
      group: "topic-pages",
      file: page.shareImage.url,
      kind: page.name,
      name: TOPIC_PAGE_CARDS[page.id].name,
      line: TOPIC_PAGE_CARDS[page.id].line,
      slipTop: ["Printed to order", "Tees and a hoodie"],
      slipBottom: "Each joke explained",
      big: "A–OK",
      photo: TOPIC_PAGE_CARDS[page.id].photo,
      fit: "contain",
    })
  ),
  {
    // The game's card: its prize is the 25% code the game gives on a win (app/api/discount).
    id: "game",
    file: GAME_SHARE_IMAGE.url,
    kind: "Game",
    name: "Run, Human, Run!",
    line: "Collect the credits. Dodge the apes.",
    slipTop: ["Win the game", "Humans only"],
    slipBottom: "Prize",
    big: "25% off",
    photo: "/images/a-ok-8bit-retro.png",
    fit: "cover",
  },
];

/** The words part of a card or record, in one fixed order, for comparing. */
function wordsOf(card: PageCardWords): PageCardWords {
  const { kind, name, line, slipTop, slipBottom, big, fit, crop } = card;
  return { kind, name, line, slipTop: [slipTop[0], slipTop[1]], slipBottom, big, fit, ...(crop && { crop }) };
}

/** What the record keeps of a card just drawn from these photo bytes. */
export function pageCardRecord(card: PageCard, photoHash: string): PageCardRecord {
  return { file: card.file, photo: card.photo, photoHash, ...wordsOf(card) };
}

/**
 * The page cards' records, by id, as the card script last wrote them. JSON reads the slip's two
 * lines as a list rather than a pair; a record of any other shape only fails pageCardChanged's comparison.
 */
export const PAGE_CARD_RECORDS: Readonly<Record<string, PageCardRecord>> =
  (shareCards as unknown as { pages?: Record<string, PageCardRecord> }).pages ?? {};

/**
 * True when the card's record is missing, or the card was drawn with other words, another photo
 * path or file, or other photo bytes than the photo file holds now. `read` is for tests.
 */
export function pageCardChanged(card: PageCard, record: PageCardRecord | undefined, read: (url: string) => Uint8Array = readPublicPhoto): boolean {
  if (!record || record.file !== card.file || record.photo !== card.photo) return true;
  if (JSON.stringify(wordsOf(record)) !== JSON.stringify(wordsOf(card))) return true;
  return sharePhotoChanged(record, read);
}
