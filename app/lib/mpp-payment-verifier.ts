import type Stripe from 'stripe';
import { getStripeClient } from './stripe-client';
import type { MPPItem, MPPShipping } from '@/app/types/mpp';
import { errorForLog, orderTextForLog, type Buyer } from '@/app/lib/log-safe';
import { agentItemsMetadata } from '@/app/lib/mpp-items-metadata';

/**
 * MPP Payment Verifier
 *
 * Handles verification of payments from:
 * - Stripe (Link payment method)
 * - Tempo (Stablecoin - USDC)
 */

export interface PaymentVerificationResult {
  verified: boolean;
  paymentId: string;
  amount: number;
  currency: string;
  method: 'stripe-link' | 'tempo';
  timestamp: number;
  error?: string;
  /** True when Stripe is still working on an earlier request for the same order. */
  inProgress?: boolean;
  /**
   * True when this payment request was already used with different payment details
   * (for example a new token). Stripe refuses it and nothing is charged.
   */
  alreadyUsed?: boolean;
  /** True when Stripe gave no clear answer, so the payment may have gone through. */
  unclear?: boolean;
}

/** An agent is waiting, so each request for Stripe's record gets this long, once. */
const STRIPE_RECORD_LIMITS = { timeout: 5000, maxNetworkRetries: 0 };

/** Stripe's search can run up to an hour behind its list of payments, so the list covers the last two. */
const LISTED_MS = 2 * 60 * 60 * 1000;

/** An agent is waiting, so no further page of the list is asked for after this long. */
const LIST_WITHIN_MS = 10_000;

/**
 * The newest payment that paid for this order, from Stripe's own record. Null means Stripe has none.
 * Its search covers any age. While the search gives no answer, the list is read back to `since` instead
 * (the caller says how far back the order may have been paid). Throws when the list can't be read either, or not in time:
 * that never means the order wasn't paid.
 */
export async function findStripePayment(orderId: string, since: number): Promise<Stripe.PaymentIntent | null> {
  const stripe = getStripeClient();
  if (!stripe) throw new Error('Stripe client not configured');

  const paidThis = (payment: Stripe.PaymentIntent) => payment.status === 'succeeded' && payment.metadata?.orderId === orderId;
  // Stripe lists the newest first.
  const listed = async (from: number) => {
    const started = performance.now();
    const created = { gte: Math.floor(from / 1000) };
    for await (const payment of stripe.paymentIntents.list({ created, limit: 100 }, STRIPE_RECORD_LIMITS)) {
      if (paidThis(payment)) return payment;
      if (performance.now() - started > LIST_WITHIN_MS) throw new Error('Too many payments to list in time');
    }
    return null;
  };
  const searched = async () => {
    const { data } = await stripe.paymentIntents.search({ query: `metadata["orderId"]:"${orderId}"`, limit: 100 }, STRIPE_RECORD_LIMITS);
    return data.filter(paidThis).sort((a, b) => b.created - a.created)[0] ?? null;
  };

  // Both are asked at once, but an order found in the list doesn't wait for the search.
  const searching = Promise.allSettled([searched()]);
  const [recent] = await Promise.allSettled([listed(Date.now() - LISTED_MS)]);
  if (recent.status === 'fulfilled' && recent.value) return recent.value;
  const [search] = await searching;
  if (search.status === 'fulfilled' && search.value) return search.value;
  if (recent.status === 'rejected') throw recent.reason;
  if (search.status === 'fulfilled') return null;
  console.error('[MPP] No answer from the payment search, reading the list instead:', orderId, errorForLog(search.reason));
  return listed(since);
}

/** An agent is waiting for the charge too: each try gets this long, then up to two more follow. */
const CHARGE_LIMITS = { timeout: 30_000, maxNetworkRetries: 2 };

/** While Stripe is still working on a try that ran out of time, its answer is asked for until this long after the start. */
const CHARGE_WITHIN_MS = 80_000;

/** Stripe's answer while an earlier request with the same key is still being worked on. */
const isKeyInUse = (error: unknown) => {
  const { code, statusCode } = (error ?? {}) as { code?: string; statusCode?: number };
  return code === 'idempotency_key_in_use' || statusCode === 409;
};

