import { getProductByHandle, isSameId } from '@/app/lib/catalog';
import { getStripeClient } from '@/app/lib/stripe-client';
import { createStripePaymentFromSPT, parsePaymentAuthorization } from '@/app/lib/mpp-payment-verifier';
import { getOrder, saveOrder, type MPPOrder } from '@/app/lib/mpp-order-store';
import { errorForLog } from '@/app/lib/log-safe';
import { createHash } from 'crypto';
import { getClothingSizes, isClothing } from '@/app/lib/sizes';
import { SHIPPING_COUNTRIES } from '@/app/lib/store-checkout';
import { shipsTo } from '@/app/lib/shipping';
import { cartShippingCountries, isUsOnly, usOnlyNote } from '@/app/lib/us-only';
import type { MPPItem, MPPOrderConfirmation, MPPPaymentChallenge, MPPPurchaseRequest, MPPShipping } from '@/app/types/mpp';
import { NextRequest, NextResponse } from 'next/server';

const MAX_QUANTITY_PER_ITEM = 20;

const NEW_REQUEST_HINT =
  "To pay with another card, send the order without payment to get a new payment request, and send its id back in your credential's challenge field.";

/**
 * Reads the dry-run flag from the body (dry_run or dryRun) and the query string. A value it
 * doesn't understand is refused rather than read as "no", because "no" means a real charge.
 */
function readDryRun(body: Record<string, unknown>, query: URLSearchParams): boolean | { error: string } {
  const values: unknown[] = [body.dry_run, body.dryRun];
  for (const name of ['dry_run', 'dryRun']) {
    const value = query.get(name);
    if (value !== null) values.push(value);
  }
  let dryRun = false;
  for (const value of values) {
    if (value === undefined || value === null) continue;
    const text = String(value).trim().toLowerCase();
    if (['true', '1', 'yes', ''].includes(text)) dryRun = true;
    else if (!['false', '0', 'no'].includes(text)) {
      return { error: 'dry_run must be true or false. Nothing was charged.' };
    }
  }
  return dryRun;
}

/** One priced line of an agent order. */
type PricedLine = {
  handle: string;
  variantId: string;
  quantity: number;
  price: number;
  title: string;
  size?: string;
  color?: string;
};

/** Checks the request shape, keeping only the fields we use. */
function parsePurchaseRequest(raw: unknown): MPPPurchaseRequest | { error: string } {
  if (!raw || typeof raw !== 'object') return { error: 'Request body must be a JSON object' };
  const { items, agentId, email } = raw as Record<string, unknown>;
  const shapeError = {
    error: `\`items\` must be a non-empty array of { handle, variantId, quantity (1-${MAX_QUANTITY_PER_ITEM}), size }; tees and hoodies need a size`,
  };
  if (!Array.isArray(items) || items.length === 0) return shapeError;

  const parsedItems: MPPItem[] = [];
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') return shapeError;
    const { handle, variantId, quantity, size } = entry as Record<string, unknown>;
    if (typeof handle !== 'string' || !handle || typeof variantId !== 'string' || !variantId) return shapeError;
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY_PER_ITEM) {
      return shapeError;
    }
    parsedItems.push({ handle, variantId, quantity, size: typeof size === 'string' && size ? size : undefined });
  }

  const parsedShipping = parseShipping((raw as Record<string, unknown>).shipping);
  if (parsedShipping && 'error' in parsedShipping) return parsedShipping;

  return {
    items: parsedItems,
    agentId: typeof agentId === 'string' && agentId ? agentId.slice(0, 100) : undefined,
    email: typeof email === 'string' && email ? email.slice(0, 254) : undefined,
    shipping: parsedShipping,
  };
}

const SHIPPING_ERROR =
  `\`shipping\` must be { name, address: { line1, line2?, city, state, postal_code, country } } with country ${SHIPPING_COUNTRIES.join(' or ')}`;

