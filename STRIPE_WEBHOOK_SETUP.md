# Stripe Webhook Setup Guide

## Webhook Endpoint

**Primary (Unified) Endpoint:**
```
POST /api/stripe/webhook
```

This endpoint handles orders from both:
- Main catalog (`metadata.source = "a-ok-shop-catalog"`)
- Monthly deals (`metadata.source = "monthly-deals"`)

**Legacy Endpoint (for backward compatibility):**
```
POST /api/monthly-deals/webhook
```
This redirects to the unified webhook. Can be deleted once Stripe is updated.

---

## Production Setup

### 1. Create Webhook in Stripe Dashboard

1. Go to [Stripe Dashboard](https://dashboard.stripe.com/test/webhooks) → Developers → Webhooks
2. Click "Add endpoint"
3. Enter endpoint URL:
   ```
   https://yourdomain.com/api/stripe/webhook
   ```
4. Select events to listen for:
   - ✅ `checkout.session.completed`
   - ✅ `checkout.session.async_payment_succeeded` (delayed payment methods)
   - ✅ `checkout.session.async_payment_failed`
   - ✅ `payment_intent.succeeded` (agent payments)
   - ✅ `charge.refunded` (turns off a refunded gift card's unused code)
   - ✅ `charge.dispute.created` (turns off a disputed gift card's unused code)
5. Click "Add endpoint"

Already have an endpoint? Add `charge.refunded` and `charge.dispute.created` to it: open the
endpoint in the Stripe Dashboard, choose **Edit destination** (or **Update details**), add the two
events, and save. Do it on each destination that points at this endpoint. Without them a refunded
or disputed gift card's code keeps working at checkout until someone next opens its thank-you page.
The shop turns a code off once for each reason; if you turn it back on in Stripe (say, after
winning a dispute), it stays on.

### 2. Get Webhook Signing Secrets

You have **two webhook destinations** configured in Stripe, both pointing to the same endpoint but with different secrets. The webhook handler will try both secrets automatically.

1. Copy both signing secrets from Stripe
2. Add to Vercel environment variables:
   ```
   STRIPE_WEBHOOK_SECRET_1=whsec_your-first-destination-secret
   STRIPE_WEBHOOK_SECRET_2=whsec_your-second-destination-secret
   ```

The webhook handler will automatically try both secrets when verifying incoming webhooks.

Keep signing secrets out of this repository: it is public. Secrets that were ever written here must be
rolled in Stripe (Developers → Webhooks → the destination → Roll secret) and the new values set in Vercel.

### 3. Update Stripe Keys to Live Mode

In Vercel environment variables, replace test keys with live keys:
```
STRIPE_SECRET_KEY=sk_live_...
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_live_...
```

---

## Local Development Testing

### Using Stripe CLI

1. Install Stripe CLI: https://stripe.com/docs/stripe-cli

2. Login to Stripe:
   ```bash
   stripe login
   ```

3. Forward webhooks to local server:
   ```bash
   stripe listen --forward-to localhost:3000/api/stripe/webhook
   ```

4. Copy the webhook signing secret (starts with `whsec_...`) to `.env.local`:
   ```
   STRIPE_WEBHOOK_SECRET=whsec_...
   ```

5. Trigger test events:
   ```bash
   stripe trigger checkout.session.completed
   ```

---

## What the Webhook Does

For each paid order (store checkout, monthly deal, agent checkout through ACP, and agent payments
through MPP), `app/api/stripe/webhook/route.ts`:

1. **Validates** the webhook signature.
2. **Reads** the whole order from Stripe, every line of it.
3. **Asks Stripe to email the customer its receipt** (store checkouts), or emails the agent's
   customer a confirmation once (agent payments).
4. **Sends the order to Printful** (`app/lib/printful.ts`): each line's catalog SKU names the
   Printful blank, colour and size, and the product's `printful` field in `product-catalog.json`
   names its print file, which Printful fetches through a signed link to the private print-files
   archive (`app/api/printful/print-file`). Printful reuses a file it already fetched from the same
   address, so the link names the file's version, asked of GitHub as the order is sent: mending a print
   in the archive is enough for the next order to print it, except a tee mended by hand. A tee's order prints a
   cut copy of its file, so remake that too, with `npm run tee-files -- <the file's path in the archive>` (without
   a path it leaves an existing copy as it is), and commit both. The Printful order's external id is the Stripe payment
   id, and it is looked up before it is created, so a retry never orders twice. Orders wait in
   Printful as drafts until `PRINTFUL_AUTO_CONFIRM=true`. An order that can't be mapped (an item
   with no Printful design, the monthly deal, an all-over print without a saved template) isn't
   sent at all.
   With that setting on, the shop looks at each draft itself before it confirms it (`app/lib/draft-check.ts`).
   It confirms only when the items, colors, sizes, print files, address and shipping are what was paid for,
   Printful's total is no more than the buyer paid before sales tax, and Stripe, asked once more, shows no refund
   or dispute. If Printful is still processing a file, the daily run below looks again. Anything else wrong or
   missing stays a draft, and an email says why. After that the shop never confirms it: it is the owner's.
   Embroidered caps, designs saved in Printful, and garments the shop has no print area on record for
   (`PRINT_AREAS`) always wait for the owner. So do drafts from before the setting was on. (Turning it off for a
   while and on again can hand back a draft made in between, if the shop had already begun that order.) So does an
   order whose buyer was to have it by now, and one that a daily reminder may have asked the owner to place by hand
   (the shop goes by the clock here, so it also holds when Redis was away). Before this code is ever taken out again, turn the setting off and
   redeploy: the code before it confirms every order unseen. The shop can't judge how a print looks.
5. **Emails the owner once** through Resend with what happened: a Printful draft to confirm, an
   order already confirmed, or "place it by hand" with the reason, plus the address and items.

If Printful fails in a way that may pass (it's down, busy, or the token is wrong), the owner is told,
and the webhook answers Stripe with an error so Stripe retries. Retries stop 6 hours after payment:
the owner then gets an email to place the order by hand (and one if a retry got through). Once an email
has said to place an order by hand, the shop never sends that order to Printful, even if Stripe delivers
the payment again.

Right before it sends an order, the shop reads the payment in Stripe again. One refunded in full is never
sent. One refunded in part or disputed isn't sent either: the owner's email says so and leaves it to them.
While Stripe can't be read, the order waits, like after a Printful failure. The shop looks once more right
after sending, so a refund at that very moment puts "cancel it at Printful" in the owner's email. A refund
after that changes nothing at Printful: cancel the order there too.

### Settings (Vercel environment variables)

| Setting | What it does |
|---|---|
| `PRINTFUL_API_TOKEN` | Printful private token for the store that takes API orders (Orders and File library access). Without it, nothing is sent to Printful and every order is placed by hand, as before. |
| `PRINT_FILES_GITHUB_TOKEN` | GitHub fine-grained token with read-only Contents access to `lucasdickey/a-ok-print-files` only. Lets Printful fetch print files through the shop's signed link. Each build asks GitHub whether it works; delivery times allow 1 day instead of 1-2 to place an order only if it does, so redeploy after changing the token or its access. |
| `PRINTFUL_AUTO_CONFIRM` | `true`: the shop checks each draft and confirms it if it is right (Printful then charges and makes it). Anything else: drafts you confirm in Printful. |
| `PRINTFUL_STORE_ID` | Only for an account-level Printful token: which store to use. |
| `PRINTFUL_FILE_BASE_URL` | Optional: fetch print files from a copy of the archive at this address instead of the signed link. Its addresses don't name a file's version, so give a mended print a new file name there. |
| `PRINTFUL_SEND_TEST_ORDERS` | `true` to send Stripe test-mode orders to Printful too, always as drafts. |
| `REDIS_URL` | Needed for automatic Printful orders: without it nothing is sent to Printful and every order is placed by hand. Lets the shop remember what it told the owner about each order, stops two overlapping webhook runs from both sending it, and keeps an order it told the owner to place by hand from going to Printful later. |

### Daily reminder of waiting orders

Once a day (`crons` in `vercel.json`, about 9 or 10 am Eastern), Vercel calls `app/api/orders/waiting/route.ts`.
It compares Stripe's paid orders of the last 60 days with Printful's and emails `ORDER_NOTIFICATION_EMAIL` about:

- each one still waiting a business day after payment (a draft, one Printful stopped, or one to place by
  hand), with the last day to act so it arrives in the time the buyer was given;
- each confirmed one that hasn't shipped 7 business days after payment: 2 to place it and Printful's 5 to
  make it, which leaves just its slowest shipping. An order that has shipped in part isn't named.

An order whose Printful status the shop doesn't know is named too, with that status.

A late order comes with a text to send the buyer; the shop never sends it itself. Once the time the buyer was
given is up, the text asks for their yes and offers a refund without one, as the FTC's rule on late orders
does. With nothing to tell, no email goes out. If Stripe or Printful is down or slow, the email says that the
shop couldn't look. The reminder needs no setting of its own, and only reads Stripe and Printful, except that
with `PRINTFUL_AUTO_CONFIRM=true` it first looks again at the drafts the shop is still to confirm.

When the email says to place an order by hand, the shop remembers it once the email has gone out, and never
sends that order to Printful, even if Stripe delivers its payment late.

The same daily run asks Printful whether it still takes `PRINTFUL_API_TOKEN` (one read of the key's own list of
stores). If Printful refuses the key (401), the owner gets an email saying so and how to replace it, once a week at
most for the same key. Any other answer, or none, goes to the log alone. Printful's API doesn't say when a token
ends, so the shop can't warn before that day: note the date when you make one.

| Setting | What it does |
|---|---|
| `CRON_SECRET` | Optional: 16 or more random letters and numbers, which Vercel sends with the daily call. Once set, anyone else is refused. Without it, a stranger's call can at most make the day's one email go out within the hour or so it was due. |

### Shipping emails (Printful's webhook)

When Printful ships a package, `app/api/printful/webhook/route.ts` emails the buyer the carrier,
tracking number and tracking link, once per package, from the same Resend sender as the order
emails (`ORDER_EMAIL_FROM`).
Orders you place by hand in Printful get it too, as long as the Printful order has the buyer's email.

- Printful's v1 webhooks aren't signed, so the webhook address carries a long secret
  (`?token=<PRINTFUL_WEBHOOK_SECRET>`) and anything without it is refused. The event is only used
  for its ids: the order, tracking and buyer email are read back from Printful's API with
  `PRINTFUL_API_TOKEN`, so a made-up event can't choose who gets an email or what it says.
- With `REDIS_URL` set, a repeated event sends nothing (and Resend drops a repeat of the same email
  within 24 hours). An answer other than 2xx makes Printful send the event again, after 1, 4, 16, 64,
  256 and 1024 minutes.
- Logs show only Printful's order and package ids and the Stripe payment id: no email, name or address.

To turn it on:

1. Make the secret: `openssl rand -hex 32`, and set it as `PRINTFUL_WEBHOOK_SECRET` in Vercel.
2. Give the Printful token the `webhooks` scope (as well as Orders and File library), and deploy.
3. With the same settings in your shell, run `node scripts/register-printful-webhook.mjs` to see what
   Printful has now and what would change, then run it again with `--send`. Printful keeps one
   webhook address per store; the script keeps event types already on the shop's address and stops
   if another address is set (`--replace` to point it at the shop anyway).
4. Check it in Printful's dashboard, or wait for the next shipped order.

| Setting | What it does |
|---|---|
| `PRINTFUL_WEBHOOK_SECRET` | 32 or more random characters, in Printful's webhook address. Without it, the shipping webhook is off. |

---

## Troubleshooting

### Webhook signature verification fails
- Ensure `STRIPE_WEBHOOK_SECRET` is set correctly
- Check that you're using the correct secret for test/live mode
- Verify the webhook URL matches exactly

### An order wasn't sent to Printful
- The owner email says why. Vercel's logs show a `Printful for <session>:` line for each run.
- "Print files can't be reached": set `PRINT_FILES_GITHUB_TOKEN` (or `PRINTFUL_FILE_BASE_URL`).
- "no print file on record": run `node scripts/backfill-printful-designs.mjs` with the print-files archive.
- All-over prints: save the design in Printful as a product template and put its id in the
  product's `printful.template` in `product-catalog.json`.

### Orders not being logged
- Check Vercel logs for errors
- Verify webhook is active in Stripe Dashboard
- Test with Stripe CLI locally first

### Events not triggering
- Ensure you selected the right events in Stripe Dashboard
- Check webhook status (active vs inactive)
- Look for failed delivery attempts in Stripe Dashboard
