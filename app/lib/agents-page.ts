import { AI_PHOTO_RULE } from "@/app/lib/ai-photo";
import { canadaSizesSentence, productMarkdownUrl, productUrl } from "@/app/lib/agent-docs";
import { getAllProducts } from "@/app/lib/catalog";
import { christmasOrderByLine } from "@/app/lib/christmas-delivery";
import { agentDeliveryLines } from "@/app/lib/delivery-time";
import { placingBusinessDays } from "@/app/lib/placing-days";
import { formatCents } from "@/app/lib/free-shipping";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, SHIPPING_REGION } from "@/app/lib/shipping";
import { europeAlsoSentence, europeNames, openEuropeCountries } from "@/app/lib/europe";
import { europeShortLine } from "@/app/lib/delivery-time";
import { isFairMade } from "@/app/lib/fair-made";
import { isClothing } from "@/app/lib/sizes";
import { SITE_URL } from "@/app/lib/site";
import { withSourceTag } from "@/app/lib/source-tag";
import { agentSetLine } from "@/app/lib/sets-server";

/*
 * "Send your agent" (/agents): a page for people that says they can ask their own AI agent to find
 * and buy something here, with a prompt to copy. The prompt sends the agent to /agents.md, a short
 * guide written for the agent, which walks it through the shop's existing agent routes: the
 * markdown pages, the ACP checkout (dry run first) and the in-browser tools. Both routes end on
 * Stripe's checkout page, where the person enters their address and pays; the page says so and
 * promises nothing more.
 *
 * Counting: the guide asks the agent to send `"metadata": {"source_tag": "agents"}` with the ACP
 * checkout. The route copies an agent's metadata onto the Stripe session, where the owner's order
 * email reads `source_tag` ("Came from: agents", app/lib/paid-orders.ts). It goes in metadata rather
 * than a field of its own because the checkout is set to refuse fields it doesn't read, and
 * metadata is the agent's own. A browser agent opens the shop through links carrying ?src=agents,
 * which the visit keeps like any other tag (app/lib/source-tag.ts). "agents" is one of the shop's
 * own tags (IN_SHOP_SOURCE_TAGS), so it never takes a post's or ad's credit.
 *
 * Delivery wording is the shop's own: the thank-you page's estimates and the Christmas line.
 *
 * Like /llms.txt, which it sends the agent to, the guide offers only fair-made products (isFairMade,
 * app/lib/fair-made.ts): its worked example is one, and its Christmas line reads only those.
 */

/** The page's address, and the agent guide's. */
export const AGENTS_PAGE_PATH = "/agents";
export const AGENTS_GUIDE_PATH = "/agents.md";
export const AGENTS_GUIDE_URL = `${SITE_URL}${AGENTS_GUIDE_PATH}`;

/** The visit tag for orders that came through this page or its guide. */
export const AGENTS_SOURCE_TAG = "agents";

/** Search title and description (about 60 and 160 characters show in results). */
export const AGENTS_PAGE_TITLE = "Send your AI agent to buy a tee · A-OK";
export const AGENTS_PAGE_DESCRIPTION =
  "A-OK is built for AI agents to read. Copy a short prompt, and your agent can find a tee or hoodie, check the total and open checkout. You pay.";

/**
 * The prompt a person copies into their own AI assistant. It names one address, the guide, and
 * keeps the choices and the paying with the person.
 */
export const AGENT_PROMPT = [
  "Help me buy a tee or hoodie from A-OK (Apes On Keys), a shop of nerd streetwear about AI.",
  `First read ${AGENTS_GUIDE_URL}, which explains how to shop there.`,
  "Show me a few designs you think I'd like, with a picture and the price of each.",
  "Ask me for the color and size; don't guess.",
  "When I've chosen, check the total, then open the checkout and give me the link.",
  "I'll enter my address and pay there myself.",
].join(" ");

/**
 * When an order arrives, from the same figures as the thank-you page, the checkout note and the
 * order email (app/lib/delivery-time.ts).
 */
export const AGENTS_DELIVERY_LINES: readonly string[] = agentDeliveryLines(placingBusinessDays());

/**
 * Shipping costs and places, from the shop's shipping settings. While a European country is open
 * (app/lib/europe.ts) it names that country's charge and delivery time, and how to ask for it.
 */
export function agentsShippingLine(): string {
  const open = openEuropeCountries();
  const home = `We ship to ${SHIPPING_REGION}${open.length === 0 ? " only" : ""}, and a few pieces ${
    open.length === 0 ? "to US addresses only" : "not to Canada"
  }: their pages say so. Shipping is free from ${formatCents(
    FREE_SHIPPING_THRESHOLD_CENTS
  )}, and ${formatCents(FLAT_SHIPPING_CENTS)} below that.`;
  if (open.length === 0) return home;
  const each = open.map((country) => europeShortLine(country)).join(" ");
  return `${home} ${europeAlsoSentence(open)} ${each} In the cart, pick the country under "Ship to"; an agent sends "ship_to" with its code (${open.join(", ")}) at checkout.`;
}

