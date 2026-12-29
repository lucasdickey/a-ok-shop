import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import { GET as acpCatalog } from "@/app/api/acp/catalog/route";
import { GET as catalogOne } from "@/app/api/catalog/[handle]/route";
import { GET as catalogList } from "@/app/api/catalog/route";
import { GET as mppCatalog } from "@/app/api/mpp/catalog/route";
import { GET as storefront } from "@/app/api/storefront/route";
import { buildHomeMarkdown, buildLlmsTxt, buildProductMarkdown, buildTerminalCatalog } from "@/app/lib/agent-docs";
import { buildAgentsGuide } from "@/app/lib/agents-page";
import { AI_PHOTO_RULE, aiPhotoCaption } from "@/app/lib/ai-photo";
import { getAllProducts } from "@/app/lib/catalog";
import { generateProductFeed } from "@/app/lib/product-feed";
import { absoluteUrl } from "@/app/lib/site";

/*
 * The shop's pages say which pictures are AI-made; what AI agents read has to say the same, or an agent shows a buyer
 * such a picture and can't pass it on. Everything is compared with aiPhotoCaption (app/lib/ai-photo.ts), the words
 * under the picture on its product page, which tests/misread-page-facts.test.ts checks against each picture's file.
 */

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const products = getAllProducts();
const photos = products.flatMap((product) => product.images.edges.map(({ node }) => ({ handle: product.handle, ...node })));
/** What the product page says under each picture, by its full address. */
const captionOf = new Map(photos.map((photo) => [absoluteUrl(photo.url), aiPhotoCaption(photo)]));

