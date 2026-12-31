import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getAllProducts, type SimpleProduct } from "../app/lib/catalog";
import {
  MAX_CART_PICKS,
  MAX_PRODUCT_PICKS,
  SUGGESTED_LAST,
  garmentOf,
  isPickable,
  pickGoesWith,
  pickGoesWithCart,
  seriesOf,
  toGoesWithCard,
} from "../app/lib/goes-with";
import { describeReason, pickColor } from "../app/lib/goes-with-card";
import { designOf } from "../app/lib/catalog";

const catalog = getAllProducts();
const byHandle = (handle: string) => {
  const product = catalog.find((p) => p.handle === handle);
  assert.ok(product, `${handle} is in the catalog`);
  return product;
};
const handles = (picks: Array<{ product: SimpleProduct }>) => picks.map((pick) => pick.product.handle);

// A small made-up product, for the cases the real catalog doesn't have.
let nextId = 1;
function fake(handle: string, overrides: Partial<SimpleProduct> & { colors?: string[] } = {}): SimpleProduct {
  const { colors = ["Black", "Red"], ...rest } = overrides;
  const id = nextId++;
  return {
    id: `gid://a-ok/Product/${900000 + id}`,
    handle,
    title: `A-OK ${handle} Tee`,
    description: "",
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
    priceRange: { minVariantPrice: { amount: "30.0", currencyCode: "USD" } },
    images: { edges: colors.map((color, i) => ({ node: { id: `${handle}-img-${i}`, url: `/img/${handle}-${color}.jpg`, altText: handle, color } })) },
    variants: {
      edges: colors.map((color, i) => ({
        node: {
          id: `gid://a-ok/ProductVariant/${900000 + id * 10 + i}`,
          title: color,
          price: { amount: "30.0", currencyCode: "USD" },
          availableForSale: true,
          selectedOptions: [{ name: "Color", value: color }],
        },
      })),
    },
    options: [{ name: "Color", values: colors }],
    tags: ["T-shirts", "Apes on Keys", "pixel art"],
    productType: "T-Shirts",
    availableForSale: true,
    ...rest,
  };
}

