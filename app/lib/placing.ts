/**
 * Business days an order can wait before it is placed with Printful. While orders are placed by
 * hand, the thank-you page promises the order is placed within this many business days
 * (app/checkout/success/page.tsx).
 * Set to 0 only once every paid order reaches Printful, confirmed, the moment it is paid.
 *
 * Every delivery time the shop states counts this wait, and a European country whose Printful time
 * plus this wait is over two weeks stays closed even with its setting on (app/lib/europe.ts).
 *
 * In a file of its own, with no imports, so the Europe settings can read it without a loop of
 * imports (christmas-delivery.ts imports us-only.ts, which imports europe.ts).
 */
export const PLACING_BUSINESS_DAYS = 2;