/** The caption an agent gives a picture by following AI_PHOTO_RULE to the letter, read out of the rule itself. */
function captionByRule(description: string): string | null {
  const parts = AI_PHOTO_RULE.match(/says "([^"]+)", it's an "([^"]+)" When it ends "([^"]+)" or "([^"]+)", it's an "([^"]+)"/);
  assert.ok(parts, AI_PHOTO_RULE);
  const [, says, garment, end, otherEnd, person] = parts;
  if (description.endsWith(end) || description.endsWith(otherEnd)) return person;
  return description.includes(says) ? garment : null;
}

test("an agent that follows the rule's words says of every picture just what the product page says under it", () => {
  for (const photo of photos) {
    assert.equal(captionByRule(photo.altText ?? ""), aiPhotoCaption(photo), `${photo.handle}: ${photo.altText}`);
  }
  // The shop shows garments alone and pictures it says nothing about; it holds back the pictures of a made-up person.
  assert.deepEqual(new Set(captionOf.values()), new Set(["AI-made picture.", null]));
  // The words such a picture carries in the catalog, for when one is on sale again: both endings the rule names.
  for (const altText of ["Red Tee, worn by a model", "Red Tee, all-over print, front on a model"]) {
    assert.equal(aiPhotoCaption({ altText }), "AI-made picture. The person isn't real.", altText);
    assert.equal(captionByRule(altText), aiPhotoCaption({ altText }), altText);
  }
});

test("the agents' guide, llms.txt and the home page's copy give the rule, and each product's copy the descriptions it reads", () => {
  for (const [name, text] of Object.entries({
    "agents.md": buildAgentsGuide(new Date("2026-12-24T12:00:00Z")),
    "llms.txt": buildLlmsTxt(),
    "index.md": buildHomeMarkdown(),
  })) {
    assert.equal(text.split(AI_PHOTO_RULE).length - 1, 1, name);
  }
  for (const photo of photos.filter((photo) => aiPhotoCaption(photo))) {
    assert.ok(buildProductMarkdown(photo.handle)!.includes(`![${photo.altText}](${absoluteUrl(photo.url)})`), photo.url);
  }
});

test("the terminal's catalog, which shows no picture, says the product pages mark theirs", () => {
  assert.match(
    buildTerminalCatalog().replace(/\s+/g, " "),
    /Some product pictures there are AI-made; the product's page says "AI-made picture\." under those\./
  );
});

test("the JSON product feed, which describes no picture, notes each AI-made one it links and no other", async () => {
  let noted = 0;
  for (const item of await generateProductFeed()) {
    const linked = new Set([item.image_link, ...(item.additional_image_link?.split(",") ?? [])]);
    const expected = Array.from(linked).flatMap((image) => (captionOf.get(image) ? [{ image, note: captionOf.get(image) }] : []));
    assert.deepEqual(item.ai_made_images ?? [], expected, item.id);
    noted += expected.length;
  }
  assert.ok(noted > 0);
});

test("the JSON product feed links each picture once, a photo the product shows twice included", async () => {
  for (const item of await generateProductFeed()) {
    const linked = [item.image_link, ...(item.additional_image_link?.split(",") ?? [])];
    assert.equal(new Set(linked).size, linked.length, `${item.id} links a picture twice`);
    // The repeat is all that goes: every picture among the product's first ten is still linked.
    const shown = products.find(({ handle }) => handle === item.id)!.images.edges.slice(0, 10).map(({ node }) => absoluteUrl(node.url));
    assert.deepEqual(new Set(linked), new Set(shown), item.id);
  }
});

test("the in-browser tools give each picture's note beside it", async () => {
  type Picture = { image: string | null; imageNote: string | null };
  type Item = Picture & { handle: string; colors: Picture[] };
  const { products: listed, unlisted } = (await (await storefront()).json()) as { products: Item[]; unlisted: Item[] };
  let noted = 0;
  for (const item of [...listed, ...unlisted]) {
    for (const { image, imageNote } of [item, ...item.colors]) {
      assert.equal(imageNote, image && captionOf.get(absoluteUrl(image)), `${item.handle}: ${image}`);
      if (imageNote) noted += 1;
    }
  }
  assert.ok(noted > 0);
  const tools = readFileSync(path.join(root, "app/components/WebMcpTools.tsx"), "utf8");
  assert.match(tools, /photo: absolute\(c\.image\),\s+photo_note: c\.imageNote,/);
  assert.match(tools, /photo: absolute\(product\.image\),\s+photo_note: product\.imageNote,/);
});

test("the catalog lists that llms.txt names give every picture the description the rule reads", async () => {
  type Described = { url: string; altText?: string | null };
  const read = async (response: Promise<Response>) => (await response).json();
  const request = (address: string) => new NextRequest(`https://a-ok.ai${address}`);
  const lists: Record<string, Described[]> = {
    "/api/catalog": (await read(catalogList(request("/api/catalog")))).products.flatMap(
      (product: { images: { edges: Array<{ node: Described }> } }) => product.images.edges.map(({ node }) => node)
    ),
    "/api/acp/catalog": (await read(acpCatalog(request("/api/acp/catalog")))).catalog.products.flatMap(
      (product: { media: Described[] }) => product.media
    ),
    "/api/mpp/catalog": (await read(mppCatalog(request("/api/mpp/catalog")))).products.flatMap(
      (product: { images: Described[] }) => product.images
    ),
  };
  for (const [name, pictures] of Object.entries(lists)) {
    const made = pictures.filter((picture) => captionOf.get(absoluteUrl(picture.url)));
    assert.ok(made.length > 0, name);
    for (const picture of made) {
      assert.equal(captionByRule(picture.altText ?? ""), captionOf.get(absoluteUrl(picture.url)), `${name}: ${picture.url}`);
    }
  }
});

test("each of those lists names a product's AI-made pictures, as the JSON feed does, and no other picture", async () => {
  type Picture = { url: string; altText?: string | null };
  type Listed = { handle: string; ai_made_images?: Array<{ image: string; note: string }> };
  const read = async (response: Promise<Response>) => (await response).json();
  const request = (address: string) => new NextRequest(`https://a-ok.ai${address}`);
  const nodes = (product: { images: { edges: Array<{ node: Picture }> } }) => product.images.edges.map(({ node }) => node);

  const catalog = (await read(catalogList(request("/api/catalog")))).products;
  const single = await Promise.all(
    catalog.map(async ({ handle }: Listed) => (await read(catalogOne(request(`/api/catalog/${handle}`), { params: Promise.resolve({ handle }) }))).product)
  );
  const lists: Array<[name: string, listed: Listed[], pictures: Picture[][]]> = [
    ["/api/catalog", catalog, catalog.map(nodes)],
    ["/api/catalog/<handle>", single, single.map(nodes)],
  ];
  const acp = (await read(acpCatalog(request("/api/acp/catalog")))).catalog.products;
  lists.push(["/api/acp/catalog", acp, acp.map((product: { media: Picture[] }) => product.media)]);
  const mpp = (await read(mppCatalog(request("/api/mpp/catalog")))).products;
  lists.push(["/api/mpp/catalog", mpp, mpp.map((product: { images: Picture[] }) => product.images)]);

  for (const [name, listed, pictures] of lists) {
    let noted = 0;
    listed.forEach((product, i) => {
      // By the same address as in the list, each picture once: All Angles shows one photo twice.
      const addresses = Array.from(new Set(pictures[i].map(({ url }) => url)));
      const expected = addresses.flatMap((image) => {
        const note = captionOf.get(absoluteUrl(image));
        return note ? [{ image, note }] : [];
      });
      assert.deepEqual(product.ai_made_images, expected.length > 0 ? expected : undefined, `${name}: ${product.handle}`);
      noted += expected.length;
    });
    assert.ok(noted > 0, name);
  }
});
