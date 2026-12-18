/*
 * A short fingerprint of the photo a product's share card was drawn from. The card's record
 * (app/data/share-cards.json) keeps it, so a photo replaced under the same file name shows up:
 * the shop test compares it with the file as it is now and names the cards to redraw.
 *
 * Node only (it reads public/), so it runs in the card script and the tests, never per request.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(import.meta.url), "../..");

/** The bytes of a photo served from public/, such as /images/products/a-ok-long-context-tee-black.webp. */
export function readPublicPhoto(url: string): Buffer {
  return readFileSync(path.join(root, "public", decodeURIComponent(url)));
}

/** The first 16 hex digits of the photo's SHA-256: enough to tell one photo from another. */
export function sharePhotoHash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 16);
}

/**
 * True when the card was drawn from other bytes than the photo file holds now, or its record
 * has no fingerprint (drawn before fingerprints were kept). `read` is for tests.
 */
export function sharePhotoChanged(card: { photo: string; photoHash?: string }, read: (url: string) => Uint8Array = readPublicPhoto): boolean {
  return !card.photoHash || card.photoHash !== sharePhotoHash(read(card.photo));
}
