import type Stripe from "stripe";
import { BUSINESS_DAYS_LINE, deliveryTime, expressDeliveryTime } from "@/app/lib/delivery-time";
import { cartDownloads, cartDownloadsOnly } from "@/app/lib/downloads";
import { giftCardUrl } from "@/app/lib/gift-card";
import {
  SHIPPED_EMAIL_STEP,
  TOTAL_LABEL,
  receiptEmailStep,
  receiptLineText,
  receiptMoney,
  receiptNotes,
  shippingRow,
  type OrderReceipt,
} from "@/app/lib/order-receipt";
import { escapeHtml, type Order } from "@/app/lib/paid-orders";
import { orderPlacingDays } from "@/app/lib/placing-days";
import { printfulSettings } from "@/app/lib/printful";
import type { BuyerEmail } from "@/app/lib/printful-shipments";
import { SITE_URL } from "@/app/lib/site";
import { SITE_CONTACT_EMAIL } from "@/app/lib/site-jsonld";

/*
 * The email a buyer gets once their checkout is paid: what they ordered, what it cost, where it's going,
 * what happens next and whom to ask. The Stripe webhook sends it, once per order
 * (app/api/stripe/webhook/route.ts).
 *
 * The items and amounts are the ones the thank-you page lists (app/lib/order-receipt.ts), and the times are
 * the ones every page states (app/lib/delivery-time.ts), so the three can't disagree. It goes to the buyer
 * alone, who on a gift isn't the person at the address, so it greets nobody by name. An order of downloads
 * alone gets the download email instead (app/lib/downloads.ts); an AI agent's order has its own confirmation.
 */

type Env = Record<string, string | undefined>;

/** The checkouts the shop opens itself, by the `source` each writes. A payment made any other way gets no order email. */
const SHOP_SOURCES: ReadonlySet<string> = new Set(["a-ok-shop-catalog", "monthly-deals", "acp-api"]);

/** Whether this order gets the order email: from the shop's own checkout, with something to make and ship. */
export function getsOrderEmail(order: Order): boolean {
  return SHOP_SOURCES.has(order.source) && !cartDownloadsOnly(order.items.map((item) => item.variantId));
}

/** The address as it goes on a parcel, one line each; empty when the order has none. */
function addressLines(name: string, address: Stripe.Address | null): string[] {
  if (!address) return [];
  const { line1, line2, city, state, postal_code: postalCode, country } = address;
  const region = [state, postalCode].filter(Boolean).join(" ");
  const countryName = country === "US" ? "United States" : country === "CA" ? "Canada" : country;
  return [name, line1, line2, [city, region].filter(Boolean).join(", "), countryName].filter((line): line is string => Boolean(line));
}

/** True when the parcel seems to go to somebody else: the buyer wrote a gift note, or gave another name for the address. */
function isForSomeoneElse(order: Order): boolean {
  const plain = (name: string) => name.trim().toLowerCase();
  const otherName = Boolean(order.shippingName && order.customerName) && plain(order.shippingName) !== plain(order.customerName);
  return Boolean(order.giftMessage) || otherName;
}

/** The shop's own words, the buyer's (`typed`, never made into links), or a link under a label. */
type Paragraph = string | { typed: string[] } | { label: string; url: string };

type Section = { heading: string; paragraphs: Paragraph[] };

function sections(order: Order, env: Env): Section[] {
  const placingDays = orderPlacingDays(order, env);
  const time = order.express ? expressDeliveryTime(placingDays) : deliveryTime(placingDays, [order.shippingAddress?.country ?? ""]);
  const address = addressLines(order.shippingName, order.shippingAddress);
  const downloads = cartDownloads(order.items.map((item) => item.variantId)).map((download) => download.title);
  const receiptEmail = receiptEmailStep(order.amountTotal);

  const going: Section[] = address.length
    ? [
        {
          heading: "Where it's going",
          paragraphs: [
            { typed: address },
            ...(isForSomeoneElse(order) ? ["We email only you about this order."] : []),
          ],
        },
      ]
    : [];
  const note: Section[] = order.giftMessage
    ? [
        {
          heading: "Your gift note",
          paragraphs: [
            { typed: [`“${order.giftMessage}”`] },
            // The thank-you page's words on the note. Only on US orders is the slip known to show no prices.
            `We ask our print partner to print it on the packing slip${order.shippingAddress?.country === "US" ? ", which shows no prices" : ""}. They can't if they make your order at one of their backup sites, so you can also print a note to hand over.`,
            { label: "Print a gift note", url: giftCardUrl(order.sessionId) },
          ],
        },
      ]
    : [];

  return [
    ...going,
    ...note,
    {
      heading: "What happens next",
      paragraphs: [
        // Until the owner turns on automatic orders, every order waits for a person to confirm it.
        `${printfulSettings(env).autoConfirm ? "" : "We confirm each order by hand before it's made. "}${time} ${BUSINESS_DAYS_LINE}`,
        `${SHIPPED_EMAIL_STEP}.`,
        ...(downloads.length ? [`Your download, ${downloads.join(", ")}, comes in its own email.`] : []),
        ...(receiptEmail ? [`${receiptEmail}.`] : []),
      ],
    },
    {
      heading: "Good to know",
      paragraphs: [
        "Each piece is made for you, so we can't change or cancel an order once it's paid.",
        `If something arrives damaged or wrong, see our Return Policy: ${SITE_URL}/returns`,
        `Questions? Reply to this email, or write to ${SITE_CONTACT_EMAIL} from the address you ordered with. No order number needed.`,
      ],
    },
  ];
}