/** Checks the shipping address. Returns undefined when none was sent. */
function parseShipping(raw: unknown): MPPShipping | { error: string } | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object') return { error: SHIPPING_ERROR };
  const { name, address } = raw as Record<string, unknown>;
  if (!address || typeof address !== 'object') return { error: SHIPPING_ERROR };
  const fields = address as Record<string, unknown>;

  // Trimmed, non-empty, and short enough for Stripe's address fields.
  const text = (value: unknown, max: number) =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;

  const parsed = {
    name: text(name, 100),
    line1: text(fields.line1, 200),
    line2: text(fields.line2, 200),
    city: text(fields.city, 100),
    state: text(fields.state, 100),
    postal_code: text(fields.postal_code, 20),
    country: text(fields.country, 2)?.toUpperCase(),
  };
  const { name: shipName, line1, city, state, postal_code, country } = parsed;
  if (!shipName || !line1 || !city || !state || !postal_code || !country) return { error: SHIPPING_ERROR };
  if (!(SHIPPING_COUNTRIES as readonly string[]).includes(country)) {
    return { error: `We only ship to ${SHIPPING_COUNTRIES.join(' and ')}` };
  }

  return {
    name: shipName,
    address: { line1, line2: parsed.line2, city, state, postal_code, country },
  };
}

