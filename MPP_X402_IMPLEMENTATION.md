# Stripe MPP and x402 Protocol Implementation (Prototype)

This document outlines the implementation of the Stripe Machine Payments Protocol (MPP) and the x402 protocol within the A-OK Shop. These protocols allow AI agents to shop for products and perform machine-to-machine payments using the HTTP 402 "Payment Required" status code.

## Protocol Overview

### Stripe MPP (Machine Payments Protocol)
MPP is an open standard co-authored by Stripe and Tempo. It embeds payment negotiation directly into HTTP requests. When a resource (like a product) requires payment, the server returns a 402 status code with a `WWW-Authenticate: Payment` header and a JSON body holding the payment request's `id`, the amount and the supported payment methods. The agent pays, then sends the same request again with an `Authorization: Payment` credential that names that `id`.

### x402 Protocol
Similar to MPP, x402 is a protocol for internet payments that leverages the HTTP 402 status code. It is backed by Coinbase and Stripe, focusing on protocol minimization and embedding payments directly into HTTP requests, often using cryptocurrency on networks like Base.

## Wallet & Payment Address Management

The store holds no wallet and hands out no payment addresses. The wallet is the agent's: it grants a Stripe Shared Payment Token (`spt_...`) for the amount in the 402 payment request.

- **Charging**: on the second request the store creates and confirms a Stripe PaymentIntent with that token, in US dollars, for the amount it priced itself. The token's own amount and currency are never trusted.
- **Settlement**: Stripe settles the payment into the merchant account like any card payment, and the store's Stripe webhook records the order.
- **Crypto deposit addresses** (PaymentIntents in `mode: 'deposit'`, paid on-chain) are not used today; they are on the roadmap below.

## Endpoints

Three addresses make up the flow today. All prices are in US dollars, and physical orders ship to the US and Canada only.

### 1. Agentic Product Feed
**Endpoint**: `GET /api/mpp/products`

Returns the products in a machine-readable format, with each variant's id, price and availability, and the address to buy from (`/api/mpp/purchase`). `GET /api/mpp/catalog` returns the same products with their handles, options and images.

### 2. Purchase
**Endpoint**: `POST /api/mpp/purchase`

The body names what to buy and where it goes:

```json
{
  "items": [
    { "handle": "a-ok-sovereign-tee", "variantId": "gid://a-ok/ProductVariant/47200000000932", "quantity": 1, "size": "M" }
  ],
  "shipping": {
    "name": "Ada Lovelace",
    "address": { "line1": "1 Main St", "city": "Portland", "state": "OR", "postal_code": "97201", "country": "US" }
  },
  "email": "buyer@example.com",
  "agentId": "my-agent"
}
```

- `items` is required: `handle` and `variantId` come from the catalog, `quantity` is 1 to 20, and tees and hoodies need a `size` that the garment comes in.
- `shipping` is required when anything in the order ships; country is `US` or `CA`.
- `email` (for the receipt) and `agentId` (to tell agents apart in our records) are optional.
- `color` on an item is optional. The variant already decides the color, so if you send one it must be that variant's color (in any capitals); another color is refused, naming the `variantId` to send for it. `currency` is optional and must be `USD`, the only currency the shop charges in.
- Any other field, at any level, is refused with `400`, naming it, and nothing is charged: a misspelt or guessed test flag never turns into a payment. Query parameters other than `dry_run` are refused the same way, except Vercel's preview-access parameters (`x-vercel-protection-bypass`, `x-vercel-set-bypass-cookie`) and the tracking tags `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` and `utm_id`, which are let through unless their value reads like a test: a test word (`utm_campaign=test`), one with digits (`test1`, `demo2`), one run into a word of buying (`testpurchase`, `ordertest`), or `qa`, `staging`, `tst` or `dummy`. Any other `utm_` name (`utm_test`, `utm_sandbox`) is refused.

