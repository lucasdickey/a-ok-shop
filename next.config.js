const { execFileSync } = require('node:child_process');

/** PLACING_BUSINESS_DAYS in app/lib/placing.ts, which this file can't import; tests keep the two equal. */
const HAND_PLACING_DAYS = '2';

/**
 * The wait to allow for placing an order to Europe with Printful, worked out from the shop's own
 * settings when the site is built (scripts/europe-placing-days.ts, app/lib/placing-days.ts): "0" once
 * automatic Printful orders are fully on for every piece that may ship to Europe, else the
 * hand-placing wait. It goes into the browser's and the server's code alike (app/lib/placing.ts), so
 * both agree on which European countries are open. The figure is always set, so a value set by hand
 * under this name in Vercel never reaches the server: if the check can't run, or prints anything but
 * digits, it is the hand-placing wait (HAND_PLACING_DAYS).
 */
function europePlacingDaysAtBuild() {
  try {
    const out = execFileSync(
      process.execPath,
      ['--no-warnings', '--import', './scripts/test/register.mjs', 'scripts/europe-placing-days.ts'],
      { cwd: __dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }
    ).trim();
    return /^\d+$/.test(out) ? out : HAND_PLACING_DAYS;
  } catch {
    return HAND_PLACING_DAYS;
  }
}

const europePlacingDays = europePlacingDaysAtBuild();

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Read by europePlacingBusinessDays in app/lib/placing.ts.
  env: { AOK_EUROPE_PLACING_DAYS: europePlacingDays },
  // Tell webpack to ignore the v0-retro-style-game-concept directory
  webpack: (config, { dev, isServer }) => {
    config.plugins = config.plugins || [];

    // Allow importing JSON files
    config.module.rules.push({
      test: /\.json$/,
      type: 'json',
    });

    if (isServer) {
      // Ensure the v0-retro-style-game-concept directory is not processed
      // config.watchOptions = {
      //   ...config.watchOptions,
      //   ignored: /v0-retro-style-game-concept/,
      // };
    }

    return config;
  },
  experimental: {
  },
  // PostHog is proxied through /ingest (see app/components/analytics/PostHogInit.tsx).
  // Its API paths end in a slash, so don't let Next redirect them.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: '/ingest/static/:path*', destination: 'https://us-assets.i.posthog.com/static/:path*' },
      { source: '/ingest/:path*', destination: 'https://us.i.posthog.com/:path*' },
      // Markdown versions of product pages for AI agents (app/md/products/[handle]/route.ts).
      { source: '/products/:handle([^/]+)\\.md', destination: '/md/products/:handle' },
    ];
  },
  async headers() {
    // The thank-you pages, whose address holds the order reference (?session_id=): the next page, on
    // this site or another, gets only "https://a-ok.ai/" as its referrer, so the reference goes no
    // further. PostHog also waits on any page whose referrer holds one (postHogConfig in
    // app/lib/analytics.ts), which this keeps from happening on the shop's own pages. The gift card
    // page sends no referrer at all (app/gift/[ref]/share.ts).
    // The mailing list's unsubscribe page, whose address holds a subscriber's private token (?t=), the same.
    // The gift card's thank-you page too, which also sets no referrer at all itself (app/checkout/gift-card).
    const orderRefPages = ['/checkout/success', '/checkout/gift-card', '/monthly-deals/success', '/newsletter/unsubscribe'].map((source) => ({
      source,
      headers: [{ key: 'Referrer-Policy', value: 'strict-origin' }],
    }));
    return [
      ...orderRefPages,
      // Storefront design drafts (shown in /concepts, itself unlisted): not shop pages, so search
      // engines don't list them. robots.txt still lets them in, so they can read this header.
      { source: '/design-concepts/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex' }] },
      {
        // Apply CORS headers to .well-known manifest files for agent discovery
        source: '/.well-known/:path*',
        headers: [
          {
            key: 'Access-Control-Allow-Origin',
            value: '*',
          },
          {
            key: 'Access-Control-Allow-Methods',
            value: 'GET, OPTIONS',
          },
          {
            key: 'Access-Control-Allow-Headers',
            value: 'Accept, Content-Type',
          },
          {
            key: 'Content-Type',
            value: 'application/json',
          },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
