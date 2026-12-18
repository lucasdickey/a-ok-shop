/*
 * Draws the card a shared product link shows: 1200×630, the product's photo, its name and
 * its price, in the site's Club Receipt look. One JPEG per product in public/images/share/,
 * and their record in app/data/share-cards.json.
 *
 *   npm run share-cards                 every product on sale, and the game's and gift guide's cards
 *   npm run share-cards -- <handle>...  just these
 *   npm run share-cards -- gift-guide   just the gift guide's card
 *   npm run share-cards -- agents       just the "Send your agent" page's card
 *   npm run share-cards -- llm-shirts   just the LLM shirts page's card
 *   npm run share-cards -- agent-shirts just the AI agent shirts page's card
 *   npm run share-cards -- data-scientists just the gifts for data scientists page's card
 *   npm run share-cards -- topic-pages  just the machine learning, AI researcher and software engineer shirts pages' cards
 *
 * Run it after adding a product or changing a price, name, first photo or the sizes on sale: until then the
 * product page shows the site-wide card, and `npm test` says which cards are out of date. A first photo
 * replaced under the same file name counts too: the record keeps a fingerprint of the photo's bytes.
 * Uses the image tools that ship inside Next.js (no extra packages). Fonts come from Google
 * Fonts, like the site's own, and are kept in node_modules/.cache/share-cards.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { ImageResponse } from "next/dist/compiled/@vercel/og/index.node.js";
import { findCatalogVariant, getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import {
  GAME_SHARE_IMAGE,
  productCardFacts,
  shareCardMadeLine,
  shareCardSizeRange,
  SHARE_CARD_SIZE,
  shareCardPath,
  type ShareCardRecord,
} from "@/app/lib/share";

// Kept on its own line so it merges beside other changes to the import above.
import { GIFT_GUIDE_SHARE_IMAGE } from "@/app/lib/share";
import { AGENTS_SHARE_IMAGE } from "@/app/lib/share";
import { LLM_SHIRTS_SHARE_IMAGE } from "@/app/lib/share";
import { AGENT_SHIRTS_SHARE_IMAGE } from "@/app/lib/share";
import { DATA_SCIENTISTS_SHARE_IMAGE } from "@/app/lib/share";
import { TOPIC_PAGES, type TopicPageId } from "@/app/lib/topic-pages";
import { readPublicPhoto, sharePhotoHash } from "@/scripts/share-photo-hash";

const require = createRequire(import.meta.url);
// Next's own image codecs (WebP in, PNG and JPEG out); the card renderer can't read WebP.
const { processBuffer } = require("next/dist/server/lib/squoosh/main.js") as {
  processBuffer: (buffer: Buffer, operations: Array<{ type: "resize"; width: number }>, encoding: "png" | "jpeg", quality: number) => Promise<Buffer>;
};

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const MANIFEST = path.join(root, "app/data/share-cards.json");
const FONT_CACHE = path.join(root, "node_modules/.cache/share-cards");

// The Club Receipt palette (tailwind.config.js).
const C = { yellow: "#F4EB4A", blue: "#3155D9", red: "#C52224", ink: "#22221E", slip: "#FFFBED", paper: "#F7F3DF" };

const FONTS = [
  { name: "Barlow Condensed", weight: 800, family: "Barlow+Condensed:wght@800" },
  { name: "Space Grotesk", weight: 500, family: "Space+Grotesk:wght@500" },
  { name: "Space Mono", weight: 400, family: "Space+Mono:wght@400" },
  { name: "Space Mono", weight: 700, family: "Space+Mono:wght@700" },
] as const;

async function loadFont(font: (typeof FONTS)[number]): Promise<ArrayBuffer> {
  mkdirSync(FONT_CACHE, { recursive: true });
  const file = path.join(FONT_CACHE, `${font.family.replace(/[^a-z0-9]+/gi, "-")}.ttf`);
  if (!existsSync(file)) {
    // Without a browser's User-Agent, Google Fonts answers with TrueType files.
    const css = await (await fetch(`https://fonts.googleapis.com/css2?family=${font.family}`)).text();
    const url = css.match(/src:\s*url\(([^)]+)\)/)?.[1];
    if (!url) throw new Error(`No font file for ${font.family}`);
    writeFileSync(file, Buffer.from(await (await fetch(url)).arrayBuffer()));
  }
  const data = readFileSync(file);
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}

/** A photo's bytes: a file in public/, or fetched when its address is a full one. */
async function photoBytes(url: string): Promise<Buffer> {
  return url.startsWith("/") ? readPublicPhoto(url) : Buffer.from(await (await fetch(url)).arrayBuffer());
}