/**
 * MPP Purchase Endpoint (Machine Payments Protocol)
 *
 * Implements the proper MPP flow per paymentauth.org spec:
 *
 * 1. Client sends POST with items
 * 2. Server validates and returns 402 with WWW-Authenticate header
 * 3. Client obtains SPT (Shared Payment Token) from wallet
 * 4. Client retries with Authorization: Payment header (base64url-encoded SPT)
 * 5. Server creates/confirms PaymentIntent and returns 200 with order
 *
 * Dry run: `"dry_run": true` in the body (or `?dry_run=1`) runs the same checks and pricing,
 * and answers 200 with what the order would cost. With an Authorization header it also says
 * whether the credential would be accepted. Nothing is charged, saved or emailed, and Stripe
 * is never called.
 */

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const parsed = parsePurchaseRequest(body);
    if ('error' in parsed) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    const { items, agentId = 'unknown-agent', email } = parsed;
    let { shipping } = parsed;

    console.log('[MPP] Purchase request from agent:', agentId, 'items:', items.length);

    // Validate items and calculate total
    let totalAmount = 0;
    const lineItems: PricedLine[] = [];
    // Digital goods have nothing to ship. Tracked so a five-cent download
    // doesn't get $9.99 of freight bolted onto it (see the shipping rule below).
    let requiresShipping = false;
    // Where each line can ship, from the catalog's product and variant color (us-only.ts).
    const shippingLines: Array<{ handle: string; color?: string }> = [];
    const usOnlyItems: string[] = [];

    for (const item of items) {
      const product = getProductByHandle(item.handle);
      if (!product) {
        console.warn('[MPP] Product not found:', item.handle);
        return NextResponse.json({ error: `Product not found: ${item.handle}` }, { status: 404 });
      }

      const variant = product.variants?.edges?.find(
        (edge: any) => isSameId(edge.node.id, item.variantId)
      )?.node;

      if (!variant) {
        console.warn('[MPP] Variant not found:', item.variantId);
        return NextResponse.json({ error: `Variant not found: ${item.variantId}` }, { status: 404 });
      }

      // Tees and hoodies are printed to order, so an order without a size can't be filled.
      // Each garment blank has its own sizes (some sweatshirts start at S), as in the store checkout.
      if (isClothing(product.productType, product.tags)) {
        const sizes = getClothingSizes(product);
        if (!item.size) {
          return NextResponse.json({ error: `Choose a size for ${product.title}: ${sizes.join(', ')}` }, { status: 400 });
        }
        if (!sizes.includes(item.size)) {
          return NextResponse.json(
            { error: `${product.title} comes in ${sizes.join(', ')}; ${item.size.slice(0, 10)} isn't one of them` },
            { status: 400 }
          );
        }
      } else {
        delete item.size;
      }

      if (!variant.availableForSale) {
        console.warn('[MPP] Variant not available:', item.variantId);
        return NextResponse.json({ error: `Variant not available: ${item.variantId}` }, { status: 400 });
      }

      const isDigital = (product.tags || []).some(
        (tag: string) => tag.toLowerCase() === 'digital'
      );
      if (!isDigital) {
        requiresShipping = true;
      }

      const variantColor = variant.selectedOptions?.find(
        (option: { name: string; value: string }) => option.name.toLowerCase() === 'color'
      )?.value;
      shippingLines.push({ handle: product.handle, color: variantColor });
      if (isUsOnly(product.handle, variantColor)) {
        usOnlyItems.push(variantColor ? `${product.title} in ${variantColor}` : product.title);
      }

      const price = parseFloat(variant.price.amount);
      const itemTotal = price * item.quantity;
      totalAmount += itemTotal;

      lineItems.push({
        handle: item.handle,
        variantId: item.variantId,
        quantity: item.quantity,
        price,
        title: product.title,
        size: item.size,
        color: variant.selectedOptions?.find((option: { name: string }) => option.name.toLowerCase() === 'color')?.value,
      });
    }

    // Add shipping. Orders that are entirely digital ship nothing and are
    // charged nothing for freight — otherwise the $0.05 machine-payable sticker
    // would settle at $10.04 and stop being a cheap way to exercise the protocol.
    // A physical order without an address can't be fulfilled; digital orders don't keep one.
    if (requiresShipping && !shipping) {
      return NextResponse.json({ error: `This order ships, so it needs a shipping address. ${SHIPPING_ERROR}` }, { status: 400 });
    }
    if (!requiresShipping) shipping = undefined;
    // Same rule as the Stripe checkout: a color we can't get to Canada within two weeks ships to the US only.
    if (shipping && !shipsTo(shipping.address.country, cartShippingCountries(shippingLines))) {
      return NextResponse.json({ error: usOnlyNote(usOnlyItems) }, { status: 400 });
    }

    const shippingCost = requiresShipping && totalAmount < 50 ? 9.99 : 0;
    const amountInCents = Math.round((totalAmount + shippingCost) * 100);
    console.log('[MPP] Order totals - items:', totalAmount.toFixed(2), 'shipping:', shippingCost.toFixed(2));

    // Check for Authorization: Payment header (second step of flow)
    const authHeader = request.headers.get('Authorization');

    // A dry run stops here, before Stripe: it only reports what would happen.
    const dryRun = readDryRun(body as Record<string, unknown>, request.nextUrl.searchParams);
    if (typeof dryRun === 'object') {
      return NextResponse.json({ error: dryRun.error }, { status: 400 });
    }
    if (dryRun) {
      return dryRunAnswer(lineItems, items, totalAmount, shippingCost, amountInCents, email, shipping, authHeader);
    }

    if (authHeader) {
      console.log('[MPP] Payment authorization header received, processing payment');
      return handlePaymentAuthorization(authHeader, items, lineItems, amountInCents, agentId, email, shipping);
    }

    // First step: return 402 Payment Required with payment challenge
    console.log('[MPP] Returning 402 Payment Required challenge');
    return handlePaymentChallenge(items, totalAmount, shippingCost, amountInCents, agentId);
  } catch (error) {
    console.error('[MPP] Error in purchase endpoint:', errorForLog(error));
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * Handle initial payment challenge (402 response)
 * Returns proper MPP protocol response with WWW-Authenticate header
 */
async function handlePaymentChallenge(
  items: MPPPurchaseRequest['items'],
  subtotal: number,
  shipping: number,
  amountInCents: number,
  agentId: string
) {
  try {
    const stripe = await getStripeClient();
    if (!stripe) {
      console.error('[MPP] Stripe client not configured');
      return NextResponse.json({ error: 'Stripe not configured' }, { status: 500 });
    }

    const amount = amountInCents;

    // Create a payment reference ID
    const paymentId = `pi_mpp_${Date.now()}_${Math.random().toString(36).substring(7)}`;

    // Get Stripe network ID (required for link-cli mpp decode to work properly)
    const networkId = process.env.STRIPE_NETWORK_ID?.trim();
    if (!networkId) {
      console.error('[MPP] STRIPE_NETWORK_ID environment variable not configured');
      return NextResponse.json({ error: 'Server misconfiguration: STRIPE_NETWORK_ID not set' }, { status: 500 });
    }

    // Prepare request details for base64url encoding
    // Include methodDetails with networkId so link-cli mpp decode can extract it from the request
    const requestDetails = {
      id: paymentId,
      amount: amount.toString(), // link-cli expects amount as string
      currency: 'usd',
      description: `Purchase ${items.length} item(s) from a-ok.ai`,
      items,
      agentId,
      timestamp: Date.now().toString(), // link-cli expects timestamp as string
      methodDetails: {
        networkId,
        paymentMethodTypes: ['card'],
      },
    };

    // Encode request details in base64url (not base64)
    const base64Request = Buffer.from(JSON.stringify(requestDetails)).toString('base64');
    // Convert base64 to base64url: replace +/= with -_
    const base64urlRequest = base64Request.replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');

    // Create the payment challenge response
    // Note: methodDetails.networkId is now in the base64url-encoded request for link-cli mpp decode to read
    const challenge: MPPPaymentChallenge = {
      id: paymentId,
      request: base64urlRequest,
      amount,
      currency: 'USD',
      description: `Purchase ${items.length} item(s) from a-ok.ai`,
      paymentMethods: {
        stripe: {
          method: 'stripe',
          intent: 'charge',
        },
      },
    };

    console.log('[MPP] Payment challenge created:', paymentId, 'networkId:', networkId);

    // Build WWW-Authenticate header per MPP spec with realm and base64url request
    const wwwAuthenticateHeader = `Payment realm="a-ok.ai", id="${paymentId}", method="stripe", intent="charge", request="${base64urlRequest}"`;

    // Return 402 with proper MPP headers
    return NextResponse.json(challenge, {
      status: 402,
      headers: {
        'WWW-Authenticate': wwwAuthenticateHeader,
        'Content-Type': 'application/json',
      },
    });
  } catch (error) {
    console.error('[MPP] Error creating payment challenge:', errorForLog(error));
    return NextResponse.json({ error: 'Failed to create payment challenge' }, { status: 500 });
  }
}

/**
 * Handle payment authorization with SPT (second step)
 * Creates PaymentIntent, confirms with SPT, and returns order confirmation
 */
async function handlePaymentAuthorization(
  authHeader: string,
  items: MPPPurchaseRequest['items'],
  lineItems: PricedLine[],
  amountInCents: number,
  agentId: string,
  email?: string,
  shipping?: MPPShipping
): Promise<NextResponse> {
  try {
    // Parse the SPT from base64url-encoded Authorization header
    const { method, spt, challengeId } = parsePaymentAuthorization(authHeader);

    if (method !== 'stripe-link' || !spt) {
      console.warn('[MPP] Invalid authorization method or missing SPT:', method);
      return NextResponse.json({ error: 'Invalid payment authorization' }, { status: 400 });
    }

    console.log('[MPP] Processing SPT payment for agent:', agentId);

    const refusal = needsPaymentRequestId(challengeId, email, shipping);
    if (refusal) {
      return NextResponse.json({ error: refusal }, { status: 400 });
    }

    // The order id comes from our 402 payment request and the exact order. An agent that
    // tries again after a timeout or an error gets the same order id, even with a new token.
    // The order id is also the key Stripe uses to spot a repeat, so a repeat returns the
    // first payment (or is refused) instead of charging the card a second time.
    const orderId = buildOrderId(paymentRefFor(challengeId), amountInCents, items, email, shipping);

    // Stripe only remembers a request for 24 hours. If we already saved this order,
    // answer with it and don't charge again.
    const existing = await getOrder(orderId);
    if (existing && existing.status === 'completed') {
      console.log('[MPP] Repeat of a completed order, not charging again:', orderId);
      return orderConfirmation(orderId, existing.paymentIntentId, existing.amount, existing.items, {
        repeat: true,
        message: challengeId
          ? 'Already paid: this is the order from your first try. Nothing new was charged.'
          : 'Already paid: an order with the same items, email and address was paid before, so nothing new was charged. If that was your first try, this is its order. To buy the same items again, send the id of a new payment request (from a fresh 402 answer) in the credential\'s challenge field.',
      });
    }

    // Create and confirm PaymentIntent with SPT
    const paymentResult = await createStripePaymentFromSPT(
      spt,
      amountInCents,
      agentId,
      orderId,
      email,
      items,
      shipping
    );

    if (!paymentResult.verified) {
      if (paymentResult.alreadyUsed) {
        console.warn('[MPP] Payment request reused with different payment details:', orderId);
        return NextResponse.json({ error: paymentResult.error, orderId }, { status: 409 });
      }
      if (paymentResult.inProgress) {
        console.warn('[MPP] Same order already being charged:', orderId);
        return NextResponse.json(
          { error: paymentResult.error, orderId },
          { status: 409, headers: { 'Retry-After': '2' } }
        );
      }
      console.error('[MPP] Payment verification failed:', errorForLog(paymentResult.error));
      // Stripe remembers this result under the order's key, so another card needs a new key.
      return NextResponse.json(
        { error: `${paymentResult.error || 'Payment failed'}. ${NEW_REQUEST_HINT}`, orderId },
        { status: 401 }
      );
    }

    console.log('[MPP] Payment verified successfully:', paymentResult.paymentId);

    // Save order record
    const order: MPPOrder = {
      orderId,
      paymentIntentId: paymentResult.paymentId,
      agentId,
      email,
      items,
      shipping,
      amount: amountInCents,
      currency: 'USD',
      paymentMethod: 'stripe-spt',
      status: 'completed',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      metadata: {
        lineItemCount: lineItems.length.toString(),
      },
    };

    // The card has been charged by now, so a failed save must not turn into a "failed"
    // answer: the agent would try again. The payment and its webhook still record the
    // order in Stripe and email the owner.
    try {
      await saveOrder(order);
      console.log('[MPP] Order saved:', orderId);
    } catch (saveError) {
      console.error('[MPP] Charged but could not save order record:', orderId, errorForLog(saveError));
    }

    return orderConfirmation(orderId, paymentResult.paymentId, amountInCents, items);
  } catch (error) {
    console.error('[MPP] Error processing payment authorization:', errorForLog(error));
    return NextResponse.json({ error: 'Payment processing failed' }, { status: 500 });
  }
}

/**
 * What ties a payment to one order. Normally our 402 payment request id, which the payment
 * protocol has the agent send back. An agent that leaves it out (some send only the payment
 * token) is matched on the order itself: the same items, sizes, email and address. The token
 * is never part of it, so an agent that times out and retries with a new token reaches the
 * same order and isn't charged twice. Buying the same order again then needs the id of a new
 * payment request.
 */
function paymentRefFor(challengeId: string | undefined): string {
  return challengeId ? `challenge:${challengeId}` : 'order-contents';
}

/**
 * Without our payment request id, an order is matched on its contents, which must then say
 * who is buying (an email or an address); otherwise two agents buying the same digital item
 * would be taken for one. Returns the refusal, or null when the order can go ahead.
 */
function needsPaymentRequestId(challengeId: string | undefined, email?: string, shipping?: MPPShipping): string | null {
  if (challengeId || email || shipping) return null;
  return 'Send back the id of our payment request in your credential\'s challenge field (or include an email), so a retry is never charged twice. Nothing was charged.';
}

/** Same payment request and same order always give the same id; anything different gives a new one. */
function buildOrderId(
  paymentRef: string,
  amountInCents: number,
  items: MPPPurchaseRequest['items'],
  email?: string,
  shipping?: MPPShipping
): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([paymentRef, amountInCents, items, email ?? '', shipping ?? null]))
    .digest('hex');
  return `mpp_${digest.slice(0, 32)}`;
}