**Dry run (to test without paying)**: send `"dry_run": true` in the body, or `?dry_run=1`. The shop runs the same checks and pricing as a real order and answers `200` with what it would charge: `line_items` (with size and color), `subtotal_cents`, `shipping_cents`, `total_cents` and `shipping_countries`. With an `Authorization: Payment` header it also checks the credential's form and gives the `order_id` that paying would create, without using the credential. Nothing is charged, saved or emailed, and Stripe is never called. Send `dry_run` once: `true`, `1` or `"yes"` mean a dry run; `false`, `0` or `"no"` a real request; any other value is refused. A test flag in the body or the query string under any other name (`test_mode`, `"mode": "test"`, `?test=1`, `?utm_test=1`) is refused with nothing charged, never ignored. The shop reads no flag from a header, so these headers are refused too, with nothing charged: one whose name holds a test word (`X-Dry-Run: 1`, `X-Test-Run`, `X-Stripe-Test-Mode: true`, `X-Use-Sandbox: 1`, `X-Simulation`, `X-Noop`, `X-Stripe-Livemode`, `X-Live`), `Prefer` with a test word (`Prefer: dry-run`), and a mode or environment header set to one (`X-Mode: test`, `X-Env: sandbox`). The test words are test, testing, sandbox, dry run, simulate, mock, fake, demo, trial, noop, practice, validate, check only, no charge and no payment, as separate words in any capitals, split by dashes or underscores. A header name that runs a test word into another word (`X-TestPayment`) is not caught, so don't rely on one. Any other header is not read at all: to test, send `dry_run`.

The flow follows the HTTP 402 pattern:

- **First request**, with no `Authorization` header: the shop checks the order, prices it (shipping is $9.99, free over $50, and nothing for digital-only orders) and answers `402 Payment Required`, with a `WWW-Authenticate: Payment realm="a-ok.ai", id="...", method="stripe", intent="charge", request="..."` header. The body carries the same `id`, the `amount` in cents, `currency` and `request` (the payment request, base64url-encoded JSON). Nothing is charged or saved at this step.
- **Second request**: the same body, with an `Authorization: Payment <credential>` header, where the credential is base64url-encoded JSON holding a Stripe Shared Payment Token (`{ "challenge": "<id from the 402>", "payload": { "spt": "spt_..." } }`), as a wallet such as Stripe's `link-cli` produces. The shop charges the token for the priced amount and answers `200` with the order and a `Payment-Receipt` header. Retrying with the same payment request and order returns the same order rather than charging again.

## Example Flow

1. **Agent discovers products**:
   ```bash
   GET /api/mpp/products
   ```

2. **Agent asks to buy** (body as above):
   ```bash
   POST /api/mpp/purchase
   ```

3. **Server responds with 402**:
   ```json
   {
     "id": "pi_mpp_1765183200000_k3j9x",
     "request": "eyJpZCI6...",
     "amount": 3999,
     "currency": "USD",
     "description": "Purchase 1 item(s) from a-ok.ai",
     "paymentMethods": { "stripe": { "method": "stripe", "intent": "charge" } }
   }
   ```

4. **Agent gets a Shared Payment Token** for that payment request from its wallet.

5. **Agent retries with the credential**:
   ```bash
   POST /api/mpp/purchase
   Authorization: Payment eyJjaGFsbGVuZ2Ui...
   ```

6. **Server returns the order**:
   ```json
   {
     "orderId": "mpp_3f2a...",
     "status": "completed",
     "amount": 39.99,
     "currency": "USD",
     "paymentMethod": "stripe-spt",
     "paymentId": "pi_...",
     "items": [ { "handle": "a-ok-sovereign-tee", "variantId": "gid://a-ok/ProductVariant/47200000000932", "quantity": 1, "size": "M" } ],
     "message": "Order completed successfully"
   }
   ```

Only Stripe Shared Payment Tokens are accepted for payment today; on-chain (x402) payment is on the roadmap below.

## Production Roadmap

To move this prototype to production, the following steps are required:

1. **Stripe Private Preview Access**: Request access to "Machine Payments" in the Stripe Dashboard.
2. **Stripe API Version**: Use the `2026-03-04.preview` (or latest) API version.
3. **PaymentIntents with Deposit Mode**: Implement server-side logic to create Stripe PaymentIntents in `mode: 'deposit'` for each purchase, which generates unique crypto deposit addresses.
4. **Webhook Integration**: Use Stripe webhooks (`payment_intent.succeeded`) to verify payments and update the session status in a real database (e.g., Redis or PostgreSQL).
5. **x402 Facilitator**: For x402 support on mainnet, integrate with an x402 facilitator such as Coinbase Developer Platform (CDP).
6. **Production Secrets**: Configure `STRIPE_SECRET_KEY` and appropriate webhook secrets.

## Demonstration

You can run the demonstration script to see the first half of the flow: it finds a product, asks to buy it and prints the 402 payment request. It stops there and charges nothing, since paying needs a real Shared Payment Token from a wallet.
```bash
# In a local development environment (needs STRIPE_SECRET_KEY and STRIPE_NETWORK_ID for the 402)
node scripts/test-mpp-flow.js
# Or against another server
BASE_URL=https://a-ok.ai node scripts/test-mpp-flow.js
```
