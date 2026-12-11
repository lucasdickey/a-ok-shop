import { getProductByHandle, isSameId } from '@/app/lib/catalog';
import { getStripeClient } from '@/app/lib/stripe-client';
import { createStripePaymentFromSPT, parsePaymentAuthorization } from '@/app/lib/mpp-payment-verifier';
import { getOrder, saveOrder, type MPPOrder } from '@/app/lib/mpp-order-store';
import { errorForLog } from '@/app/lib/log-safe';
import { createHash } from 'crypto';
import { getClothingSizes, isClothing, sizesInColor } from '@/app/lib/sizes';
import { SHIPPING_COUNTRIES } from '@/app/lib/store-checkout';
import { shipsTo } from '@/app/lib/shipping';
import { cartShippingCountries, isUsOnly, usOnlyNote } from '@/app/lib/us-only';
import {
  europeNote,
  europeShippingCents,
  isEuropeCountry,
  openEuropeCountries,
  shipsToEurope,
} from '@/app/lib/europe';
import type { MPPItem, MPPOrderConfirmation, MPPPaymentChallenge, MPPPurchaseRequest, MPPShipping } from '@/app/types/mpp';
import { NextRequest, NextResponse } from 'next/server';

const MAX_QUANTITY_PER_ITEM = 20;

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

/** Where an agent may send an order: the US and Canada, and any European country whose setting is on (europe.ts). */
function shippingCountries(): string[] {
  return [...SHIPPING_COUNTRIES, ...openEuropeCountries()];
}

/** The address rule in words. While no European country is open it is SHIPPING_ERROR, as it always was. */
function shippingError(): string {
  const countries = shippingCountries();
  if (countries.length === SHIPPING_COUNTRIES.length) return SHIPPING_ERROR;
  return `\`shipping\` must be { name, address: { line1, line2?, city, state (US and CA), postal_code, country } } with country ${countries.slice(0, -1).join(', ')} or ${countries[countries.length - 1]}`;
}

/**
 * The three-letter codes (ISO 3166-1 alpha-3) of the countries the shop can ship to, the US and Canada
 * and each European country it has a setting for (europe.ts), so an agent that sends "USA" or "CAN" is
 * read as US or CA. Whether a European country is open is checked after, as for its two-letter code.
 */
const THREE_LETTER_CODES: Readonly<Record<string, string>> = {
  USA: 'US',
  CAN: 'CA',
  GBR: 'GB',
  NLD: 'NL',
  DEU: 'DE',
  NOR: 'NO',
};

/**
 * The address's country as a two-letter code, read whole: " us " is US, "UK" is GB (the standard
 * code), and the three-letter code of a country we can ship to is its two-letter one ("USA" is US).
 * Anything else, like a country's name, is null, never cut to its first two letters: "Northern
 * Ireland" isn't Norway (NO), nor "Denmark" Germany (DE), nor "Cambodia" Canada.
 * Undefined when no country was sent.
 */
function parseCountry(value: unknown): string | null | undefined {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return undefined;
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  if (Object.hasOwn(THREE_LETTER_CODES, code)) return THREE_LETTER_CODES[code];
  if (!/^[A-Z]{2}$/.test(code)) return null;
  return code === 'UK' ? 'GB' : code;
}