function paragraphText(paragraph: Paragraph): string {
  if (typeof paragraph === "string") return paragraph;
  return "typed" in paragraph ? paragraph.typed.join("\n") : `${paragraph.label}: ${paragraph.url}`;
}

/** A link that stays on one line: "a-ok.ai" would break at its dash. */
const link = (href: string, label: string) => `<a href="${href}" style="color: #111; white-space: nowrap;">${label}</a>`;

function paragraphHtml(paragraph: Paragraph): string {
  const inner =
    typeof paragraph === "string"
      ? escapeHtml(paragraph)
          .replace(/https:\/\/\S+/g, (url) => link(url, url))
          .replace(SITE_CONTACT_EMAIL, link(`mailto:${SITE_CONTACT_EMAIL}`, SITE_CONTACT_EMAIL))
      : "typed" in paragraph
        ? paragraph.typed.map(escapeHtml).join("<br/>")
        : link(escapeHtml(paragraph.url), escapeHtml(paragraph.label));
  return `<p style="margin: 0 0 12px;">${inner}</p>`;
}

/** The order email for a paid order and what it holds. */
export function buyerOrderEmail(order: Order, receipt: OrderReceipt, env: Env = process.env): BuyerEmail {
  const intro = "Thanks for your A-OK order. This is what we have:";
  const shipping = shippingRow(receipt);
  const notes = receiptNotes(receipt);
  const rest = sections(order, env);
  const orderId = `Order ID: ${order.sessionId.slice(-12)}`;

  const text = [
    intro,
    [
      ...receipt.lines.map(receiptLineText),
      `${shipping.label}: ${shipping.amount}`,
      `${TOTAL_LABEL}: ${receiptMoney(receipt.total)}`,
    ].join("\n"),
    ...notes,
    ...rest.flatMap(({ heading, paragraphs }) => [
      heading.toUpperCase(),
      ...paragraphs.map(paragraphText),
    ]),
    `A-OK\n${orderId}`,
  ].join("\n\n");

  const row = (label: string, amount: string, bold = false) =>
    `<tr${bold ? ' style="font-weight: bold;"' : ""}>
          <td style="padding: 8px 12px 8px 0; border-bottom: 1px solid #ccc;">${label}</td>
          <td style="padding: 8px 0; border-bottom: 1px solid #ccc; text-align: right; vertical-align: top; white-space: nowrap;">${escapeHtml(amount)}</td>
        </tr>`;

  const html = `
    <div style="max-width: 560px; font-family: Arial, sans-serif; font-size: 16px; color: #111; line-height: 1.5; overflow-wrap: anywhere;">
      <p style="margin: 0 0 12px;">${escapeHtml(intro)}</p>
      <table role="presentation" style="width: 100%; border-collapse: collapse; margin: 0 0 12px; font-size: 16px; line-height: 1.5;">
        ${receipt.lines
          .map((line) =>
            row(
              `${line.quantity} × ${escapeHtml(line.name)}${line.detail ? `<br/><strong>${escapeHtml(line.detail)}</strong>` : ""}`,
              receiptMoney(line.amountTotal)
            )
          )
          .join("")}
        ${row(shipping.label, shipping.amount)}
        ${row(TOTAL_LABEL, receiptMoney(receipt.total), true)}
      </table>
      ${notes.map(paragraphHtml).join("")}
      ${rest
        .map(
          ({ heading, paragraphs }) =>
            `<h2 style="margin: 24px 0 8px; font-size: 16px;">${escapeHtml(heading)}</h2>${paragraphs.map(paragraphHtml).join("")}`
        )
        .join("")}
      <p style="margin: 24px 0 0;">A-OK<br/>${escapeHtml(orderId)}</p>
    </div>
  `;

  return { subject: "Your A-OK order", text, html, replyTo: SITE_CONTACT_EMAIL };
}
