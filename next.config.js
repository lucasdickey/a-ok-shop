const { execFileSync } = require('node:child_process');

/** PLACING_BUSINESS_DAYS in app/lib/placing.ts, which this file can't import; tests keep the two equal. */
const HAND_PLACING_DAYS = '2';

/**
 * What the site has to know about placing orders with Printful, worked out when it is built
 * (scripts/europe-placing-days.ts, app/lib/placing-days.ts):
 * - europePlacingDays, the wait to allow for placing an order to Europe: "0" once automatic Printful
 *   orders are fully on for every piece that may ship to Europe, else the hand-placing wait.
 * - printFilesKeyEnds, when the print-files key ends: a date or "never", and "" unless GitHub accepts it.
 * The wait goes into the browser's and the server's code alike (app/lib/placing.ts), so both agree on
 * which European countries are open. Both are always set, so a value set by hand under their names in Vercel
 * never reaches the server: if the check can't run, or prints anything else, they are the hand-placing
 * wait (HAND_PLACING_DAYS) and "".
 */
function placingAtBuild() {
  try {
    const out = execFileSync(
      process.execPath,
      ['--no-warnings', '--import', './scripts/test/register.mjs', 'scripts/europe-placing-days.ts'],
      { cwd: __dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }
    );
    const [, days, keyEnds] = /^(\d+)\n(never|\d{4}-[\dT:.-]+Z|)\s*$/.exec(out) ?? [];
    return { europePlacingDays: days ?? HAND_PLACING_DAYS, printFilesKeyEnds: keyEnds ?? '' };
  } catch {
    return { europePlacingDays: HAND_PLACING_DAYS, printFilesKeyEnds: '' };
  }
}

const { europePlacingDays, printFilesKeyEnds } = placingAtBuild();

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Read by europePlacingBusinessDays (app/lib/placing.ts) and printFilesKeyWorks (app/lib/placing-days.ts).
  env: { AOK_EUROPE_PLACING_DAYS: europePlacingDays, AOK_PRINT_FILES_KEY_ENDS: printFilesKeyEnds },
  // Tell webpack to ignore the v0-retro-style-game-concept directory
  webpack: (config, { dev, isServer, defaultLoaders }) => {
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
    } else {
      // Next.js rewrites the browser files in its own client folders for the browsers in package.json's browserslist, but not
      // this one from its server folder, which every page loads too. Chrome before 85 and Safari before 14 can't read it as it
      // is, and the page's buttons wouldn't work. `npm run build` looks for this in every browser script
      // (scripts/browser-scripts.eslintrc.js).
      config.module.rules.push({
        test: /[\\/]next[\\/]dist[\\/](?:esm[\\/])?server[\\/]app-render[\\/]async-local-storage\.js$/,
        use: { ...defaultLoaders.babel, options: { ...defaultLoaders.babel.options, transpilePackages: ['next'] } },
      });
    }

    return config;
  },
  // Both gallery routes list pictures from a file or a fixed list in production, and read the folder only in
  // development. Without this, Next.js packs all of public/ into each, past the 250 MB a Vercel function may hold.
  outputFileTracingExcludes: {
    '/api/gallery': ['./public/**/*'],
    '/api/local-gallery': ['./public/**/*'],
  },
  images: {
    // The one quality the shop's pages ask for.
    qualities: [75],
    // The least time, in seconds, a resized picture is kept: as before Next.js 16, whose own default is four hours.
    minimumCacheTTL: 60,
    // Opening a resized picture's address shows it, as before, instead of saving it.
    contentDispositionType: 'inline',
  },
  // Every browser and crawler gets a page's title, main address and share card in its head. Without this, Next.js sends them
  // later, in the body, to all but the bots it knows need them early.
  htmlLimitedBots: /.*/,
  // `next dev` would otherwise write its own notes into AGENTS.md (agentUpgrade, below, too).
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    // For 30 seconds a link back to a page just seen shows that page again, tee colors and all, as before Next.js 15.
    staleTimes: { dynamic: 30 },
    // Type-checks the shop's code in the build, not its *.test.ts files, as before Next.js 16.
    useTypeScriptCli: false,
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
    // The gift card's thank-you page too. All three thank-you pages also set no referrer at all themselves, in
    // their metadata, which is what a browser goes by there.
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
