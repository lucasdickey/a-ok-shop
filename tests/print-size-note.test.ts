import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getAllProducts } from "@/app/lib/catalog";
import { PRINT_SHOWN_TOO_WIDE, printSizeNote } from "@/app/lib/print-size-note";

const read = (file: string) => readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", file), "utf8");
const photos = getAllProducts().flatMap((product) => product.images.edges.map(({ node }) => node.url));

test("only the pictures on the list say that the real print is smaller, and each is still in the shop", () => {
  const noted = photos.filter((url) => printSizeNote({ url }) !== null);
  assert.deepEqual(noted.sort(), Array.from(PRINT_SHOWN_TOO_WIDE).sort());
  for (const url of noted) assert.equal(printSizeNote({ url }), "The real print is smaller than this picture shows.");
});

test("the product page shows that line under the picture it is about", () => {
  assert.match(read("app/products/[handle]/page.tsx"), /printSizeNote: printSizeNote\(node\)/);
  assert.match(
    read("app/products/[handle]/ProductPageClient.tsx"),
    /\{selectedImage\?\.printSizeNote && <p[^>]*>\{selectedImage\.printSizeNote\}<\/p>\}/,
  );
});
