# Apes On Keys

Nerdwear for people who work with AI, from [a-ok.ai](https://a-ok.ai/?src=github). Its ape is a little overwhelmed by the future, and doing his best.

Each piece is printed or embroidered on demand when you order it. The six below are made on garments from Fair Labor Association member companies: Bella + Canvas tees, a Gildan hoodie, and a Comfort Colors cap (a Gildan brand). The shop ships to the US and Canada; the cap ships to the US only.

<table>
  <tr>
    <td align="center" width="33%"><a href="https://a-ok.ai/products/a-ok-local-minimum-tee?src=github"><img src="public/images/products/a-ok-local-minimum-tee-blue-alone.webp" width="200" alt="Blue A-OK Local Minimum Tee"></a><br><a href="https://a-ok.ai/products/a-ok-local-minimum-tee?src=github">Local Minimum Tee</a></td>
    <td align="center" width="33%"><a href="https://a-ok.ai/products/a-ok-inpainting-tee?src=github"><img src="public/images/products/a-ok-inpainting-tee-yellow-alone.webp" width="200" alt="Yellow A-OK Inpainting Tee"></a><br><a href="https://a-ok.ai/products/a-ok-inpainting-tee?src=github">Inpainting Tee</a></td>
    <td align="center" width="33%"><a href="https://a-ok.ai/products/a-ok-full-pads-tee?src=github"><img src="public/images/products/a-ok-full-pads-tee-green-alone.webp" width="200" alt="Green A-OK Full Pads Tee"></a><br><a href="https://a-ok.ai/products/a-ok-full-pads-tee?src=github">Full Pads Tee</a></td>
  </tr>
  <tr>
    <td align="center" width="33%"><a href="https://a-ok.ai/products/a-ok-long-running-tee?src=github"><img src="public/images/products/a-ok-long-running-tee-red-alone.webp" width="200" alt="Red A-OK Long-Running Tee"></a><br><a href="https://a-ok.ai/products/a-ok-long-running-tee?src=github">Long-Running Tee</a></td>
    <td align="center" width="33%"><a href="https://a-ok.ai/products/a-ok-deepfake-hoodie?src=github"><img src="public/images/products/a-ok-deepfake-hoodie-black-alone.webp" width="200" alt="Black A-OK Deepfake Hoodie"></a><br><a href="https://a-ok.ai/products/a-ok-deepfake-hoodie?src=github">Deepfake Hoodie</a></td>
    <td align="center" width="33%"><a href="https://a-ok.ai/products/a-ok-cap?src=github"><img src="public/images/products/a-ok-cap-ivory.webp" width="200" alt="Ivory A-OK Cap, a drawn mockup"></a><br><a href="https://a-ok.ai/products/a-ok-cap?src=github">A-OK Cap</a></td>
  </tr>
</table>

**[See everything at a-ok.ai](https://a-ok.ai/products?src=github)**

Or from a terminal: `curl -L a-ok.ai` prints the catalog as plain text.

This repository is the shop itself. Its code is open, and much of it was written with AI help.

---

## The A-OK Shop code (for developers)

A custom storefront for [Apes on Keys](https://www.apesonkeys.com), built with Next.js 16, TypeScript, and Tailwind CSS. Products come from a bundled catalog (`product-catalog.json`) and checkout runs on Stripe.

Catalog garments may specify `supportedSizes` when their blank differs from the default XS–2XL range. Product pages, checkout, agent purchases, agent descriptions and Stripe synchronization use that restriction. The Cotton Heritage M2480 sweatshirts and the Gildan 18500 hoodies offer S–2XL.

`middleware.ts` answers terminal clients (curl, Wget, HTTPie, xh) at `/` with the plain-text catalog at `/catalog.txt` (`buildTerminalCatalog` in `app/lib/agent-docs.ts`); browsers and crawlers get the normal home page.

Paid orders can go to Printful with no one placing them by hand: each variant's SKU names its Printful blank, colour and size, and each product's `printful` field names its print files in the private print-files archive. See "What the Webhook Does" in `STRIPE_WEBHOOK_SETUP.md`. The original Printful mockup URLs and garment models for the October 2026 sweatshirt additions are recorded in `catalog-sources/printful-sweatshirts.json`.

[![Next.js](https://img.shields.io/badge/Next.js-14-black.svg)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.3-blue.svg)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-3.4-38B2AC.svg)](https://tailwindcss.com/)
[![Stripe](https://img.shields.io/badge/Stripe-Checkout-635BFF.svg)](https://stripe.com/docs/payments/checkout)

## About Apes on Keys

A-OK Shop is the official merchandise store for Apes on Keys, home of the E/ACC Monkey Theorem:

> **The E/ACC Monkey Theorem** states that if you give an infinite number of AI models an infinite amount of compute, they will eventually generate every possible text, image, video, and piece of code – including all of Shakespeare's works, their various anime adaptations, and at least 47 different AI-generated musicals where Hamlet raps.
>
> However, they'll also generate an infinite number of hallucinated Shakespeare quotes about cryptocurrency, several million images of the Bard wearing AI-made hoodies, and countless variations of "To yeet or not to yeet." The models will perpetually insist they're unsure about events after their training cutoff date" even when discussing events from the 16th century.
>
> Unlike the original typing monkeys who would take eons to produce anything coherent, modern AI can generate nonsense at unprecedented speeds and with unwavering confidence. They'll even add citations to completely imaginary academic papers and insist they're being helpful while doing so.
>
> The theorem suggests that somewhere in this infinite digital soup of content, there exists a perfect reproduction of Romeo and Juliet – though it's probably tagged as "not financial advice" and ends with a prompt to like and subscribe.
>
> _(Note: This theorem has been reviewed by approximately 2.7 million AI models, each claiming to have a knowledge cutoff date that makes them unable to verify their own existence.)_

Our products are designed for AI enthusiasts, tech professionals, and anyone who appreciates the intersection of technology and humor. We offer high-quality streetwear with designs that capture the essence of modern AI culture - "Nerd streetwear for AI junkies."

## Features

- 🚀 Built with Next.js 16 App Router
- 🔒 TypeScript for type safety
- 💅 Responsive design with Tailwind CSS
- 🛍️ Stripe Checkout, with prices checked against the catalog on the server
- 👕 Every tee and hoodie printed on demand, in XS–2XL or S–2XL depending on the blank
- 🛒 Shopping cart with local storage persistence
- 🔍 Product filtering by category and price
- 📱 Mobile-friendly interface
- 🎟️ Game reward codes (mock in development, Stripe promotion codes in production)

## Getting Started

### Prerequisites

- Node.js 22.18 or later
- (Optional) A Stripe account for checkout and real discount codes

### Installation

1. Clone the repository:

```bash
git clone https://github.com/lucasdickey/a-ok-shop.git
cd a-ok-shop
```

2. Install dependencies:

```bash
npm install
```

3. Copy `.env.example` to `.env.local` and fill in the values. The store runs without any keys; add `STRIPE_SECRET_KEY` to enable checkout and real discount codes.

4. Start the development server:

```bash
npm run dev
```

5. Open [http://localhost:3000](http://localhost:3000) in your browser.

## Deployment

### Deploying to Vercel

This app is deployed using [Vercel](https://vercel.com):

1. Push your code to a GitHub repository.

2. Import your project to Vercel:

   - Go to [Vercel](https://vercel.com) and sign in
   - Click "New Project" and import your GitHub repository
   - Configure the project settings (Next.js should be auto-detected)

3. Add environment variables:

   - In the Vercel project settings, go to the "Environment Variables" tab
   - Add the following variables:
     - `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`: checkout, discount codes, and paid-order webhooks
     - `SITE_URL`: your production domain, used for Stripe redirects
     - `RESEND_API_KEY` and `ORDER_NOTIFICATION_EMAIL`: paid-order alerts to the owner
     - `PRINTFUL_API_TOKEN` and `PRINT_FILES_GITHUB_TOKEN`: send paid orders to Printful (drafts until `PRINTFUL_AUTO_CONFIRM=true`)
     - `REDIS_URL`, `NEWSLETTER_SECRET` and `NEWSLETTER_ADMIN_TOKEN`: the mailing list (sign-ups, unsubscribe links, owner export)
     - See `.env.example` for the full list

4. Deploy the project.

### Important Production Considerations

1. **Secure API Access**: Keep Stripe and Resend keys in Vercel environment variables only.

2. **Performance Optimization**: Consider enabling caching strategies for product data to improve performance.

3. **Analytics**: Set up analytics to track user behavior and conversion rates.

4. **Testing**: Thoroughly test the checkout process and discount code generation in production.

## Catalog and Checkout

- **Catalog:** `product-catalog.json`, read through `app/lib/catalog.ts`. Edit it to change content; see [STRIPE_CATALOG_SYNC.md](./STRIPE_CATALOG_SYNC.md) to keep Stripe products and prices in step.
- **Sizes:** every tee and hoodie is printed on demand in XS–2XL (`app/lib/sizes.ts`), less any size its blank lacks (a product's `supportedSizes`, such as S–2XL where the blank has no XS) or that is off sale in one color (`availableForSale: false` on that variant, as for White XS on the Bella + Canvas 3001). The size a shopper picks is recorded on the Stripe line item and in the owner's order email.
- **Checkout:** `/api/catalog/checkout` re-prices every line from the catalog and creates a Stripe Checkout session. Free shipping at $50; $9.99 below that.
- **Share cards:** a shared product link unfolds into a 1200×630 card with the product's photo, name and price (`app/lib/share.ts`, pictures in `public/images/share/`). After adding a product or changing a price, name, first photo or the sizes on sale, run `npm run share-cards -- <handle>` and commit the picture and `app/data/share-cards.json`; until then the page shows the site-wide card and `npm test` names the card to redraw. To read the tags as X does, run `npm run build && npm start`, then `npm run check:share-cards` (or pass a preview or live address).

### Testing the Storefront

After deployment, verify that:

- Products are loading correctly
- Category filtering works as expected
- The cart functionality operates properly
- Checkout redirects to Stripe with the chosen size and color on each line
- Discount code generation works (mock codes without Stripe)

## Discount Code Feature

Each round of Run, Human, Run! starts by asking `/api/discount/ticket` for a signed run ticket; winning sends it to `/api/discount`. A request without a ticket, with one issued less than an honest win takes (4 seconds; 0.75 on a local server), or with one that already printed a code gets no code (`app/lib/game-ticket.ts`).

- **Without Stripe**: Generates mock discount codes for testing
- **With Stripe**: Creates a real single-use 25% Stripe promotion code, valid for 30 days, that shoppers enter at checkout

## Hosted Checkout for Agents

The storefront takes orders from agents over HTTP through its own draft checkout, using Stripe's hosted checkout page for payment. It is not the published Agentic Commerce Protocol (ACP) flow; "ACP" stays in the addresses and fields that agents already use. All endpoints live under `/api/acp/*` and share the existing `STRIPE_SECRET_KEY` configuration. Product metadata is served directly from the bundled `product-catalog.json` snapshot.

Building a shopping agent? The shop's page for developers, [A real store to test agent checkout against](https://a-ok.ai/agents/developers?src=github), has the addresses, sample requests, and how to test an order without paying.

| Endpoint | Method | Description |
| --- | --- | --- |
| `/api/acp/catalog` | `GET` | Returns the full ACP product catalog including variants, media, pricing, and sizing metadata. |
| `/api/acp/checkout` | `POST` | Creates a Stripe Checkout Session from ACP cart items (variant ID, quantity, size and color) and returns the hosted checkout URL, where the shopper enters shipping and payment. With `"dry_run": true` it returns a quote and creates nothing. |
| `/api/acp/webhook` | `POST` | Mirrors the existing Stripe webhook handler for ACP checkout lifecycle events. |

`POST /api/acp/checkout` accepts an optional `Idempotency-Key` header, passed to Stripe as the checkout session's idempotency key: the same request with the same key returns the same session (Stripe keeps keys for at least 24 hours). It is ignored with `dry_run`. The machine-payment purchase (`/api/mpp/purchase`) ignores the header; a retry with the same payment request is charged once.

### CORS Configuration

ACP endpoints implement origin-based CORS validation for security.

**Development Mode** (`NODE_ENV=development`):
- All `localhost` origins are automatically allowed on **any port** (e.g., `http://localhost:3000`, `http://localhost:3001`, `http://localhost:9999`)
- Also supports `127.0.0.1` origins
- This allows running multiple apps concurrently without configuration

**Production Mode**:
Default allowed origins:
- `https://a-ok.ai`
- `https://www.a-ok.ai`
- `https://a-ok.shop` (legacy, during the domain move)
- `https://www.a-ok.shop` (legacy, during the domain move)

To configure custom allowed origins for production, set the `ACP_ALLOWED_ORIGINS` environment variable:

```bash
ACP_ALLOWED_ORIGINS=https://agent.example.com,https://api.partner.com
```

### Example Checkout Payload

```json
POST /api/acp/checkout
{
  "cart": {
    "items": [
      { "variantId": "gid://a-ok/ProductVariant/47200000000290", "quantity": 2, "size": "M", "color": "Red" }
    ]
  },
  "success_url": "https://example.com/success",
  "cancel_url": "https://example.com/cancel",
  "customer": { "email": "buyer@example.com" },
  "locale": "en"
}

Response:

{
  "protocol": "acp-draft-2024-12",
  "checkout_session": {
    "id": "cs_test_123",
    "status": "open",
    "url": "https://checkout.stripe.com/c/pay/cs_test_123",
    "expires_at": 1716423312
  }
}
```

The checkout also reads `successUrl` and `cancelUrl` as other names for `success_url` and `cancel_url`, and `metadata` (an object of strings). Send `"dry_run": true` to get the price, shipping and the countries we ship to without creating a session. The full request is described in [`/.well-known/openapi.json`](public/.well-known/openapi.json).

Agents can also pay without a checkout page through the machine-payment purchase at `/api/mpp/purchase`; see [MPP_X402_IMPLEMENTATION.md](MPP_X402_IMPLEMENTATION.md).

## Project Structure

```
a-ok-shop/
├── app/                  # Next.js App Router
│   ├── api/              # API routes
│   │   └── discount/     # Discount code generation endpoint
│   │   └── product/      # Product-related components
│   │   └── ui/           # UI components
│   ├── lib/              # Utility libraries
│   ├── products/         # Product listing and detail pages
│   ├── types/            # TypeScript type definitions
│   ├── utils/            # Utility functions
│   ├── globals.css       # Global styles
│   ├── layout.tsx        # Root layout
│   └── page.tsx          # Homepage
├── public/               # Static assets
├── next.config.js        # Next.js configuration
├── package.json          # Project dependencies
├── postcss.config.js     # PostCSS configuration
├── tailwind.config.js    # Tailwind CSS configuration
└── tsconfig.json         # TypeScript configuration
```

## Future Enhancements

- [ ] TipTap CMS integration for editable content blocks
- [ ] Countdown timer for limited product drops
- [ ] Analytics integration (GA4, Facebook Pixel)
- [ ] User authentication
- [ ] Wishlist functionality
- [ ] Product reviews
- [ ] Internationalization support
- [ ] AI-generated product descriptions that cite non-existent academic papers

## Possible TODO Items

### Medium-term Enhancements

- [ ] **Analytics tracking** - Track how many discount codes are generated and used
- [ ] **Mobile optimization** - Ensure the discount component looks great on all devices
- [ ] **Performance improvements** - Add loading states, optimize images, implement caching
- [ ] **SEO enhancements** - Better meta tags, structured data, social sharing
- [ ] **Error handling** - Better error states and user feedback throughout the app
- [ ] **Accessibility improvements** - ARIA labels, keyboard navigation, screen reader support

### Feature Additions

- [ ] **Customer account integration** - Track discount usage per customer
- [ ] **Product reviews/ratings** - Social proof for products
- [ ] **Wishlist functionality** - Let customers save items for later
- [ ] **Email capture** - Newsletter signup with discount incentive
- [ ] **Social sharing** - Share products on social media with auto-generated discount codes
- [ ] **Abandoned cart recovery** - Email sequence with discount codes for incomplete purchases
- [ ] **Loyalty program** - Points system with tiered discount benefits
- [ ] **Inventory notifications** - Email alerts when out-of-stock items are back
- [ ] **Product bundles** - Create bundle deals with special pricing
- [ ] **Gift cards** - Digital gift card purchase and redemption system

### Advanced Features

- [ ] **A/B testing framework** - Test different discount percentages and UI variations
- [ ] **Personalization engine** - AI-driven product recommendations and custom discount offers
- [ ] **Multi-currency support** - International customers with local pricing
- [ ] **Progressive Web App (PWA)** - Offline functionality and app-like experience
- [ ] **Voice commerce** - Integration with voice assistants for product search
- [ ] **AR/VR preview** - Virtual try-on for apparel items
- [ ] **Blockchain integration** - NFT-based products or crypto payment options

## Connect with Apes on Keys

- Website: [apesonkeys.com](https://www.apesonkeys.com)
- Twitter: [@apesonkeys](https://x.com/apesonkeys)
- Email: info@a-ok.ai

## License

This project is licensed under the MIT License - see the LICENSE file for details.

> _Disclaimer: This README has been reviewed by at least 13 AI models, none of which can verify whether they actually wrote it due to their knowledge cutoff dates._

## Storefront design review

Open `/concepts` to compare all 27 storefront concepts at desktop or mobile width, including fullscreen comparison. Club Receipt (27) opens by default. The Astra Round 5 filter shows Print Room (24), The Human Edit (25), and Off Model (26). These three use six identical catalog products, isolated preview bags, artwork inspection, and an explicitly labeled existing-sample generator preview. Their bags never create orders. The separate Claude Code round (21–23) retains its real-cart behavior.

See [the round-four review](session/0907-codex-gpt6/design-concepts.md) for the recommendation, tradeoffs, verification, and regeneration instructions. Direct previews are also listed at `/design-concepts/`.

See [the Astra round-five review](session/0923-astra-round-five/review.md) for the 20-concept audit, weighted comparison, and verification. Astra’s original draft numbers 21–23 became 24–26 at publication to preserve the already-published Claude Code trio.

### Club Receipt — concept 27

Open `/design-concepts/27-club-receipt.html` for the Hallucination Club × Receipt Machine concept. Acid yellow, red, cobalt, arched photography, receipt perforations, barcodes, and offset shadows. Category filters and the mobile menu work; product links open existing product pages for options and checkout. Display prices are a snapshot of `product-catalog.json`. This standalone concept does not replace the storefront homepage.

## Chaos Monkeys

A series of A-OK apes. Most mornings a Mac drafts about six with Claude and GPT-6-Astra, using the Claude Code and Codex logins already on it: no API keys, no CI. With `--zingers`, one draft riffs on the day's [Zingers](https://zingers.dev) story. A person approves each one before it is published, and each shipped monkey appears on the homepage ("Latest drop") and at `/chaos-monkeys`. Claude picked most of the shop's newest shirts. The site reads `app/data/chaos-monkeys.json` and rejects a malformed entry at build time. Setup, commands, and safety notes are in [scripts/chaos-monkeys/README.md](scripts/chaos-monkeys/README.md).