/** A photo as a PNG data address, at a width the card can use. */
async function pngData(source: Buffer): Promise<string> {
  const png = await processBuffer(source, [{ type: "resize", width: 640 }], "png", 100);
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** A page card's photo as a PNG data address. */
const photoData = async (url: string) => pngData(await photoBytes(url));

const h = React.createElement;

/** The "Send your agent" card's photo: the March of the Agents tee. */
const AGENTS_PHOTO = "/images/products/a-ok-march-of-the-agents-tee-0.png";

/** The gift guide card's photo: the Long Context Tee, one of the guide's picks. */
const GIFT_GUIDE_PHOTO = "/images/products/a-ok-long-context-tee-black.webp";

/** The LLM shirts card's photo: the Temperature 0.0 Tee, one of the page's picks. */
const LLM_SHIRTS_PHOTO = "/images/products/a-ok-temperature-zero-tee-black.webp";

/** The AI agent shirts card's photo: the Long-Running Tee, one of the page's picks. */
const AGENT_SHIRTS_PHOTO = "/images/products/a-ok-long-running-tee-black.webp";

/** The gifts for data scientists card's photo: the Out of Distribution Tee, one of the page's picks. */
const DATA_SCIENTISTS_PHOTO = "/images/products/a-ok-out-of-distribution-tee-black.webp";

/** The topic pages' cards (app/lib/topic-pages.ts): a short line and a photo of one of each page's picks. */
const TOPIC_PAGE_CARDS: Readonly<Record<TopicPageId, { name: string; line: string; photo: string }>> = {
  "machine-learning-shirts": {
    name: "ML shirts",
    line: "Layers, loss curves, drift.",
    photo: "/images/products/a-ok-local-minimum-tee-black.webp",
  },
  "ai-researcher-shirts": {
    name: "AI researcher shirts",
    line: "Transformers, scale, what's inside.",
    photo: "/images/products/a-ok-transformer-unit-exploded-view-tee-0.webp",
  },
  "software-engineer-shirts": {
    name: "Engineer shirts",
    line: "Servers, keys, pinned versions.",
    photo: "/images/products/a-ok-serverless-tee-black.webp",
  },
};

/** Headline size by length, so short names fill the space and long ones still fit in three lines. */
function headlineSize(name: string): number {
  const longestWord = Math.max(...name.split(/\s+/).map((word) => word.length));
  const bySize = name.length <= 10 ? 138 : name.length <= 16 ? 118 : name.length <= 24 ? 100 : 84;
  // Barlow Condensed 800 caps run about 0.5 em wide; keep the longest word inside 600 px.
  return Math.min(bySize, Math.floor(600 / (longestWord * 0.5)));
}

type CardSpec = {
  kind: string;
  name: string;
  line?: string;
  slipTop: [string, string];
  slipBottom: string;
  big: string;
  photo: string;
  /** "contain" shows the whole photo; "cover" fills the frame. */
  fit?: "contain" | "cover";
};

function card(spec: CardSpec) {
  const mono = { fontFamily: "Space Mono", fontSize: 19, letterSpacing: 1.2, textTransform: "uppercase" as const };
  return h(
    "div",
    { style: { display: "flex", width: "100%", height: "100%", background: C.blue, padding: 18 } },
    h(
      "div",
      { style: { display: "flex", flexDirection: "column", width: "100%", height: "100%", background: C.yellow, border: `3px solid ${C.ink}` } },
      // Body: words on the left, photo on the right.
      h(
        "div",
        { style: { display: "flex", flex: 1, padding: "40px 40px 30px 52px" } },
        h(
          "div",
          { style: { display: "flex", flexDirection: "column", flex: 1, paddingRight: 30 } },
          h(
            "div",
            { style: { display: "flex", alignItems: "center", ...mono, color: C.ink } },
            h("div", { style: { width: 14, height: 14, borderRadius: 7, background: C.red, marginRight: 14 } }),
            `Apes On Keys / ${spec.kind}`
          ),
          h(
            "div",
            {
              style: {
                display: "flex",
                flexDirection: "column",
                justifyContent: "center",
                flex: 1,
                fontFamily: "Barlow Condensed",
                fontSize: headlineSize(spec.name),
                lineHeight: 0.92,
                textTransform: "uppercase",
                color: C.ink,
              },
            },
            h("div", { style: { display: "flex" } }, spec.name),
            spec.line
              ? h("div", { style: { display: "flex", marginTop: 14, fontFamily: "Space Grotesk", fontSize: 32, lineHeight: 1.2, textTransform: "none", color: C.red } }, spec.line)
              : null
          ),
          // The receipt slip.
          h(
            "div",
            { style: { display: "flex", flexDirection: "column", width: 560, background: C.slip, border: `3px solid ${C.ink}`, boxShadow: `8px 8px 0 ${C.ink}`, padding: "18px 24px 16px" } },
            h(
              "div",
              { style: { display: "flex", justifyContent: "space-between", ...mono, fontSize: 17, color: C.ink, paddingBottom: 10, borderBottom: `2px dashed ${C.ink}` } },
              h("div", { style: { display: "flex" } }, spec.slipTop[0]),
              h("div", { style: { display: "flex" } }, spec.slipTop[1])
            ),
            h(
              "div",
              { style: { display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginTop: 8 } },
              h("div", { style: { display: "flex", ...mono, fontSize: 17, color: C.ink, marginBottom: 10 } }, spec.slipBottom),
              h("div", { style: { display: "flex", fontFamily: "Barlow Condensed", fontSize: 76, lineHeight: 1, color: C.ink } }, spec.big)
            )
          )
        ),
        // The photo, framed like the site's ticket.
        h(
          "div",
          { style: { display: "flex", width: 420, height: 480, background: C.slip, border: `3px solid ${C.ink}`, borderRadius: 28, boxShadow: `8px 8px 0 ${C.ink}`, overflow: "hidden" } },
          h("img", { src: spec.photo, width: 414, height: 474, style: { width: 414, height: 474, objectFit: spec.fit ?? "contain" } })
        )
      ),
      // The ticker band.
      h(
        "div",
        { style: { display: "flex", justifyContent: "space-between", alignItems: "center", height: 54, background: C.red, borderTop: `3px solid ${C.ink}`, padding: "0 46px", ...mono, fontSize: 18, color: C.paper } },
        h("div", { style: { display: "flex" } }, "Confidence: high"),
        h("div", { style: { display: "flex" } }, "/"),
        h("div", { style: { display: "flex" } }, "Outfit: A–OK"),
        h("div", { style: { display: "flex" } }, "/"),
        h("div", { style: { display: "flex", fontWeight: 700 } }, "a-ok.ai")
      )
    )
  );
}

async function main() {
  const args = process.argv.slice(2);
  const giftGuideOnly = args.length === 1 && args[0] === "gift-guide";
  const agentsOnly = args.length === 1 && args[0] === "agents";
  const llmShirtsOnly = args.length === 1 && args[0] === "llm-shirts";
  const agentShirtsOnly = args.length === 1 && args[0] === "agent-shirts";
  const dataScientistsOnly = args.length === 1 && args[0] === "data-scientists";
  const topicPagesOnly = args.length === 1 && args[0] === "topic-pages";
  const pageOnly = giftGuideOnly || agentsOnly || llmShirtsOnly || agentShirtsOnly || dataScientistsOnly || topicPagesOnly;
  const wanted = pageOnly ? [] : args;
  const products = pageOnly ? [] : getAllProducts().filter((p) => wanted.length === 0 || wanted.includes(p.handle));
  if (wanted.length > 0 && products.length !== wanted.length) {
    throw new Error(`Not on sale or not found: ${wanted.filter((w) => !products.some((p) => p.handle === w)).join(", ")}`);
  }
  const fonts = await Promise.all(FONTS.map(async (font) => ({ name: font.name, weight: font.weight, style: "normal" as const, data: await loadFont(font) })));
  const manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : { cards: {} };
  const cards: Record<string, ShareCardRecord> = manifest.cards ?? {};
  mkdirSync(path.join(root, "public/images/share"), { recursive: true });

  const draw = async (spec: CardSpec, file: string) => {
    const image = new ImageResponse(card(spec), { ...SHARE_CARD_SIZE, fonts });
    const jpeg = await processBuffer(Buffer.from(await image.arrayBuffer()), [], "jpeg", 84);
    writeFileSync(path.join(root, "public", file), jpeg);
    return jpeg;
  };

  if (wanted.length === 0 && !giftGuideOnly && !llmShirtsOnly && !agentShirtsOnly && !dataScientistsOnly && !topicPagesOnly) {
    // The "Send your agent" page's card (app/agents): no price, so it never needs redrawing for one.
    await draw(
      {
        kind: "For AI agents",
        name: "Send your agent",
        line: "Copy one prompt. You pay.",
        slipTop: ["It opens checkout", "a-ok.ai/agents"],
        slipBottom: "Printed when you order",
        big: "A–OK",
        photo: await photoData(AGENTS_PHOTO),
      },
      AGENTS_SHARE_IMAGE.url
    );
    console.log(`${AGENTS_SHARE_IMAGE.url}  the agents page`);
  }

  if (wanted.length === 0 && !agentsOnly && !llmShirtsOnly && !agentShirtsOnly && !dataScientistsOnly && !topicPagesOnly) {
    // The gift guide's card (app/gift-guide): no price, so it never needs redrawing for one.
    await draw(
      {
        kind: "Gift guide",
        name: "Gift guide",
        line: "For someone who works in AI. Each joke explained.",
        slipTop: ["Printed when you order", "a-ok.ai/gift-guide"],
        slipBottom: "Grouped by who they suit",
        big: "A–OK",
        photo: await photoData(GIFT_GUIDE_PHOTO),
      },
      GIFT_GUIDE_SHARE_IMAGE.url
    );
    console.log(`${GIFT_GUIDE_SHARE_IMAGE.url}  the gift guide`);
  }

  if (wanted.length === 0 && !agentsOnly && !giftGuideOnly && !agentShirtsOnly && !dataScientistsOnly && !topicPagesOnly) {
    // The LLM shirts page's card (app/llm-shirts): no price, so it never needs redrawing for one.
    await draw(
      {
        kind: "LLM shirts",
        name: "LLM shirts",
        line: "Tees about how language models work and fail.",
        slipTop: ["Printed when you order", "a-ok.ai/llm-shirts"],
        slipBottom: "Each joke explained",
        big: "A–OK",
        photo: await photoData(LLM_SHIRTS_PHOTO),
      },
      LLM_SHIRTS_SHARE_IMAGE.url
    );
    console.log(`${LLM_SHIRTS_SHARE_IMAGE.url}  the LLM shirts page`);
  }

  if (wanted.length === 0 && !agentsOnly && !giftGuideOnly && !llmShirtsOnly && !dataScientistsOnly && !topicPagesOnly) {
    // The AI agent shirts page's card (app/ai-agent-shirts): no price, so it never needs redrawing for one.
    await draw(
      {
        kind: "AI agent shirts",
        name: "AI agent shirts",
        line: "For people who build agents.",
        slipTop: ["Printed to order", "a-ok.ai/ai-agent-shirts"],
        slipBottom: "Each joke explained",
        big: "A–OK",
        photo: await photoData(AGENT_SHIRTS_PHOTO),
      },
      AGENT_SHIRTS_SHARE_IMAGE.url
    );
    console.log(`${AGENT_SHIRTS_SHARE_IMAGE.url}  the AI agent shirts page`);
  }

  if (wanted.length === 0 && !agentsOnly && !giftGuideOnly && !llmShirtsOnly && !agentShirtsOnly && !topicPagesOnly) {
    // The gifts for data scientists page's card (app/gifts-for-data-scientists): no price, so it never needs redrawing for one.
    await draw(
      {
        kind: "Gifts for data scientists",
        name: "For data scientists",
        line: "Drift, missing values, loss curves.",
        slipTop: ["Printed to order", "Tees and a hoodie"],
        slipBottom: "Each joke explained",
        big: "A–OK",
        photo: await photoData(DATA_SCIENTISTS_PHOTO),
      },
      DATA_SCIENTISTS_SHARE_IMAGE.url
    );
    console.log(`${DATA_SCIENTISTS_SHARE_IMAGE.url}  the gifts for data scientists page`);
  }

  if (wanted.length === 0 && (!pageOnly || topicPagesOnly)) {
    // The topic pages' cards (app/lib/topic-pages.ts): no price, so they never need redrawing for one.
    for (const page of TOPIC_PAGES) {
      const spec = TOPIC_PAGE_CARDS[page.id];
      await draw(
        {
          kind: page.name,
          name: spec.name,
          line: spec.line,
          slipTop: ["Printed to order", "Tees and a hoodie"],
          slipBottom: "Each joke explained",
          big: "A–OK",
          photo: await photoData(spec.photo),
        },
        page.shareImage.url
      );
      console.log(`${page.shareImage.url}  the ${page.name} page`);
    }
  }

  if (wanted.length === 0 && !pageOnly) {
    // The game's card: its prize is the 25% code the game gives on a win (app/api/discount).
    await draw(
      {
        kind: "Game",
        name: "Run, Human, Run!",
        line: "Collect the credits. Dodge the apes.",
        slipTop: ["Win the game", "Humans only"],
        slipBottom: "Prize",
        big: "25% off",
        photo: await photoData("/images/a-ok-8bit-retro.png"),
        fit: "cover",
      },
      GAME_SHARE_IMAGE.url
    );
    console.log(`${GAME_SHARE_IMAGE.url}  the game`);
  }

  for (const product of products) {
    const facts = productCardFacts(product);
    if (!facts.photo) {
      console.warn(`skip ${product.handle}: no photo`);
      continue;
    }
    const file = shareCardPath(product.handle);
    const placement = findCatalogVariant(product.variants.edges[0]?.node.id ?? "")?.product.printful?.placement;
    const sizes = shareCardSizeRange(product);
    // The record keeps a fingerprint of the very bytes drawn, so a photo replaced under the same name shows up.
    const source = await photoBytes(facts.photo);
    const jpeg = await draw(
      {
        kind: facts.kind,
        name: facts.name,
        line: facts.line,
        slipTop: [shareCardMadeLine(placement), sizes],
        slipBottom: `1 × ${facts.kind}`,
        big: facts.price,
        photo: await pngData(source),
      },
      file
    );
    cards[product.handle] = {
      file,
      ...SHARE_CARD_SIZE,
      name: facts.name,
      line: facts.line,
      price: facts.price,
      photo: facts.photo,
      photoHash: sharePhotoHash(source),
      sizes,
    };
    console.log(`${file}  ${Math.round(jpeg.length / 1024)} KB  ${facts.name}, ${facts.price}`);
  }

  const sorted = Object.fromEntries(Object.keys(cards).sort().map((key) => [key, cards[key]]));
  writeFileSync(MANIFEST, `${JSON.stringify({ cards: sorted }, null, 2)}\n`);
  const onSale = new Set(getAllProducts().map((p) => p.handle));
  const extra = Object.keys(sorted).filter((handle) => !onSale.has(handle));
  if (extra.length > 0) console.log(`Cards for products no longer on sale (left in place): ${extra.join(", ")}`);
}

main().then(
  () => process.exit(0), // Next's codecs keep worker threads open.
  (error) => {
    console.error(error);
    process.exit(1);
  }
);
