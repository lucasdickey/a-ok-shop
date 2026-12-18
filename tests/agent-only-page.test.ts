/*
 * A product sold to AI agents only (tagged "agent-only", like the machine-payable sticker) offers people
 * no Add to Cart. The people's checkout leaves those items out, so a shopper who added one met an error
 * ("no longer available") at checkout. Its page says instead how an AI agent buys it: the
 * machine-payment purchase, described in /llms.txt and /openapi.json. The rule follows the tag, not one
 * product's handle, so a later agent-only item behaves the same.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { AGENT_ONLY_NOTICE, AGENT_ONLY_TAG, isAgentOnly } from "@/app/lib/agent-only";
import { AGENT_ONLY_TAG as CATALOG_AGENT_ONLY_TAG, getAgentProducts, getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { buildLlmsTxt } from "@/app/lib/agent-docs";
import { SITE_URL } from "@/app/lib/site";
import { priceStoreCart } from "@/app/lib/store-checkout";

const STICKER = "a-ok-machine-payable-sticker";
const PAGE = "app/products/[handle]/ProductPageClient.tsx";

test("agent-only is the tag, in any case, and the catalog uses the same one", () => {
  assert.equal(CATALOG_AGENT_ONLY_TAG, AGENT_ONLY_TAG);
  assert.equal(isAgentOnly({ tags: ["Agent-Only", "digital"] }), true);
  assert.equal(isAgentOnly({ tags: ["digital"] }), false);
  assert.equal(isAgentOnly({}), false);
});

test("the products the people's shop leaves out are exactly the agent-only ones, and each has a page", () => {
  const forPeople = new Set(getAllProducts().map((product) => product.id));
  const agentOnly = getAgentProducts().filter((product) => !forPeople.has(product.id));
  assert.ok(agentOnly.some((product) => product.handle === STICKER), "the sticker is agent-only, so this checks something");
  for (const product of getAgentProducts()) {
    assert.equal(isAgentOnly(product), !forPeople.has(product.id), product.handle);
  }
  // The product page is reached by handle, so an agent-only item still has a page to say how it's bought.
  for (const { handle } of agentOnly) assert.ok(getProductByHandle(handle), handle);
});

test("the people's checkout refuses an agent-only item, which is why its page offers no cart", () => {
  for (const product of getAgentProducts().filter(isAgentOnly)) {
    const variantId = product.variants.edges[0].node.id;
    const priced = priceStoreCart([{ variantId, quantity: 1 }]);
    assert.ok("error" in priced, `${product.handle} would be refused at checkout`);
  }
});

test("an agent-only product's page offers no Add to Cart, and shows the agent notice in its place", () => {
  const page = readFileSync(PAGE, "utf8");
  // One cart button on the page, and it sits in the branch for products that aren't agent-only.
  assert.equal(page.split("<AddToCartButton").length - 1, 1, "the page has one Add to Cart");
  const branch = page.indexOf("{isAgentOnly(product) ? (");
  const notice = page.indexOf("AGENT_ONLY_NOTICE.heading");
  const otherwise = page.indexOf(") : (", branch);
  const button = page.indexOf("<AddToCartButton");
  assert.ok(branch > 0 && branch < notice && notice < otherwise && otherwise < button, "notice when agent-only, else the cart");
  // The page checks the tag in the browser, so it must not pull in the whole catalog.
  assert.doesNotMatch(page, /from ['"]@\/app\/lib\/catalog['"]/);
});

test("the notice says plainly how an AI agent buys it, through routes that exist", () => {
  const words = [AGENT_ONLY_NOTICE.heading, AGENT_ONLY_NOTICE.body, AGENT_ONLY_NOTICE.purchase, AGENT_ONLY_NOTICE.guideIntro].join(" ");
  assert.doesNotMatch(words, /add to cart/i);
  assert.match(AGENT_ONLY_NOTICE.heading, /AI agents/);
  assert.equal(AGENT_ONLY_NOTICE.purchase, `POST ${SITE_URL}/api/mpp/purchase`);
  assert.ok(existsSync("app/api/mpp/purchase/route.ts"));
  // The agents' own guide names the same purchase address.
  assert.ok(buildLlmsTxt().includes(`${SITE_URL}/api/mpp/purchase`));
  assert.deepEqual(
    AGENT_ONLY_NOTICE.guides.map((guide) => guide.href),
    ["/llms.txt", "/openapi.json"]
  );
  for (const guide of AGENT_ONLY_NOTICE.guides) assert.ok(existsSync(`app${guide.href}/route.ts`), guide.href);
});
