/**
 * What the shopper reads when checkout doesn't open: the server's own reason where it gave one. The shop
 * throws that as a plain Error. Any other name is the browser's own, as when the connection drops or the
 * answer can't be read, so its words are left out. The name tells, not the class: Safari gives a
 * DOMException named "SyntaxError" for an answer that isn't JSON.
 */
export function checkoutProblem(error: unknown): string {
  const reason = error instanceof Error && error.name === "Error" ? error.message : "";
  if (!reason || reason === "Failed to create checkout session") {
    return "There was an error processing your order. Please try again.";
  }
  // A reason that already says what to do, to try again or what to take out, is whole as it is.
  if (/(try again|from your cart)\.$/i.test(reason)) return reason;
  return `${reason.replace(/\.$/, "")}. Please update your cart and try again.`;
}
