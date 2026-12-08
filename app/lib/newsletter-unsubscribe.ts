import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";
import { normalizeEmail } from "./newsletter";

/*
 * Unsubscribe links for the mailing list (server only). Every marketing email must carry
 * unsubscribeUrl() in its body and listUnsubscribeHeaders() in its headers.
 *
 * The link holds one opaque token, the address encrypted with NEWSLETTER_SECRET, never the address
 * itself, so page analytics and server logs that record the URL don't learn who is on the list.
 * Needs NEWSLETTER_SECRET: a long random value. Changing it breaks links already sent.
 */

const IV_BYTES = 12;
const TAG_BYTES = 16;

function key(): Buffer | null {
  const secret = process.env.NEWSLETTER_SECRET;
  return secret ? createHash("sha256").update(`newsletter-unsubscribe:${secret}`).digest() : null;
}

/** The token for an address's unsubscribe link. Null when NEWSLETTER_SECRET isn't set or the address is invalid. */
export function unsubscribeToken(rawEmail: string): string | null {
  const secret = key();
  const email = normalizeEmail(rawEmail);
  if (!secret || !email) return null;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", secret, iv);
  const encrypted = Buffer.concat([cipher.update(email, "utf8"), cipher.final()]);
  return Buffer.concat([iv, encrypted, cipher.getAuthTag()]).toString("base64url");
}

/** The address a token was made for, or null if the token is forged, damaged or from another secret. */
export function emailFromUnsubscribeToken(token: unknown): string | null {
  const secret = key();
  if (!secret || typeof token !== "string" || token.length > 1024) return null;
  const bytes = Buffer.from(token, "base64url");
  if (bytes.length <= IV_BYTES + TAG_BYTES) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", secret, bytes.subarray(0, IV_BYTES));
    decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES));
    const email = Buffer.concat([
      decipher.update(bytes.subarray(IV_BYTES, bytes.length - TAG_BYTES)),
      decipher.final(),
    ]).toString("utf8");
    return normalizeEmail(email);
  } catch {
    return null;
  }
}

/** The page link for the email body: one button there takes the person off. */
export function unsubscribeUrl(baseUrl: string, email: string): string | null {
  const token = unsubscribeToken(email);
  if (!token) return null;
  const url = new URL("/newsletter/unsubscribe", baseUrl);
  url.searchParams.set("t", token);
  return url.toString();
}

/**
 * Headers that give mail apps their own unsubscribe button (RFC 8058 one-click): the app posts
 * straight to the API, with no page to open. Null when NEWSLETTER_SECRET isn't set.
 */
export function listUnsubscribeHeaders(baseUrl: string, email: string): Record<string, string> | null {
  const token = unsubscribeToken(email);
  if (!token) return null;
  const url = new URL("/api/newsletter/unsubscribe", baseUrl);
  url.searchParams.set("t", token);
  return {
    "List-Unsubscribe": `<${url.toString()}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}