/** The answer to one charge, within the limits above. Every try has the same key, so Stripe charges once at most. */
async function chargeInTime(charge: (limits: Stripe.RequestOptions) => Promise<Stripe.PaymentIntent>): Promise<Stripe.PaymentIntent> {
  const started = performance.now();
  let limits = CHARGE_LIMITS;
  for (;;) {
    try {
      return await charge(limits);
    } catch (error) {
      const waited = performance.now() - started;
      if (!isKeyInUse(error) || waited < CHARGE_LIMITS.timeout || waited > CHARGE_WITHIN_MS) throw error;
      limits = { ...CHARGE_LIMITS, maxNetworkRetries: 0 };
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

/** Stripe's refusal of an agent's charge, for the log: the address it goes to is sent with it. */
export function chargeErrorForLog(error: unknown, shipping?: MPPShipping): string {
  const buyer: Buyer = { shippingName: shipping?.name, shippingAddress: shipping?.address };
  return orderTextForLog(errorForLog(error), buyer);
}

/**
 * Create and confirm a Stripe PaymentIntent using a Shared Payment Token (SPT)
 * This is the MPP-compliant flow for Stripe Link AI Wallet
 */
export async function createStripePaymentFromSPT(
  spt: string,
  amount: number,
  agentId: string,
  orderId: string,
  email?: string,
  items?: MPPItem[],
  shipping?: MPPShipping
): Promise<PaymentVerificationResult> {
  try {
    const stripe = await getStripeClient();
    if (!stripe) {
      console.error('[MPP] Stripe client not configured');
      return {
        verified: false,
        paymentId: '',
        amount: 0,
        currency: 'usd',
        method: 'stripe-link',
        timestamp: Date.now(),
        error: 'Stripe client not configured',
      };
    }

    console.log('[MPP] Creating PaymentIntent with SPT for agent:', agentId, 'amount:', amount, 'orderId:', orderId);

    // The caller builds orderId from our 402 payment request id (or the token, if the
    // agent left the id out) and the exact order, so a repeat of the same order uses the
    // same key and Stripe returns the first payment instead of charging again.
    const idempotencyKey = orderId;

    // Single PaymentIntent create call with confirm:true per Stripe MPP spec
    // This atomically creates and confirms the payment in one operation
    // When using shared_payment_granted_token, Stripe handles the payment method selection
    const confirmedIntent = await chargeInTime((limits) => stripe.paymentIntents.create(
      {
        amount,
        currency: 'usd',
        confirm: true,
        shared_payment_granted_token: spt,
        metadata: {
          source: 'mpp-agent',
          agentId,
          orderId,
          customerEmail: email || '',
          itemCount: items?.length.toString() || '0',
          // One Stripe value holds at most 500 characters: a long list goes one line per key.
          ...(items ? agentItemsMetadata(items) : { items: '' }),
        },
        receipt_email: email,
        // Stripe's own field, so the address shows on the payment in the Dashboard
        // and reaches the webhook's owner alert.
        shipping,
      } as any,
      { idempotencyKey, ...limits }
    ));

    console.log('[MPP] PaymentIntent created and confirmed, id:', confirmedIntent.id, 'status:', confirmedIntent.status);

    // Verify the payment succeeded
    if (confirmedIntent.status !== 'succeeded') {
      console.warn('[MPP] Payment not succeeded:', confirmedIntent.id, 'status:', confirmedIntent.status);
      return {
        verified: false,
        paymentId: confirmedIntent.id,
        amount: 0,
        currency: confirmedIntent.currency,
        method: 'stripe-link',
        timestamp: Date.now(),
        error: `Payment not succeeded. Status: ${confirmedIntent.status}`,
      };
    }

    console.log('[MPP] Stripe payment completed successfully:', confirmedIntent.id);
    return {
      verified: true,
      paymentId: confirmedIntent.id,
      amount: confirmedIntent.amount,
      currency: confirmedIntent.currency,
      method: 'stripe-link',
      timestamp: confirmedIntent.created * 1000,
    };
  } catch (error) {
    console.error('[MPP] Error creating Stripe payment from SPT:', chargeErrorForLog(error, shipping));
    const stripeError = error as { type?: string; rawType?: string } | null;
    if (stripeError?.type === 'StripeIdempotencyError' || stripeError?.rawType === 'idempotency_error') {
      return {
        verified: false,
        paymentId: '',
        amount: 0,
        currency: 'usd',
        method: 'stripe-link',
        timestamp: Date.now(),
        error: 'This payment request was already used, so this try was not charged. If an earlier try with it went through, that order stands (this is its order id): do not pay again. Only if the earlier try was declined, or to place a separate new order, send the order without payment to get a new payment request, and send its id back in your credential\'s challenge field.',
        alreadyUsed: true,
      };
    }
    if (isKeyInUse(error)) {
      return {
        verified: false,
        paymentId: '',
        amount: 0,
        currency: 'usd',
        method: 'stripe-link',
        timestamp: Date.now(),
        error: 'This order is already being charged. Send the same request again in a moment to get the order.',
        inProgress: true,
      };
    }
    // Only a declined card or a refused request is a clear no. After a lost answer or an error of
    // Stripe's own, the payment may have gone through.
    const unclear = !['StripeCardError', 'StripeInvalidRequestError'].includes(stripeError?.type ?? '');
    return {
      verified: false,
      paymentId: '',
      amount: 0,
      currency: 'usd',
      method: 'stripe-link',
      timestamp: Date.now(),
      error: error instanceof Error ? error.message : 'Unknown error',
      unclear,
    };
  }
}

/**
 * Parse the Authorization: Payment header and extract payment details
 * Format: Authorization: Payment <base64url-encoded-json>
 *
 * Per MPP spec, expects credential envelope:
 * {
 *   "challenge": "...",
 *   "payload": {
 *     "spt": "spt_...",  // Stripe SPT
 *     "method": "stripe"
 *   }
 * }
 */
export function parsePaymentAuthorization(authHeader: string): {
  method: 'stripe-link' | 'tempo' | 'unknown';
  spt?: string; // Shared Payment Token for SPT flow
  payload?: string; // Raw payload for fallback
  challengeId?: string; // The id of our 402 payment request, echoed back by the agent
  challenge?: unknown; // The payment request as echoed: its id alone, or the whole request (mpp-challenge.ts)
} {
  if (!authHeader || !authHeader.startsWith('Payment ')) {
    return { method: 'unknown' };
  }

  try {
    const base64urlPayload = authHeader.substring(8);

    // Decode base64url to JSON
    // Convert base64url back to base64: replace -_ with +/
    const base64Payload = base64urlPayload.replace(/-/g, '+').replace(/_/g, '/');
    // Add padding if needed
    const padded = base64Payload + '='.repeat((4 - base64Payload.length % 4) % 4);
    const decodedJson = Buffer.from(padded, 'base64').toString('utf-8');
    const credential = JSON.parse(decodedJson);

    const challengeId = readChallengeId(credential?.challenge);

    // Check for proper credential envelope with payload.spt (Stripe SPT)
    if (credential.payload?.spt && credential.payload.spt.startsWith('spt_')) {
      console.log('[MPP] Extracted SPT from credential envelope');
      return { method: 'stripe-link', spt: credential.payload.spt, challengeId, challenge: credential.challenge };
    }

    // Fallback: check for direct SPT field (for backwards compatibility)
    if (credential.spt && credential.spt.startsWith('spt_')) {
      console.log('[MPP] Extracted SPT from direct field');
      return { method: 'stripe-link', spt: credential.spt, challengeId, challenge: credential.challenge };
    }

    // Check for Tempo transaction hash
    if (credential.payload?.tempo_tx_hash) {
      return { method: 'tempo', payload: credential.payload.tempo_tx_hash };
    }

    console.warn('[MPP] No recognized payment token in credential envelope');
    return { method: 'unknown' };
  } catch (error) {
    // A JSON error quotes the decoded credential, which can hold a buyer's email.
    console.warn('[MPP] Error parsing Authorization header:', errorForLog(error));
    return { method: 'unknown' };
  }
}

/**
 * The credential echoes our 402 payment request, either as its id or as the whole
 * request object. Returns the id, or undefined if it isn't there.
 */
function readChallengeId(challenge: unknown): string | undefined {
  const id =
    typeof challenge === 'string'
      ? challenge
      : challenge && typeof challenge === 'object' && typeof (challenge as { id?: unknown }).id === 'string'
        ? (challenge as { id: string }).id
        : undefined;
  return id && id.length <= 200 ? id : undefined;
}
