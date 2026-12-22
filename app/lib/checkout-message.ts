/**
 * What the shopper reads when checkout doesn't open: the server's own reason where it gave one. A
 * TypeError is the browser's, as when the connection drops, so its words are left out.
 */
export function checkoutProblem(error: unknown): string {
  const reason = error instanceof Error && !(error instanceof TypeError) ? error.message : "";
  if (!reason || reason === "Failed to create checkout session") {
    return "There was an error processing your order. Please try again.";
  }
  // A reason that already says to try again needs no change to the cart.
  if (/try again\.$/i.test(reason)) return reason;
  return `${reason.replace(/\.$/, "")}. Please update your cart and try again.`;
}
