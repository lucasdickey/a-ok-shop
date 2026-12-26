import type { Metadata } from "next";
import { Space_Grotesk, Barlow_Condensed } from "next/font/google";
// Vercel's page-view count, with no order reference in the page address (see VercelAnalytics.tsx).
import Analytics from "./components/analytics/VercelAnalytics";
import "./globals.css";
import SiteChrome from "./components/layout/SiteChrome";
import CartProvider from "./components/cart/CartProvider";
import CartDrawer from "./components/cart/CartDrawer";
import { GiftCardsOnProvider } from "./components/GiftCardOffer";
import { giftCardsOn } from "./lib/gift-code";
import GameModal from "./components/game/GameModal";
import WebMcpTools from "./components/WebMcpTools";
import EarlyTaps from "./components/EarlyTaps";
import { SITE_URL } from "./lib/site";
import { setKindsByHandle } from "./lib/sets-server";
import { SITE_DESCRIPTION, SITE_NAME, SITE_SHARE_DESCRIPTION, SITE_SHARE_IMAGE, SITE_SHARE_TITLE, SITE_TITLE } from "./lib/share";
import PostHogInit from "./components/analytics/PostHogInit";
import SourceTagInit from "./components/analytics/SourceTagInit";
import { KEEP_SERVER_PAGE_SCRIPT } from "./lib/keep-server-page";
import { REDRAW_AFTER_BACK_SCRIPT } from "./lib/redraw-after-back";
import { EARLY_TAPS_SCRIPT } from "./lib/early-taps";
import { LETTER_ROOM_SCRIPT } from "./lib/letter-room";
import { NEWS_FEED_PATH, NEWS_FEED_TITLE } from "./lib/news-feed";

const spaceGrotesk = Space_Grotesk({ 
  subsets: ["latin"],
  variable: '--font-space-grotesk',
  display: 'swap',
});
// Headline face for the Club Receipt design. Every page asks for this file ahead of its style sheet, without which
// nothing shows, and on a weak signal each file ahead costs time. So this is only the weight that headlines use.
const barlowCondensed = Barlow_Condensed({
  subsets: ["latin"],
  variable: '--font-display',
  weight: '800',
  display: 'swap',
});
// Its lighter weight, fetched when a page shows it. It has the same family name, so the browser picks the file by
// font-weight. Pages with running text in it ask for it first (app/lib/headline-bold.ts).
const barlowCondensedBold = Barlow_Condensed({
  subsets: ["latin"],
  variable: '--font-display',
  weight: '700',
  display: 'swap',
  preload: false,
});

export const metadata: Metadata = {
  // Makes every picture and page address in the tags below a full a-ok.ai address.
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  icons: {
    // Small copies of /images/a-ok-o-face.png, so each page skips the 263 KB original.
    icon: [{ url: "/images/a-ok-o-face-64.png", sizes: "64x64", type: "image/png" }],
    apple: [{ url: "/images/a-ok-o-face-180.png", sizes: "180x180", type: "image/png" }],
  },
  // The site-wide card, for pages without their own. Pages set their own address (app/lib/share.ts).
  openGraph: {
    title: SITE_SHARE_TITLE,
    description: SITE_SHARE_DESCRIPTION,
    siteName: SITE_NAME,
    images: [SITE_SHARE_IMAGE],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_SHARE_TITLE,
    description: SITE_SHARE_DESCRIPTION,
    images: [SITE_SHARE_IMAGE],
  },
};

// Chrome and Edge run WebMCP for visitors only on sites in their Origin Trials. Set this to the
// trial token(s), comma-separated, to turn it on (see .env.example).
const WEBMCP_TRIAL_TOKENS = (process.env.NEXT_PUBLIC_WEBMCP_ORIGIN_TRIAL_TOKENS ?? "")
  .split(",")
  .map((token) => token.trim())
  .filter(Boolean);

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // The script below may mark <html> before React sees it. This quiets only that: what is inside is still compared.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* If a script file fails to load, the page the server sent stays on screen instead of the
            error screen, for Google and shoppers alike (app/lib/keep-server-page.ts). */}
        <script dangerouslySetInnerHTML={{ __html: KEEP_SERVER_PAGE_SCRIPT }} />
        {/* After the browser's Back from Stripe, Safari's engine can leave links dead without this
            (app/lib/redraw-after-back.ts). It has to run before React. */}
        <script dangerouslySetInnerHTML={{ __html: REDRAW_AFTER_BACK_SCRIPT }} />
        {/* Keeps a tap on a size, a color, Add to Cart, the cart or the menu made before the buttons work
            (app/lib/early-taps.ts). It has to run before React. */}
        <script dangerouslySetInnerHTML={{ __html: EARLY_TAPS_SCRIPT }} />
        {/* Fonts come from next/font above, served from this site. No Google Fonts stylesheet here:
            it blocked the first paint on phones (about 0.7 s) and loaded Space Grotesk a second time. */}
        {WEBMCP_TRIAL_TOKENS.map((token) => (
          <meta key={token} httpEquiv="origin-trial" content={token} />
        ))}
        {/* The news feed, for feed readers (app/lib/news-feed.ts). Here, not in metadata.alternates: a page's
            own alternates (its canonical address, app/lib/share.ts) replace the layout's, feed link and all. */}
        <link rel="alternate" type="application/rss+xml" title={NEWS_FEED_TITLE} href={`${SITE_URL}${NEWS_FEED_PATH}`} />
      </head>
      <body className={`${spaceGrotesk.className} ${spaceGrotesk.variable} ${barlowCondensed.variable} ${barlowCondensedBold.variable}`}>
        {/* First of all, as it measures the letters before anything shows (app/lib/letter-room.ts). */}
        <script dangerouslySetInnerHTML={{ __html: LETTER_ROOM_SCRIPT }} />
        {/* Which products go in a set (app/lib/sets.ts), worked out from the catalog here for the cart. */}
        {/* Whether gift cards are on sale (SELL_GIFT_CARDS, read here on the server), for the Christmas notices. */}
        <GiftCardsOnProvider on={giftCardsOn()}>
          <CartProvider setKinds={setKindsByHandle()}>
            <SiteChrome>{children}</SiteChrome>
            <CartDrawer />
            <GameModal />
            <WebMcpTools />
          </CartProvider>
        </GiftCardsOnProvider>
        {/* After the cart, so that the saved cart is back before an early tap adds to it. */}
        <EarlyTaps />
        <PostHogInit />
        <SourceTagInit />
        <Analytics />
      </body>
    </html>
  );
}
