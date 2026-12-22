import type Stripe from "stripe";
import { getStripeClient } from "@/app/lib/stripe-client";

/** A charge that was neither refunded nor disputed. */
export const GOOD_CHARGE = { id: "ch_1", object: "charge", amount: 3600, amount_refunded: 0, refunded: false, disputed: false };

const payments = new Map<string, object>();

/** Has the stand-in for Stripe know this payment as paid in full. Gives it back, for the event that tells the webhook of it. */
export function paidAtStripe<T extends { id: string; amount: number }>(payment: T) {
  const paid = { currency: "usd", status: "succeeded", amount_received: payment.amount, ...payment };
  payments.set(payment.id, paid);
  return paid;
}

/**
 * Stands in for Stripe where the webhook reads an agent's payment (paidAtStripe), and any order's again before
 * sending it to Printful (paymentProblem in app/lib/gift-card.ts), so no test asks the real Stripe. Call it once STRIPE_SECRET_KEY
 * is set. `charge` gives the payment's charge at each read, or throws as an unreachable Stripe does.
 */
export function standInPayment(charge: () => object | Promise<object> = () => GOOD_CHARGE): void {
  const retrieve = async (id: string) => ({
    ...(payments.get(id) ?? { id, object: "payment_intent", status: "succeeded" }),
    latest_charge: await charge(),
  });
  Object.assign(getStripeClient()!.paymentIntents, { retrieve: retrieve as unknown as Stripe["paymentIntents"]["retrieve"] });
}
