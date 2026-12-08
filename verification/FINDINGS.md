# Order flow findings

First checked at commit `4191481` with `node verification/run.mjs` (models in
`verification/models/`, how to use them in `.claude/skills/verify-order-flow/SKILL.md`).
B1 and B2 were then fixed on the `fix-checkout-money-bugs` branch, and B3, B4 and B5 on the
`claude/printful-auto-fulfilment` branch, which also adds the step that sends each paid order
to Printful and three rules for it. B2b was fixed on the `agent-checkout-show-hn` branch.
See "Fixed" and "Known risk" below.

Each finding names the rule it breaks, why it matters, the shortest way it happens, and the
code it traces to. `node verification/run.mjs --paths` prints every path.

## Real bugs


### B6. After paying, the cart can still hold the order's items
- **Rule broken:** after a paid order the cart is empty.
- **Why it matters:** the cart badge still shows the old items after checkout, and the next
  thing the shopper adds saves them all back, so it is easy to buy the same things twice.
- **Steps:** the shopper lands on `/checkout/success`; the cart loads the saved items into
  memory; the success page removes the saved copy from the browser, but not the copy in
  memory; the next add saves the old items again.
- **Code:** `app/checkout/success/page.tsx:31` only calls `localStorage.removeItem('cart')`.
  The page content sits inside `<Suspense>` (`:113`), so it most likely runs after
  `CartProvider` has already loaded the cart (`CartProvider.tsx:50-61`); the next change is
  written back by `CartProvider.tsx:64-68`.
- **Confidence:** likely. Which runs first depends on how React renders the Suspense
  section; a test purchase in Stripe test mode would confirm it in a minute.
- **Suggested fix:** call `clearCart()` from `useCart()` on the success page.

## Known risk in the Printful step

### P1. A Printful order made in a timeout can still be sent to Lucas to place by hand
- **Rule broken:** Lucas is never told to place by hand an order Printful already has. Only
  with Redis: without it nothing is sent to Printful (see P2).
- **What happens:** creating the Printful order times out after Printful made it, the
  look-up the code does right after an error fails too, and by then 6 hours have passed
  since payment. The run can't tell whether Printful has the order, so it stops retrying and
  tells Lucas to place it by hand. Inside the 6 hours the same failure just makes Stripe
  retry, and the next run finds the order by its reference.
- **Steps:** 6 hours pass; Stripe delivers the paid event; the run finds no order in
  Printful; the create call times out after Printful made the order; the look-up after it
  fails; the alert says to place it by hand.
- **Code:** `app/lib/printful.ts:424-438` (look-up, create, look-up again),
  `app/api/stripe/webhook/route.ts:155-181` (one clock reading decides retry or hand-off).
- **Why it's left:** the other way out, stopping without telling Lucas, could lose an order,
  which is worse than a possible second order. It needs two Printful failures in a row at
  the very end of the window. The email tells Lucas to search Printful for the order's
  reference first (`app/lib/paid-orders.ts:201`), which finds the order if it was made, and
  while `PRINTFUL_AUTO_CONFIRM` is off any second order would only be a draft.
- **A second way in:** the same timeout inside the 6 hours, then Printful switched off (or a
  line that no longer maps) before Stripe's retry. That run can't look Printful up, so it
  gives up and says to place it by hand. That email, too, says to search Printful for the
  reference from the earlier email first.

## Fixed on this branch

### P2. Without Redis, a "retrying" order could end with no hand-off email (fixed)
- **Rule it broke:** Stripe stops retrying only once Printful has the order or Lucas is told
  to place it by hand. Only with no `REDIS_URL`; the live site has it set.
- **What happened:** a run emailed "Printful failed, retrying, don't place it by hand yet".
  Before Stripe's retry, Printful was switched off or a line stopped mapping. The retry's
  "place it by hand" alert carried the same Resend idempotency key as the first alert, so
  Resend dropped it; without Redis the shop couldn't know a "retrying" email went out, so it
  added no give-up email, answered 200, and Stripe stopped.