describe("goes-with picks on a product page", () => {
  it("never picks the product itself, and gives at most four picks", () => {
    for (const product of catalog) {
      const picks = pickGoesWith(product, catalog);
      assert.ok(picks.length <= MAX_PRODUCT_PICKS, `${product.handle}: ${picks.length} picks`);
      assert.ok(!handles(picks).includes(product.handle), `${product.handle} picks itself`);
    }
  });

  it("gives every product on sale at least two picks", () => {
    for (const product of catalog.filter(isPickable)) {
      assert.ok(pickGoesWith(product, catalog).length >= 2, `${product.handle} has fewer than two picks`);
    }
  });

  it("shows each design once, and only products on sale", () => {
    for (const product of catalog) {
      const picks = pickGoesWith(product, catalog);
      const designs = picks.map((pick) => designOf(pick.product));
      assert.equal(new Set(designs).size, designs.length, `${product.handle} repeats a design`);
      for (const pick of picks) assert.ok(isPickable(pick.product), `${product.handle} picks ${pick.product.handle}, not on sale`);
    }
  });

  it("is deterministic: the same picks whatever order the catalog comes in", () => {
    const reversed = [...catalog].reverse();
    const shuffled = [...catalog].sort((a, b) => (a.title.length % 7) - (b.title.length % 7) || (a.id < b.id ? 1 : -1));
    for (const product of catalog) {
      const first = handles(pickGoesWith(product, catalog));
      assert.deepEqual(handles(pickGoesWith(product, catalog)), first, product.handle);
      assert.deepEqual(handles(pickGoesWith(product, reversed)), first, product.handle);
      assert.deepEqual(handles(pickGoesWith(product, shuffled)), first, product.handle);
    }
  });

  it("puts the other edition of a series first", () => {
    const picks = pickGoesWith(byHandle("hallucination-club-2026-edition"), catalog);
    assert.equal(picks[0].product.handle, "hallucination-club-inference-error-edition");
    assert.equal(picks[0].reason.kind, "series");
    assert.equal(describeReason(picks[0].reason), "Same series");
  });

  it("puts the same design on the other garment next", () => {
    const tee = pickGoesWith(byHandle("a-ok-drift-tee"), catalog);
    assert.equal(tee[0].product.handle, "a-ok-drift-hoodie");
    assert.equal(describeReason(tee[0].reason), "Same design, as a hoodie");
    const hoodie = pickGoesWith(byHandle("a-ok-deepfake-hoodie"), catalog);
    assert.equal(hoodie[0].product.handle, "a-ok-deepfake-tee");
    assert.equal(describeReason(hoodie[0].reason), "Same design, as a tee");
  });

  it("groups designs by shared themes from their tags and titles", () => {
    // The Operator Turnaround hoodie, once the Baby Ape's theme pick, is off sale until its art is redrawn: nothing picks it.
    for (const product of catalog) {
      assert.ok(!handles(pickGoesWith(product, catalog)).includes("a-ok-operator-turnaround-hoodie"), product.handle);
    }
    const agents = pickGoesWith(byHandle("a-ok-virtual-machine-tee"), catalog);
    assert.equal(agents[0].product.handle, "a-ok-long-running-tee");
    assert.equal(describeReason(agents[0].reason), "Also AI agents");
    for (const pick of pickGoesWith(byHandle("a-ok-serverless-tee"), catalog)) {
      assert.equal(pick.reason.kind, "theme");
    }
  });

  it("puts the products suggested last after the others of the same strength, without leaving them out", () => {
    for (const handle of Array.from(SUGGESTED_LAST)) assert.ok(isPickable(byHandle(handle)), `${handle} is on sale`);
    const strength = { series: 3, "other-garment": 2, theme: 1, colour: 0, garment: -1 };
    const everyPick = new Set<string>();
    for (const product of catalog) {
      // Every match, not only the few a page shows.
      const picks = pickGoesWith(product, catalog, catalog.length);
      picks.forEach((pick, index) => {
        everyPick.add(pick.product.handle);
        if (!SUGGESTED_LAST.has(pick.product.handle)) return;
        for (const later of picks.slice(index + 1)) {
          assert.ok(
            SUGGESTED_LAST.has(later.product.handle) || strength[later.reason.kind] < strength[pick.reason.kind],
            `${product.handle}: ${pick.product.handle} comes before ${later.product.handle}`
          );
        }
      });
    }
    for (const handle of Array.from(SUGGESTED_LAST)) assert.ok(everyPick.has(handle), `${handle} is still picked`);
    // The Mechanical Tee has four other theme matches, so none of its four picks is one suggested last.
    const mechanical = handles(pickGoesWith(byHandle("a-ok-mechanical-tee"), catalog));
    assert.equal(mechanical.length, MAX_PRODUCT_PICKS);
    assert.ok(!mechanical.some((handle) => SUGGESTED_LAST.has(handle)), mechanical.join(", "));
  });

  it("ignores tags that only describe a garment, like the ape's red hoodie", () => {
    for (const product of catalog) {
      for (const pick of pickGoesWith(product, catalog)) {
        if (pick.reason.kind === "theme" && pick.reason.tag) {
          assert.doesNotMatch(pick.reason.tag, /hoodie|tee|shirt/i, `${product.handle} → ${pick.product.handle}`);
        }
      }
    }
  });

  it("uses colour and garment matches only to make up two picks", () => {
    for (const product of catalog) {
      const picks = pickGoesWith(product, catalog);
      picks.forEach((pick, index) => {
        if (pick.reason.kind === "colour" || pick.reason.kind === "garment") {
          assert.ok(index < 2, `${product.handle}: filler pick at position ${index + 1}`);
        }
      });
    }
    // The Fuzzy Spectrum sweatshirt was the Blueprint's first pick, "Also a sweatshirt", until 14 December 2026, when
    // it was archived (taken off sale) until its original art and a fair-made blank are in. The Blueprint, now the
    // only sweatshirt on sale, makes up its picks with hoodies, and no product's picks name the archived one.
    const sweatshirt = pickGoesWith(byHandle("a-ok-blueprint-sweatshirt"), catalog);
    assert.equal(sweatshirt[0].reason.kind, "garment");
    assert.equal(describeReason(sweatshirt[0].reason), "Also a hoodie");
    for (const product of catalog) {
      assert.ok(!pickGoesWith(product, catalog).some((pick) => pick.product.handle === "a-ok-fuzzy-spectrum-sweatshirt"), product.handle);
    }
  });

  it("leaves out products that are off sale, sold out, archived or for agents only", () => {
    const base = fake("base");
    const offSale = fake("off-sale", { availableForSale: false });
    const archived = fake("archived", { archived: true });
    const agentOnly = fake("agent-only", { tags: ["agent-only", "pixel art"] });
    const soldOut = fake("sold-out");
    soldOut.variants.edges.forEach((edge) => (edge.node.availableForSale = false));
    const good = fake("good");
    const other = fake("other");
    const pool = [base, offSale, archived, agentOnly, soldOut, good, other];
    assert.deepEqual(handles(pickGoesWith(base, pool)).sort(), ["good", "other"]);
    for (const product of [offSale, archived, agentOnly, soldOut]) assert.equal(isPickable(product), false, product.handle);
  });

  it("picks nothing from a catalog of one", () => {
    const only = fake("only");
    assert.deepEqual(pickGoesWith(only, [only]), []);
  });
});

