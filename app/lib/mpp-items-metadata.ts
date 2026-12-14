/**
 * An agent order's item list, kept in its Stripe PaymentIntent's metadata, where the webhook reads
 * it back to fulfil the order (app/api/stripe/webhook/route.ts) and the gift card page shows it
 * (app/lib/gift-card.ts).
 *
 * Stripe caps one metadata value at 500 characters and a payment at 50 keys. A short list goes in
 * `items` as one JSON array, as it always has. A list too long for that (4 or 5 lines and up) goes
 * one line per key, `item_1`, `item_2` and on, with `items` left empty, so a long order can still be
 * paid instead of being refused by Stripe.
 */

/** Stripe's cap on one metadata value, in characters. */
export const METADATA_VALUE_MAX = 500;

/**
 * The most lines an agent order may have. Stripe keeps at most 50 metadata keys on a payment; the
 * order itself uses 5 (source, agentId, orderId, customerEmail, itemCount) and `items`.
 */
export const MAX_AGENT_ORDER_LINES = 40;

/** The longest handle or variant id an order line may carry, so one line always fits one key. */
export const MAX_ITEM_ID_LENGTH = 100;

/** The metadata keys for an agent order's items. */
export function agentItemsMetadata(items: readonly object[]): Record<string, string> {
  const whole = JSON.stringify(items);
  if (whole.length <= METADATA_VALUE_MAX) return { items: whole };
  const metadata: Record<string, string> = { items: '' };
  items.forEach((item, index) => {
    metadata[`item_${index + 1}`] = JSON.stringify(item);
  });
  return metadata;
}

/**
 * An agent order's item entries, read back from its metadata in either form. Entries are as parsed,
 * unchecked: each reader checks the fields it uses. A line that can't be read is left out.
 */
export function agentItemsFromMetadata(metadata: Record<string, string> | null | undefined): unknown[] {
  if (!metadata) return [];
  if (metadata.item_1 !== undefined) {
    const entries: unknown[] = [];
    for (let index = 1; metadata[`item_${index}`] !== undefined; index++) {
      try {
        entries.push(JSON.parse(metadata[`item_${index}`]));
      } catch {
        // Skipped: the other lines are still fulfilled.
      }
    }
    return entries;
  }
  if (!metadata.items) return [];
  try {
    const parsed: unknown = JSON.parse(metadata.items);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
