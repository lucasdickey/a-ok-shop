import type { Metadata } from "next";
import { Space_Grotesk, Barlow_Condensed } from "next/font/google";
// Vercel's page-view count, with no order reference in the page address (see VercelAnalytics.tsx).
import Analytics from "./components/analytics/VercelAnalytics";
import "./globals.css";
import SiteChrome from "./components/layout/SiteChrome";
import CartProvider from "./components/cart/CartProvider";
import CartDrawer from "./components/cart/CartDrawer";
import GameModal from "./components/game/GameModal";
import WebMcpTools from "./components/WebMcpTools";
import { SITE_URL } from "./lib/site";
import { setKindsByHandle } from "./lib/sets-server";
import { SITE_DESCRIPTION, SITE_NAME, SITE_SHARE_DESCRIPTION, SITE_SHARE_IMAGE, SITE_SHARE_TITLE, SITE_TITLE } from "./lib/share";
import PostHogInit from "./components/analytics/PostHogInit";
import SourceTagInit from "./components/analytics/SourceTagInit";

const spaceGrotesk = Space_Grotesk({ 
  subsets: ["latin"],
  variable: '--font-space-grotesk',
  display: 'swap',
});
// Headline face for the Club Receipt design.
const barlowCondensed = Barlow_Condensed({
  subsets: ["latin"],
  variable: '--font-display',
  weight: ['700', '800', '900'],
  display: 'swap',
});

export const metadata: Metadata = {
  // Makes every picture and page address in the tags below a full a-ok.ai address.
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  icons: {
    icon: [{ url: "/images/a-ok-o-face.png" }],
    apple: [{ url: "/images/a-ok-o-face.png" }],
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
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap" rel="stylesheet" />
        {WEBMCP_TRIAL_TOKENS.map((token) => (
          <meta key={token} httpEquiv="origin-trial" content={token} />
        ))}
      </head>
      <body className={`${spaceGrotesk.className} ${spaceGrotesk.variable} ${barlowCondensed.variable}`}>
        {/* Which products go in a set (app/lib/sets.ts), worked out from the catalog here for the cart. */}
        <CartProvider setKinds={setKindsByHandle()}>
          <SiteChrome>{children}</SiteChrome>
          <CartDrawer />
          <GameModal />
          <WebMcpTools />
        </CartProvider>
        <PostHogInit />
        <SourceTagInit />
        <Analytics />
      </body>
    </html>
  );
}