function orderConfirmation(
  orderId: string,
  paymentId: string,
  amountInCents: number,
  items: MPPPurchaseRequest['items'],
  repeat?: { repeat: true; message: string }
): NextResponse {
  const confirmation: MPPOrderConfirmation = {
    orderId,
    status: 'completed',
    amount: amountInCents / 100,
    currency: 'USD',
    paymentMethod: 'stripe-spt',
    paymentId,
    items,
    message: repeat?.message ?? 'Order completed successfully',
    ...(repeat ? { repeat: true } : {}),
  };

  return NextResponse.json(confirmation, {
    status: 200,
    headers: {
      'Payment-Receipt': `receipt-${orderId}`,
      'Content-Type': 'application/json',
    },
  });
}

/**
 * The answer to a dry run: what the order would cost and, if the agent sent its payment
 * credential, whether it would be accepted and which order it would be. Calls nothing outside.
 */
function dryRunAnswer(
  lineItems: PricedLine[],
  items: MPPPurchaseRequest['items'],
  subtotal: number,
  shippingCost: number,
  amountInCents: number,
  email: string | undefined,
  shipping: MPPShipping | undefined,
  authHeader: string | null
): NextResponse {
  const subtotalCents = Math.round(subtotal * 100);
  const quote = {
    dry_run: true,
    would_create: authHeader ? 'stripe_payment' : 'payment_request',
    currency: 'usd',
    line_items: lineItems.map((line) => ({
      name: line.title,
      handle: line.handle,
      quantity: line.quantity,
      unit_amount_cents: Math.round(line.price * 100),
      variant_id: line.variantId,
      ...(line.size ? { size: line.size } : {}),
      ...(line.color ? { color: line.color } : {}),
    })),
    subtotal_cents: subtotalCents,
    shipping_cents: Math.round(shippingCost * 100),
    // No tax is added on this route: this is the amount the payment request asks for.
    total_cents: amountInCents,
    shipping_countries: [...SHIPPING_COUNTRIES],
    ships_to: shipping ? shipping.address.country : null,
  };

  if (!authHeader) {
    return NextResponse.json({
      ...quote,
      note: 'Dry run: nothing was charged, saved or emailed. Send the same request without dry_run to get the 402 payment request, then pay it with an Authorization: Payment header. To test that step too, send the header with dry_run.',
    });
  }

  const { method, spt, challengeId } = parsePaymentAuthorization(authHeader);
  const refusal = method === 'stripe-link' && spt ? needsPaymentRequestId(challengeId, email, shipping) : null;
  if (refusal) {
    return NextResponse.json({ dry_run: true, error: refusal }, { status: 400 });
  }
  if (method !== 'stripe-link' || !spt) {
    return NextResponse.json(
      {
        dry_run: true,
        error: 'Invalid payment authorization: expected Authorization: Payment <base64url JSON with "challenge" (our payment request id) and "payload": { "spt": "spt_..." }>',
      },
      { status: 400 }
    );
  }

  return NextResponse.json({
    ...quote,
    payment: {
      // Only the credential's form is checked here; Stripe checks the card itself when you pay.
      credential_format_ok: true,
      payment_request_id_sent: Boolean(challengeId),
      order_id: buildOrderId(paymentRefFor(challengeId), amountInCents, items, email, shipping),
      ...(challengeId
        ? {}
        : {
            warning:
              'No payment request id in the credential. The order is matched on its contents instead, so a retry is never charged twice, but buying the same order again needs the id of a new payment request in the challenge field.',
          }),
    },
    note: "Dry run: the credential's form was checked but the credential was not used, so the card itself wasn't checked. Nothing was charged, saved or emailed. Send the same request without dry_run to pay; if this order was already paid, that returns it instead of charging again.",
  });
}
