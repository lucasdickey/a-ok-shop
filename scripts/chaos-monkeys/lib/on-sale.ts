/**
 * Marks a new catalog record as on sale at `at` (an ISO time, now by default): its publishedAt, which the news feed
 * dates it by. Always later than its createdAt, by a second at least, since the shop's tests fail a record written
 * since December 2026 whose publishedAt is its drafting time (as the four designs drafted 8 Dec 2026 were dated).
 * `chaos sell` calls this right before its commit when it sells straight to main. No imports, so the shop's tests
 * can load it.
 */
export function putOnSale(node: { createdAt: string; publishedAt?: string }, at: string = new Date().toISOString()): void {
  const earliest = Date.parse(node.createdAt) + 1000;
  node.publishedAt = new Date(Math.max(Date.parse(at), earliest)).toISOString();
}
