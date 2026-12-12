import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { withDetailsHeading } from "@/app/lib/description-heading";

/*
 * Google's AI answer titled a-ok.ai's Temperature 0.0 tee page "A": it quoted the details list as a
 * passage starting at the bold sign-off's last word, "A-OK.". The product page now puts a hidden
 * heading naming the product just before that list.
 */

type Node = { handle: string; title: string; descriptionHtml?: string };
const catalog = JSON.parse(readFileSync(path.join(process.cwd(), "product-catalog.json"), "utf8"));
const products: Node[] = catalog.products.edges.map((edge: { node: Node }) => edge.node);

test("the Temperature 0.0 tee's details list opens with a heading naming the product", () => {
  const tee = products.find((p) => p.handle === "a-ok-temperature-zero-tee");
  assert.ok(tee?.descriptionHtml);
  const html = withDetailsHeading(tee.descriptionHtml, tee.title);
  assert.match(
    html,
    /<strong>Deterministic output\. Same ape\. A-OK\.<\/strong><\/p><h4 class="sr-only">A-OK Temperature 0\.0 Tee: the details<\/h4><ul>/,
  );
});

test("every product with a details list gets exactly one heading, right before its first list", () => {
  let withList = 0;
  for (const product of products) {
    const html = product.descriptionHtml ?? "";
    const out = withDetailsHeading(html, product.title);
    if (!/<ul[\s>]/i.test(html)) {
      assert.equal(out, html, `${product.handle}: no list, so nothing should change`);
      continue;
    }
    withList += 1;
    assert.equal(out.match(/<h4 class="sr-only">/g)?.length, 1, product.handle);
    assert.match(out, /<\/h4><ul[\s>]/i, product.handle);
    assert.equal(out.replace(/<h4 class="sr-only">.*?<\/h4>/, ""), html, `${product.handle}: copy unchanged`);
    assert.doesNotMatch(out, /<h1/i, `${product.handle}: the product name stays the only h1`);
  }
  assert.ok(withList >= 40, `expected most products to have a details list, found ${withList}`);
});

test("the product name is escaped, and an empty name adds nothing", () => {
  assert.equal(
    withDetailsHeading("<p>Hi</p><ul><li>x</li></ul>", 'Tee <b>"&"</b>'),
    '<p>Hi</p><h4 class="sr-only">Tee &lt;b&gt;&quot;&amp;&quot;&lt;/b&gt;: the details</h4><ul><li>x</li></ul>',
  );
  assert.equal(withDetailsHeading("<ul><li>x</li></ul>", "  "), "<ul><li>x</li></ul>");
});