/** Checks the shipping address. Returns undefined when none was sent. */
function parseShipping(raw: unknown): MPPShipping | { error: string } | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object') return { error: shippingError() };
  const { name, address } = raw as Record<string, unknown>;
  if (!address || typeof address !== 'object') return { error: shippingError() };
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
  };
  const country = parseCountry(fields.country);
  if (country === null) {
    const allowed = shippingCountries();
    return {
      error: `\`shipping.address.country\` must be a two-letter country code, not a name: ${allowed.slice(0, -1).join(', ')} or ${allowed[allowed.length - 1]}`,
    };
  }
  const { name: shipName, line1, city, state, postal_code } = parsed;
  // A state or province is needed for the US and Canada; European addresses (europe.ts) have none to give,
  // and Printful takes them without one.
  const needsState = !(isEuropeCountry(country) && openEuropeCountries().includes(country));
  if (!shipName || !line1 || !city || (needsState && !state) || !postal_code || !country) return { error: shippingError() };
  const allowed = shippingCountries();
  if (!allowed.includes(country)) {
    return { error: `We only ship to ${allowed.slice(0, -1).join(allowed.length > 2 ? ', ' : ' ')}${allowed.length > 2 ? ',' : ''} and ${allowed[allowed.length - 1]}` };
  }

  return {
    name: shipName,
    address: { line1, line2: parsed.line2, city, state: state ?? '', postal_code, country },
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
    const lineItems: Array<{ handle: string; variantId: string; quantity: number; price: number }> = [];
    // Digital goods have nothing to ship. Tracked so a five-cent download
    // doesn't get $9.99 of freight bolted onto it (see the shipping rule below).
    let requiresShipping = false;
    // Where each line can ship, from the catalog's product and variant color (us-only.ts).
    const shippingLines: Array<{ handle: string; color?: string }> = [];
    const lineTitles: string[] = [];
    // Digital lines ship nothing, so they never keep an order from a country.
    const lineDigital: boolean[] = [];
    const usOnlyItems: string[] = [];

    for (const item of items) {
      const product = getProductByHandle(item.handle);
      if (!product) {
        console.warn('[MPP] Product not found:', item.handle);
        return NextResponse.json({ error: `Product not found: ${item.handle}` }, { status: 404 });
      }

      let variant = product.variants?.edges?.find(
        (edge: any) => isSameId(edge.node.id, item.variantId)
      )?.node;

      if (!variant) {
        console.warn('[MPP] Variant not found:', item.variantId);
        return NextResponse.json({ error: `Variant not found: ${item.variantId}` }, { status: 404 });
      }

      // Tees and hoodies are printed to order, so an order without a size can't be filled,
      // and only in the sizes this garment's blank comes in (the sweatshirts and Gildan hoodies start at S).
      if (isClothing(product.productType, product.tags)) {
        const sizes = getClothingSizes(product);
        if (!item.size) {
          return NextResponse.json({ error: `Choose a size for ${product.title}: ${sizes.join(', ')}` }, { status: 400 });
        }
        if (!sizes.includes(item.size)) {
          return NextResponse.json({ error: `${product.title} comes in ${sizes.join(', ')}` }, { status: 400 });
        }
        // The size is sent apart from the variant, so check it is sold in this variant's color
        // (White XS is off sale while Printful is out of it): app/lib/sizes.ts, sizesInColor.
        const optionOf = (node: any, name: string): string | undefined =>
          node.selectedOptions?.find((option: { name: string; value: string }) => option.name.toLowerCase() === name)?.value;
        const color = optionOf(variant, 'color');
        const inColor = sizesInColor(
          sizes,
          product.variants.edges.map((edge: any) => ({
            color: optionOf(edge.node, 'color'),
            size: optionOf(edge.node, 'size'),
            available: edge.node.availableForSale,
          })),
          color
        );
        if (!inColor.includes(item.size)) {
          const where = color ? ` in ${color}` : '';
          return NextResponse.json(
            { error: `${product.title}${where} comes in ${inColor.join(', ')}` },
            { status: 400 }
          );
        }
        // Use the variant of this color in the size chosen, as the store checkout does, so the
        // order's variant, SKU and size agree and Printful can take it without a hand order
        // (planPrintfulOrder refuses a line whose variant is another size). A product whose
        // variants carry no size keeps the variant sent.
        const sized = product.variants.edges.find(
          (edge: any) => optionOf(edge.node, 'color') === color && optionOf(edge.node, 'size') === item.size
        )?.node;
        if (sized && !isSameId(sized.id, variant.id)) {
          variant = sized;
          item.variantId = sized.id;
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
      lineTitles.push(product.title);
      lineDigital.push(isDigital);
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
      });
    }

    // Add shipping. Orders that are entirely digital ship nothing and are
    // charged nothing for freight — otherwise the $0.05 machine-payable sticker
    // would settle at $10.04 and stop being a cheap way to exercise the protocol.
    // A physical order without an address can't be fulfilled; digital orders don't keep one.
    if (requiresShipping && !shipping) {
      return NextResponse.json({ error: `This order ships, so it needs a shipping address. ${shippingError()}` }, { status: 400 });
    }
    if (!requiresShipping) shipping = undefined;
    // A European address (only possible while its setting is on): every line must be one that may go
    // there, and the order pays that country's shipping, the same rule as the Stripe checkout.
    const europe = shipping && isEuropeCountry(shipping.address.country) ? shipping.address.country : null;
    if (europe) {
      const refused = shippingLines
        .map((line, i) => ({ ...line, title: lineTitles[i], digital: lineDigital[i] }))
        .filter((line) => !line.digital && !shipsToEurope(europe, line.handle, line.color))
        .map((line) => (line.color ? `${line.title} in ${line.color}` : line.title));
      if (refused.length > 0) return NextResponse.json({ error: europeNote(europe, refused) }, { status: 400 });
    }
    // Same rule as the Stripe checkout: a color we can't get to Canada within two weeks ships to the US only.
    if (shipping && !europe && !shipsTo(shipping.address.country, cartShippingCountries(shippingLines))) {
      return NextResponse.json({ error: usOnlyNote(usOnlyItems) }, { status: 400 });
    }

    const shippingCost = europe
      ? europeShippingCents(europe, Math.round(totalAmount * 100)) / 100
      : requiresShipping && totalAmount < 50 ? 9.99 : 0;
    const amountInCents = Math.round((totalAmount + shippingCost) * 100);
    console.log('[MPP] Order totals - items:', totalAmount.toFixed(2), 'shipping:', shippingCost.toFixed(2));

    // Check for Authorization: Payment header (second step of flow)
    const authHeader = request.headers.get('Authorization');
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
  lineItems: Array<{ handle: string; variantId: string; quantity: number; price: number }>,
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

    // The order id comes from our 402 payment request (or, if the agent didn't echo it,
    // the payment token) and the exact order. An agent that tries again after a timeout
    // or an error gets the same order id, even with a new token. The order id is also the
    // key Stripe uses to spot a repeat, so a repeat returns the first payment (or is
    // refused) instead of charging the card a second time.
    const orderId = buildOrderId(challengeId ? `challenge:${challengeId}` : `token:${spt}`, amountInCents, items, email, shipping);

    // Stripe only remembers a request for 24 hours. If we already saved this order,
    // answer with it and don't charge again.
    const existing = await getOrder(orderId);
    if (existing && existing.status === 'completed') {
      console.log('[MPP] Repeat of a completed order, not charging again:', orderId);
      return orderConfirmation(orderId, existing.paymentIntentId, existing.amount, existing.items);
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
      return NextResponse.json({ error: paymentResult.error || 'Payment failed' }, { status: 401 });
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
  items: MPPPurchaseRequest['items']
): NextResponse {
  const confirmation: MPPOrderConfirmation = {
    orderId,
    status: 'completed',
    amount: amountInCents / 100,
    currency: 'USD',
    paymentMethod: 'stripe-spt',
    paymentId,
    items,
    message: 'Order completed successfully',
  };

  return NextResponse.json(confirmation, {
    status: 200,
    headers: {
      'Payment-Receipt': `receipt-${orderId}`,
      'Content-Type': 'application/json',
    },
  });
}
