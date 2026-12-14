/**
 * Helpers that keep buyers' details out of the server logs, which Vercel keeps and more people can
 * read than the orders themselves. A log line about an order names its Stripe id and counts, never
 * a buyer's name, email or address.
 *
 * Error text from Stripe, Printful or Resend can quote what we sent them (a bad email, say), so an
 * error is logged through `errorForLog`, which masks any email address in it.
 */

const EMAIL = /[^\s@"'<>()[\],;:]+@[^\s@"'<>()[\],;:]+\.[^\s@"'<>()[\],;:]+/g;

/** The text with every email address in it replaced by "[email]". */
export function maskEmails(text: string): string {
  return text.replace(EMAIL, "[email]");
}

/**
 * JSON.parse's error quotes up to ten characters either side of where it stopped, like
 * `Unexpected token 'x', ..."buyer@exam"... is not valid JSON`: part of an email that
 * maskEmails can't recognise. The quote is replaced by "[text]".
 */
const JSON_QUOTE = /, (?:\.\.\.)?"[\s\S]*?"(?:\.\.\.)? is not valid JSON/g;

function maskForLog(text: string): string {
  return maskEmails(text.replace(JSON_QUOTE, ", [text] is not valid JSON"));
}

/**
 * An error as one log string: its stack (or name and message) and its code, if any, with email
 * addresses and the text a JSON error quotes masked. Logs no other fields, since an error object
 * can carry the request we sent.
 */
export function errorForLog(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    const text = error.stack || `${error.name}: ${error.message}`;
    return maskForLog(typeof code === "string" && code ? `${text}\n(code: ${code})` : text);
  }
  return maskForLog(String(error));
}