/** "the US and Canada only", or the open European countries too (app/lib/europe.ts). */
function shipsToWords(): string {
  const open = openEuropeCountries();
  return open.length === 0 ? `${SHIPPING_REGION} only` : `${SHIPPING_REGION}, and most pieces to ${europeNames(open)}`;
}

/** The products the guide offers: every fair-made product on sale. */
function offeredProducts() {
  return getAllProducts().filter((product) => isFairMade(product));
}

/** Every product the guide offers, as the Christmas line reads a cart. */
export function agentsDeliveryLines() {
  return offeredProducts().map((product) => ({ handle: product.handle }));
}

/** The shop's address with the visit tag, for a browser agent. */
export const agentsShopUrl = () => withSourceTag(`${SITE_URL}/products`, AGENTS_SOURCE_TAG);

/** The ACP checkout body the guide shows, with placeholders for what the person picks. */
export function agentsCheckoutExample(dryRun: boolean): string {
  return JSON.stringify({
    cart: { items: [{ variantId: "<variant ID>", color: "<color>", size: "<size>", quantity: 1 }] },
    metadata: { source_tag: AGENTS_SOURCE_TAG },
    ...(dryRun ? { dry_run: true } : {}),
  });
}

/** /agents.md: the guide the prompt points to, written for the agent. `now` sets the Christmas line. */
export function buildAgentsGuide(now: Date): string {
  // The example asks for a colour and a size, so it is the newest piece that comes in sizes (not a one-size hat).
  const offered = offeredProducts();
  const example = offered.find((product) => isClothing(product.productType, product.tags)) ?? offered[0];
  const christmas = christmasOrderByLine(agentsDeliveryLines(), now);
  const sets = agentSetLine();
  const tell = [
    ...(sets ? [sets] : []),
    ...AGENTS_DELIVERY_LINES,
    agentsShippingLine(),
    ...(christmas ? [`Christmas: ${christmas}`] : []),
    `Because each piece is made to order, there are no returns or exchanges; if it arrives damaged, misprinted or wrong, the buyer emails a photo of it for a refund (${SITE_URL}/returns).`,
  ];

  return `# Buying from A-OK for a person

You're helping someone buy from A-OK (Apes On Keys): nerd streetwear about AI, made when it's ordered. Prices are in US dollars, and we ship to ${shipsToWords()}.

The person chooses and pays. You find, explain and open the checkout. If you can only read pages, you can't open a checkout: say so in your first reply, and see "If you can only read pages" below.

## 1. Find a few options

- Every product with its price: ${SITE_URL}/llms.txt (pick from this list, then open only the three or four product pages you'll show)
- One product's colors, sizes, pictures and variant IDs: add \`.md\` to its address, for example ${productMarkdownUrl(example.handle)}
- All of it as JSON: ${SITE_URL}/api/feed/products.json
- One line per color and size on sale, in OpenAI's product feed format: ${SITE_URL}/api/feed/chatgpt.jsonl

Show the person three or four designs, each with a picture link and the price. Some pictures are drawings, not photos: when a picture's label on the product page says "Drawn mockup", tell the person. ${AI_PHOTO_RULE} Each product's description explains its joke.

## 2. Ask, don't guess

Ask for the color and the size. Each product page lists the sizes it comes in. Some pieces ship to US addresses only: the dry run below says so, and lists where the order can ship.${canadaSizesSentence()}

## 3. Check the total

POST ${SITE_URL}/api/acp/checkout with a JSON body like this one. Take the variant ID from the product page's table, from the row of the chosen color and size, and use this body rather than the shorter example on the product pages, so the source tag goes with it:

\`\`\`json
${agentsCheckoutExample(true)}
\`\`\`

The dry run returns the price, shipping and the countries this order can ship to (\`shipping_countries\`), and opens nothing. If a size or color isn't available, it says so.

## 4. Open the checkout

Send the same body without \`dry_run\`. Keep \`"metadata": {"source_tag": "${AGENTS_SOURCE_TAG}"}\`: it tells us the order came through this guide. Give the person the \`checkout_session.url\` it returns. They enter their address and payment on Stripe's checkout page; you never need their card details, so don't ask for them.

## In a browser instead

Open ${agentsShopUrl()} (the tag in the address counts the order the same way). If the browser offers WebMCP tools, use \`add_to_cart\`, then \`view_cart\`, then \`begin_checkout\`; otherwise use the page's own buttons, and open the cart before checkout. The cart can still hold things from an earlier visit, so check it holds only what the person chose, and remove anything else (\`update_cart_item\` with quantity 0, or the cart's remove button). Checkout opens Stripe's page. Hand it to the person there: they check the order and type their address and card themselves.

## If you can only read pages

If you can't send the request above or use a browser, do steps 1 and 2, then give the person the product's web page with the tag, for example ${withSourceTag(productUrl(example.handle), AGENTS_SOURCE_TAG)}, and the color and size they chose. They check out there. Don't make up a checkout link: only the request in step 4 opens one.

## Tell the person before they pay

${tell.map((line) => `- ${line}`).join("\n")}

## More

- [OpenAPI description](${SITE_URL}/.well-known/openapi.json) and [checkout manifest](${SITE_URL}/.well-known/acp.json)
- The page for people: ${SITE_URL}${AGENTS_PAGE_PATH}
`;
}