describe("goes-with picks in the cart", () => {
  it("never suggests what is already in the cart, and gives at most two", () => {
    for (const product of catalog) {
      const inCart = [product, ...handles(pickGoesWith(product, catalog)).slice(0, 1).map(byHandle)];
      const picks = pickGoesWithCart(inCart, catalog);
      assert.ok(picks.length <= MAX_CART_PICKS);
      for (const item of inCart) assert.ok(!handles(picks).includes(item.handle), `${product.handle}: suggests ${item.handle}, already in the cart`);
    }
  });

  it("suggests the other garment of a design in the cart", () => {
    const picks = pickGoesWithCart([byHandle("a-ok-deepfake-tee")], catalog);
    assert.equal(picks[0].product.handle, "a-ok-deepfake-hoodie");
  });

  it("is empty for an empty cart, and deterministic", () => {
    assert.deepEqual(pickGoesWithCart([], catalog), []);
    const cart = [byHandle("a-ok-drift-tee"), byHandle("a-ok-flops-tee")];
    assert.deepEqual(handles(pickGoesWithCart(cart, catalog)), handles(pickGoesWithCart([...cart].reverse(), [...catalog].reverse())));
  });
});

describe("goes-with cards", () => {
  it("send variants for sale only to the cart, with sizes the garment comes in", () => {
    const hoodie = byHandle("a-ok-escape-key-hoodie");
    const card = toGoesWithCard(hoodie, { kind: "theme" }, { withVariants: true });
    assert.ok(!card.sizes.includes("XS"), "the Gildan hoodie has no XS");
    assert.ok(card.variants && card.variants.length > 0);
    const forSale = new Set(hoodie.variants.edges.filter((e) => e.node.availableForSale).map((e) => e.node.id));
    for (const variant of card.variants) assert.ok(forSale.has(variant.id));
    assert.equal(toGoesWithCard(hoodie, { kind: "theme" }).variants, undefined);
  });

  it("show a pick in the shopper's colour when it comes in it, else its first photo's", () => {
    const card = toGoesWithCard(byHandle("a-ok-drift-hoodie"), { kind: "series" });
    assert.equal(pickColor(card, ["Green"]), "Green");
    assert.equal(pickColor(card, ["Navy", undefined]), card.images.find((image) => image.color)?.color);
  });

  it("show a pick labelled by colour in that colour, whatever the shopper picked", () => {
    const card = toGoesWithCard(byHandle("a-ok-drift-hoodie"), { kind: "colour", colour: "White" });
    assert.ok(card.colors.includes("White") && card.colors.includes("Green"));
    assert.equal(pickColor(card, []), "White");
    assert.equal(pickColor(card, ["Green"]), "White");
    // A label colour it isn't sold in falls back as before.
    const unsold = { ...card, reason: { kind: "colour" as const, colour: "Plaid" } };
    assert.equal(pickColor(unsold, ["Green"]), "Green");
  });

  it("read the garment from the product type and the series from the title", () => {
    assert.equal(garmentOf({ productType: "T-Shirts" }), "tee");
    assert.equal(garmentOf({ productType: "Hoodies" }), "hoodie");
    assert.equal(garmentOf({ productType: "Sweatshirts" }), "sweatshirt");
    assert.equal(seriesOf({ title: "HALLUCINATION CLUB v0.0 — Inference Error Edition" }), "hallucination club");
    assert.equal(seriesOf({ title: "A-OK - This Ape Is Not Okay" }), null);
    assert.equal(seriesOf({ title: "A-OK Drift Tee" }), null);
  });
});
