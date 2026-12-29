import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getAllProducts, heldBackPhotos } from "@/app/lib/catalog";
import { PRINT_SHOWN_TOO_WIDE, printSizeNote } from "@/app/lib/print-size-note";

const read = (file: string) => readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", file), "utf8");
/** Where Baby Ape's file goes on the shirt, from its Printful record in the catalog. */
function babyApePosition(): { width: number; area_width: number } {
  const catalog = JSON.parse(read("product-catalog.json"));
  const { node } = catalog.products.edges.find(
    (edge: { node: { handle: string } }) => edge.node.handle === "a-ok-baby-ape-little-operator",
  );
  return node.printful.libraryFile.position;
}
const photos = getAllProducts().flatMap((product) => product.images.edges.map(({ node }) => node.url));

test("only the pictures on the list say that the real print is smaller, and the shop holds all of them back today", () => {
  const noted = (urls: string[]) => urls.filter((url) => printSizeNote({ url }) !== null).sort();
  assert.deepEqual(noted(photos), [], "no picture on sale carries the line");
  assert.deepEqual(noted(heldBackPhotos().map(({ url }) => url)), Array.from(PRINT_SHOWN_TOO_WIDE.keys()).sort());
});

test("each says how wide the print really is: March 10 inches, Hallucination Club 8.4, Baby Ape no more than its file", () => {
  const note = (width: string) => `The real print is smaller than this picture shows: ${width}.`;
  for (const url of Array.from(PRINT_SHOWN_TOO_WIDE.keys())) {
    const width = url.includes("march-of-the-agents")
      ? "about 10 inches wide"
      : url.includes("hallucination-club")
        ? "about 8.4 inches wide"
        : "about 7.2 inches wide at most";
    assert.equal(printSizeNote({ url }), note(width), url);
  }
  // Baby Ape's order places its whole file on Printful's 12-inch area, so its art can't be wider than this.
  const { width, area_width } = babyApePosition();
  assert.equal(((width / area_width) * 12).toFixed(1), "7.2");
});

test("the product page shows that line under the picture it is about", () => {
  assert.match(read("app/products/[handle]/page.tsx"), /printSizeNote: printSizeNote\(node\)/);
  assert.match(
    read("app/products/[handle]/ProductPageClient.tsx"),
    /\{selectedImage\?\.printSizeNote && <p[^>]*>\{selectedImage\.printSizeNote\}<\/p>\}/,
  );
});
