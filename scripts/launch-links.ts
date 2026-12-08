/*
 * The shop addresses the launch posts link to (X, Reddit, newsletter and Show HN drafts,
 * December 2026 and January 2027), campaign tags included. tests/share-cards.test.ts and
 * scripts/check-share-cards.ts check that each one unfolds into a card with a picture.
 * Add a link here when a new post uses one.
 */
const tag = (content: string) => `?utm_source=x&utm_medium=social&utm_campaign=first-buyers&utm_content=${content}`;

export const LAUNCH_LINKS: readonly string[] = [
  "/",
  "/products",
  `/products/a-ok-long-context-tee${tag("x01")}`,
  `/products/a-ok-long-context-tee${tag("x02")}`,
  `/products/a-ok-local-minimum-tee${tag("x03")}`,
  `/products/a-ok-auto-compact-tee${tag("x04")}`,
  `/products/a-ok-temperature-zero-tee${tag("x06")}`,
  `/chaos-monkeys${tag("x07")}`,
  `/products/a-ok-local-minimum-tee${tag("x08")}`,
  `/products/a-ok-deepfake-tee${tag("x10")}`,
  `/game${tag("x11")}`,
  `/products/a-ok-knowledge-graph-tee${tag("x12")}`,
  `/products/a-ok-serverless-tee${tag("x13")}`,
  `/products/a-ok-auto-compact-tee${tag("x14")}`,
];

/** The page a link opens, without its campaign tags. */
export const pathOf = (link: string) => link.split(/[?#]/)[0];