- **Fix:** orders go to Printful automatically only when `REDIS_URL` is set
  (`app/lib/printful.ts` `printfulSettings` and `sendToPrintful`: "off", with the reason in
  the owner's email). Without Redis every alert says "place it by hand", as before Printful
  was connected. This also ends the no-Redis reliance on Printful refusing a repeated
  reference. `--variant broken-printful-without-redis` brings the gap back.

### H1. A repeat of a payment after a "place it by hand" email could still reach Printful (fixed)
- **Rule it broke:** Printful never gets an order after Lucas is told to place it by hand
  (a rule added with the fix).
- **What happened:** after an email said "place it by hand" (Printful failed past the
  6 hours, Printful off, or a line it can't take), a later delivery of the same Stripe event
  (a duplicate, or a resend from Stripe's dashboard) found Printful working and made the
  order there too, which could print and ship it twice if Lucas had already placed it.
- **Fix:** before any email that says "place it by hand" (the alert or the give-up email),
  the run records the hand-off for the payment in Redis, under the order's Printful lock
  (`app/api/stripe/webhook/route.ts` `recordHandOff`). `sendToPrintful` checks that record
  under the same lock before any Printful call, and if it is there sends nothing
  (`SendOptions.handedOff`). The lock means a run already between its check and the create
  finishes first; the hand-off then waits (or fails and Stripe retries it).
  `--variant broken-no-hand-off-record` shows the order made after the email.
- **Limit:** the record lasts 90 days (`app/lib/kv.ts`), well past Stripe's 3 days of retries
  and the 30 days it keeps events to resend.

### B1. Monthly deals checkout charged whatever price the browser sent (fixed)
- **Was:** `app/api/monthly-deals/create-checkout-session/route.ts` took the title, price,
  size and quantity from the request and decided shipping from the request's subtotal, so
  anyone could post a cart at $0.01 and Stripe would charge exactly that.
- **Now:** the deal lives in `app/lib/monthly-deal.ts`, shared by the page and the route.
  The route reads only ids, sizes, colors and quantities from the browser. A deal line must
  use one of the deal's sizes and colors and is priced from that file; any other item in the
  cart is priced from the catalog, the same way the store checkout does it. Shipping is
  worked out from the server's own total by `createStoreCheckoutSession`, which now takes
  these server-priced deal lines (`serverPricedLines`).
- **Also changes:** monthly deals orders now get the store checkout's shipping option,
  phone number field and promo code box, and shipping shows as shipping in Stripe instead
  of as a "Shipping" product line. The order's month now comes from the deal file (still
  "2025-01", so the deal itself may be stale).
- **Check:** `node verification/run.mjs checkout` shows all three pricing rules holding for
  monthly deals; `--variant broken-before-money-fixes` shows them failing on the old code.

### B2. An agent (MPP) order could be charged twice (fixed)
- **Was:** `app/api/mpp/purchase/route.ts` made a new random order id on every request and
  used it as the key Stripe uses to spot a repeat, so a retry looked new and was charged
  again. A Redis error after the charge also answered 500 "Payment processing failed",
  which invites the agent to pay again.
- **Now:** the order id is built from the shop's payment request id that the agent sends
  back (or its payment token if it leaves that out) plus the exact order. A retry of the
  same order gets the same id, so Stripe returns the first payment instead of charging
  again; a retry with a new token is refused by Stripe and answered 409 "already used" with
  the order id. A saved order with that id is answered without charging, which covers
  retries after Stripe's 24-hour memory runs out (when Redis is on). Once the card is
  charged, a failed save is logged and the order is still answered as paid. A second copy
  of a request that's still being charged gets 409 with "try again in a moment".
- **Check:** `node verification/run.mjs checkout` shows both rules holding with and without
  Redis; `--variant broken-before-money-fixes` shows both failing on the old code. B2b
  below covers the agent that leaves the request id out.

### B2b. An agent that left out the payment request id could still be charged twice (fixed)
- **Was:** after the B2 fix, an agent that left the shop's payment request id out of its
  credential was keyed on its payment token instead (`buildOrderId` fell back to `token:`).
  If its answer timed out and it retried with a new token, the new token was charged too,
  and the agent could be told "failed" after paying.
- **Now:** `paymentRefFor` in `app/api/mpp/purchase/route.ts` keys such an order on its
  contents (items, sizes, amount, email, address), never on the token. A retry with a new
  token reaches the same order id: a saved order is answered as already paid (with
  `"repeat": true`), and otherwise Stripe refuses the reused key and nothing is charged
  (409 "already used"). Agents that send the request id, as the protocol asks, are keyed
  on it as before. Agents that use the older direct `spt` field still work. The cost: an
  agent that leaves the id out and buys the very same order again gets the first order back
  until it sends the id of a new payment request, which the answer tells it to do. An
  order with neither the id nor anything that names the buyer (no email, no address: only
  a digital item can ship without one) is refused before charging, so two agents buying
  the same sticker aren't taken for one. Two agents that send the same placeholder email
  and the same items, both without the id, are still taken for one: the second isn't
  charged and is told an identical order was already paid.
- **Declined cards:** Stripe remembers a decline under the order's key, so another card for
  the same order needs a new key. The decline answer, and the "already used" answer, tell
  the agent to get a new payment request and send its id. Before this fix, an agent that
  left the id out could retry with another card directly.
- **Check:** `node verification/run.mjs checkout` shows both rules holding for "request id
  left out"; `--variant broken-token-key` shows both failing on the old key.

### B3. Lucas's order email left out line 11 onwards (fixed)
- **Was:** the webhook re-read the session with `expand: ["line_items..."]` and used
  `session.line_items.data` as the whole order. Stripe includes only the first page that
  way, 10 lines by default, so an order with more lines arrived with only the first 10, and
  the rest never got made.
- **Now:** `listAllLineItems` (`app/lib/paid-orders.ts:52`) pages through
  `stripe.checkout.sessions.listLineItems` 100 at a time until `has_more` is false, and the
  webhook builds the order from that (`app/api/stripe/webhook/route.ts:127`). The email's
  items heading says how many lines there are.
- **Check:** `npm test` (`tests/paid-orders.test.ts`): 205 lines are read in three pages,
  and a 12-line order's email holds every line. Found by reading the code and Stripe's
  docs, not by a model (the models treat an order as a whole).

### B4. Garments could be bought in sizes the printer can't make (fixed)
- **Was:** agent purchases checked sizes against the shop-wide list (`CLOTHING_SIZES`), so an
  XS Fuzzy Spectrum or Blueprint sweatshirt could be bought though its blank has no XS. The
  three Gildan 18500 hoodies (Escape Key, Drift, Deepfake) offered XS in every checkout,
  though the Gildan 18500 starts at S.
- **Now:** agent purchases and the storefront feed use the blank's own list,
  `getClothingSizes(product)` (`app/api/mpp/purchase/route.ts:250`,
  `app/api/storefront/route.ts:47`); the agent's error names the sizes the garment comes in,
  and `/api/mpp/products` lists each garment's `sizes` so agents can pick a valid one up
  front. The three hoodies list S to 2XL: XS is off the size
  picker and their XS variants are marked not for sale (kept, not deleted). The design tool
  now offers only sizes every chosen colour of the blank comes in, so a new product can't
  repeat this.
- **Check:** `node verification/run.mjs checkout` shows the size rule holding for all three
  checkouts; `--variant broken-agent-shop-wide-sizes` shows it failing on the old check.
  `tests/catalog-printful.test.ts` checks that every size and colour on sale has a Printful
  variant.

### B5. Agent customers got a confirmation email on every webhook retry (fixed)
- **Was:** the confirmation was sent outside `runOnce` and with no Resend idempotency key,
  so each retry or duplicate delivery of the paid event emailed the customer again.
- **Now:** it goes through `runOnce(\`mpp-confirmation:${paymentIntent.id}\`)` with its own
  `Idempotency-Key` (`app/api/stripe/webhook/route.ts:366`, `:453`). A failed confirmation
  is logged and doesn't hold up the order. This had to be fixed here because the Printful
  step adds retries.
- **Check:** `node verification/run.mjs fulfillment` shows the rule holding with and without
  Redis; `--variant broken-confirmation-every-retry` shows it failing on the old code.

## Smaller cart issues

These only affect carts saved before a size list changed.

### M1. Picking a new size for a saved line keeps the old line's id
- **Rules broken:** each item and size is on one cart line; no item and size goes over
  the per-line cap.
- **What happens:** a saved tee in a retired size is changed to M while the cart already has
  a tee in M. Now there are two M lines, which can add up to more than 20.
- **Code:** `app/components/cart/CartProvider.tsx:129-141` changes `size` but not `id`
  (ids are built as `variant:size:color`, `ProductPageClient.tsx:211-213`).
- **Suggested fix:** in `updateSize`, rebuild the id and merge into an existing line.

### M2. The drawer and checkout disagree on which sizes are fine
- **Rule broken:** checkout takes every line, or the drawer shows how to fix it.
- **What happens:** a saved XS Fuzzy Spectrum sweatshirt shows as "Size: XS" with no way to
  change it, and checkout refuses it. The retired-size picker also offers XS for it.
- **Code:** `app/components/cart/CartDrawer.tsx:246-262` uses the shop-wide `CLOTHING_SIZES`;
  checkout uses the blank's list (`app/lib/store-checkout.ts:80`).
- **Suggested fix:** carry the blank's sizes on the cart line (or look them up) and use
  them in the drawer.

## Edge case, unconfirmed

### E1. A rare crash can send the customer a second Stripe receipt
- **Rule broken:** the customer gets one Stripe receipt.
- **What happens:** two deliveries of the same event overlap, both read the order before
  the receipt address is set, and the first run stops right after setting it (before
  marking it done). Five minutes later the claim expires and the second run sets it again.
  Without `REDIS_URL` the overlap alone is enough.
- **Code:** `app/api/stripe/webhook/route.ts:126` reads once, `:190-202` decides from that
  read; `app/lib/kv.ts:15, 31-43`.
- **Why unconfirmed:** it assumes Stripe sends another receipt when `receipt_email` is set
  again to the same address. If it doesn't, this can't happen.

## What holds

- Lucas is always emailed before Stripe stops retrying a paid order, with or without Redis.
- Lucas gets one owner alert per order. With Redis, that is thanks to the Resend
  idempotency key as much as `runOnce`: if a run stops after sending but before marking the
  step done, the claim expires and the step runs again
  (`--variant broken-no-resend-key` shows the duplicate). Keep that header.
- The store checkout charges catalog prices, adds shipping under $50 from its own total,
  and only accepts sizes the blank comes in, whatever the browser sends.
- Agent purchases charge catalog prices, add shipping correctly, and only accept sizes the
  blank comes in.
- Monthly deals checkout charges the deal's own price and catalog prices for anything else
  in the cart, and adds shipping under $50 from its own total.
- An agent order is charged once however often the agent retries, with or without the
  payment request id, and with or without Redis.
- Printful gets at most one order per paid order, through repeat deliveries, overlapping
  runs, crashes, failed calls and a create that times out after Printful made the order
  (without Redis, nothing is sent to Printful at all). The code looks the order up by its reference before creating it
  and again after any error, and Printful refuses a second order with the same reference
  (`--variant broken-printful-repeats` shows two orders without both).
- Stripe stops retrying only once Printful has the order or Lucas has been told to place it
  by hand, with or without Redis (P2, fixed). That includes a retry that finds Printful
  switched off after a "retrying" email: it sends the give-up email
  (`--variant broken-printful-failure-acked`, `--variant broken-retrying-marked-after-email`
  and `--variant broken-gave-up-only-on-failure` show the order dropped). The second variant
  is the first version of this branch: it remembered "still trying" only after sending the
  email that said so, and read the clock twice, so a run at the 6-hour mark could promise a
  retry and then stop.
- The agent's customer gets one confirmation email (B5, fixed).
- Printful never gets an order after Lucas is told to place it by hand (H1, fixed), with
  overlapping runs and crashes at any step.

Every rule above was also seen failing on a deliberately broken variant
(`--variant broken-...`), so a pass is not just the check being unable to fail.

## Worth a look, not bugs

- The monthly deal still says January 2025 (`app/lib/monthly-deal.ts`). Its real blank
  sizes aren't in the catalog, so the size rule can only check it against the deal's own
  list.
- A deal hoodie in the cart can only be checked out from a `/monthly-deals` page; the cart
  drawer elsewhere sends it to the store checkout, which says it's no longer available.
  This was already the case before the fix.
- Free shipping is decided before discounts (`app/lib/store-checkout.ts:178-179`), so a
  $55 order with the game's 25% code pays $41.25 and ships free. Fine if intended.
- If the agent's customer confirmation fails but the owner alert goes through, the webhook
  answers 200 and Stripe never retries, so that customer gets no confirmation. This was
  so before the B5 fix too; the model checks "at most one" email, not "at least one".
- If the owner alert fails for longer than Stripe retries (about 3 days), Stripe stops and
  the order exists only in the Stripe dashboard. Worth a look if Resend settings change.

## What the models leave out

Discount codes, the ACP route's own request handling, delayed payment methods, Stripe's
hosted checkout page, the agent dry runs (they return before any charge, save or email),
which cart lines can be sent to Printful (the unit tests in `tests/` cover that), and what
Printful does once it has the order. Bounds are in the skill file.
