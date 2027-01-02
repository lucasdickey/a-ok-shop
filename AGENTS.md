# Agent Guidelines

Welcome to the A-OK Shop repository. This project is a custom storefront built with Next.js 16, TypeScript, and Tailwind CSS, with checkout on Stripe.

## Project Overview

The A-OK Shop features:

- **Custom Storefront**: Product browsing, cart, and Stripe checkout
- **Embedded Game**: Pac-Man/Snake hybrid with reward system at `/game`
- **Discount Code System**: Win-based 25% discount codes via `/api/discount`
- **Self-Replicating Art Gallery**: Dynamic image generation and display
- **Responsive Design**: Mobile-friendly interface

## Development

- Node.js 20.9 or newer runs the app; `npm test` needs Node 22.18 or newer (it loads TypeScript without a build step).
- Install dependencies with `npm install`.
- The app uses the Next.js App Router. Keep new routes and layouts under `app/`.
- Place reusable components in `app/components` and use TypeScript.
- Use Tailwind CSS for styling; configuration lives in `tailwind.config.js`.

### Environment Variables

- Copy `.env.example` to `.env.local` and fill in the values.
- `STRIPE_SECRET_KEY` enables checkout and real discount codes; without it, `/api/discount` returns mock codes.
- `STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`, and `ORDER_NOTIFICATION_EMAIL` enable the owner's paid-order alerts.
- `PRINTFUL_API_TOKEN`, `PRINT_FILES_GITHUB_TOKEN` and `REDIS_URL` send paid orders to Printful automatically (drafts until `PRINTFUL_AUTO_CONFIRM=true`); without Redis every order is placed by hand. See `STRIPE_WEBHOOK_SETUP.md`.

### Build Checks

- Before committing, run `npm run lint`, `npm test` and then `npm run build` to ensure the project compiles. The Checks workflow (`.github/workflows/checks.yml`) runs the same three on every pull request.
- The build step runs `scripts/generate-image-list.js` via the `prebuild` script, so ensure it completes successfully.

## Catalog and Checkout

- Product data comes from `product-catalog.json` through `app/lib/catalog.ts`. There are no catalog API calls.
- Tees, hoodies and sweatshirts are printed on demand in XS–2XL (`app/lib/sizes.ts`), less any size a product's blank lacks (its `supportedSizes`, such as S–2XL where the blank has no XS) or that is off sale in one color (`availableForSale: false` on that variant, as for White XS on the Bella + Canvas 3001). `sizesOnSale` in `app/lib/sizes.ts` gives the sizes a garment actually sells in; never promise a size it leaves out.
- Checkout (`app/api/catalog/checkout/route.ts`) re-prices every line from the catalog and creates a Stripe Checkout session.
- Discount codes are Stripe promotion codes created by `/api/discount` (mock codes when Stripe isn't configured).
- `scripts/sync-stripe-products.js` keeps Stripe products and prices in step with the catalog (see `STRIPE_CATALOG_SYNC.md`).

## Game Integration

- Run, Human, Run! lives at `/game` (`app/modules/game/components/RunHumanRun.tsx`); "Chaos Monkeys" is only the daily graphics line, not the game
- Win condition: collect 10 UBI credits (3 on a local dev server on port 3xxx); game rules live in `app/modules/game/engine.ts`
- Reward: Discount code overlay with 25% off coupon
- Discount codes auto-generated via `/api/discount` endpoint

## Documentation

- Update `README.md` when configuration or usage instructions change.
- Keep documentation files in Markdown format.
- See `STRIPE_CATALOG_SYNC.md` and `STRIPE_WEBHOOK_SETUP.md` for Stripe setup.

## Testing

- `npm test` runs the unit tests in `tests/` (Node's own test runner, no packages). `node verification/run.mjs` checks the order-flow models.
- Manually verify product listing, filtering, cart, and checkout behavior after code changes.
- Test game functionality and discount code generation in both development and production modes.

<!-- stripe-projects-cli managed:agents-md:start -->
## Stripe Projects CLI

This repository is initialized for the Stripe project "a-ok-shop".

## Tools used

- [Stripe CLI](https://docs.stripe.com/stripe-cli) with the `projects` plugin to manage third-party services, credentials, and deployments for this project. Use the stripe-projects-cli to manage deploying and access to third party services.
<!-- stripe-projects-cli managed:agents-md:end -->
