"use client";

import Image from "next/image";
import Link from "next/link";
import { FaYoutube, FaSpotify, FaGithub, FaSoundcloud } from 'react-icons/fa';
import { usePathname } from "next/navigation";
import NewsletterSignup from "@/app/components/NewsletterSignup";
import { footerSignupShown } from "@/app/lib/newsletter";

// Links are 44px tall below desktop so they are easy to tap.
const linkClass =
  "inline-flex min-h-[44px] items-center no-underline decoration-2 underline-offset-4 hover:underline lg:min-h-0";

export default function Footer() {
  // The wallpapers and press pages show the form beside their downloads, so one form a page.
  const signupShown = footerSignupShown(usePathname());
  return (
    <footer className="border-t-2 border-dark bg-club-yellow px-5 pb-6 pt-8 sm:px-8 lg:px-12">
      <div className="flex flex-wrap items-center gap-5 pb-8 lg:gap-11">
        <Link
          href="/"
          className="w-full font-[Arial,sans-serif] text-[88px] font-bold leading-none tracking-[-0.09em] no-underline sm:w-auto lg:text-[clamp(70px,10vw,145px)]"
          aria-label="A-OK home"
        >
          A–OK
        </Link>
        <p className="font-mono text-[11px] leading-relaxed sm:text-xs">
          APES ON KEYS.
          <br />
          HUMANS IN CLOTHES.
          <br />
          THANKS FOR BEING WEIRD.
        </p>
        {/* A real QR code for https://a-ok.ai (generated once; public/images/a-ok-qr.svg). */}
        <Link
          href="/"
          className="flex items-center gap-3 no-underline lg:ml-auto"
          aria-label="A-OK home (QR code for a-ok.ai)"
        >
          <Image
            src="/images/a-ok-qr.svg"
            alt=""
            width={96}
            height={96}
            unoptimized
            className="h-20 w-20 border-2 border-dark bg-club-slip p-1.5 shadow-hard-sm lg:h-24 lg:w-24"
          />
          <span className="micro text-[10px] leading-relaxed">
            Scan me.
            <br />
            a-ok.ai
          </span>
        </Link>
      </div>

      {signupShown && (
        <div className="border-t-2 border-dashed border-dark py-8">
          <NewsletterSignup source="footer" className="relative max-w-xl" />
        </div>
      )}

      <div className="grid grid-cols-1 gap-8 border-t-2 border-dashed border-dark py-8 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="micro mb-3">A–OK Store</p>
          <p>Nerd streetwear for AI junkies.</p>
        </div>
        <div>
          <p className="micro mb-3">Quick links</p>
          <ul className="lg:space-y-2">
            <li>
              <Link href="/" className={linkClass}>
                Home
              </Link>
            </li>
            <li>
              <Link href="/products" className={linkClass}>
                Shop
              </Link>
            </li>
            <li>
              <Link href="/gift-guide" className={linkClass}>
                Gift guide
              </Link>
            </li>
            <li>
              <Link href="/llm-shirts" className={linkClass}>
                LLM shirts
              </Link>
            </li>
            <li>
              <Link href="/ai-agent-shirts" className={linkClass}>
                AI agent shirts
              </Link>
            </li>
            <li>
              <Link href="/gifts-for-data-scientists" className={linkClass}>
                Gifts for data scientists
              </Link>
            </li>
            <li>
              <Link href="/machine-learning-shirts" className={linkClass}>
                Machine learning shirts
              </Link>
            </li>
            <li>
              <Link href="/ai-researcher-shirts" className={linkClass}>
                AI researcher shirts
              </Link>
            </li>
            <li>
              <Link href="/software-engineer-shirts" className={linkClass}>
                Software engineer shirts
              </Link>
            </li>
            <li>
              <Link href="/team-orders" className={linkClass}>
                Team orders
              </Link>
            </li>
            <li>
              <Link href="/chaos-monkeys" className={linkClass}>
                Chaos Monkeys
              </Link>
            </li>
            <li>
              <Link href="/wallpapers" className={linkClass}>
                Free wallpapers
              </Link>
            </li>
            <li>
              <Link href="/agents" className={linkClass}>
                Send your AI agent
              </Link>
            </li>
            <li>
              <Link href="https://apesonkeys.com" target="_blank" className={linkClass}>
                About
              </Link>
            </li>
          </ul>
        </div>
        <div>
          <p className="micro mb-3">Contact</p>
          <ul className="lg:space-y-2">
            <li>
              <a href="mailto:info@a-ok.ai" className={linkClass}>
                Email: info@a-ok.ai
              </a>
            </li>
            <li>
              <Link href="https://x.com/apesonkeys" target="_blank" className={linkClass}>
                Find us on X
              </Link>
            </li>
            <li>
              <Link href="/contact" className={linkClass}>
                All contact details
              </Link>
            </li>
          </ul>
        </div>
        <div>
          <p className="micro mb-3">Follow us</p>
          <ul className="lg:space-y-2">
            <li>
              <Link
                href="https://www.youtube.com/@apesonkeys/videos"
                target="_blank"
                className={`${linkClass} flex items-center`}
              >
                <FaYoutube className="mr-2 h-5 w-5" aria-hidden="true" /> APES ON KNOWLEDGE
              </Link>
            </li>
            <li>
              <Link
                href="https://open.spotify.com/show/5mzflcTu9vWhB0Nw0lABRo"
                target="_blank"
                className={`${linkClass} flex items-center`}
              >
                <FaSpotify className="mr-2 h-5 w-5" aria-hidden="true" /> Key To Sleep
              </Link>
            </li>
            <li>
              <Link
                href="https://github.com/lucasdickey/a-ok-shop"
                target="_blank"
                className={`${linkClass} flex items-center`}
              >
                <FaGithub className="mr-2 h-5 w-5" aria-hidden="true" /> Go ape our shit
              </Link>
            </li>
            <li>
              <Link
                href="https://soundcloud.com/lucasdickey"
                target="_blank"
                className={`${linkClass} flex items-center`}
              >
                <FaSoundcloud className="mr-2 h-5 w-5" aria-hidden="true" /> Music To Vibe To
              </Link>
            </li>
          </ul>
        </div>
      </div>

      <div className="micro flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t-2 border-dashed border-dark pt-3 lg:gap-4 lg:pt-5">
        <span>*** KEEP THIS RECEIPT. ***</span>
        {/* On a phone the seven links get their own line and may wrap: at 320px wide they don't fit on one. */}
        <nav
          aria-label="Footer navigation"
          className="order-3 flex w-full flex-wrap gap-x-4 gap-y-2 sm:order-none sm:w-auto sm:gap-x-6"
        >
          <Link href="/contact" className={linkClass}>
            Contact
          </Link>
          <Link href="/shipping" className={linkClass}>
            Shipping
          </Link>
          <Link href="/returns" className={linkClass}>
            Returns
          </Link>
          <Link href="/privacy" className={linkClass}>
            Privacy
          </Link>
          <Link href="/terms" className={linkClass}>
            Terms
          </Link>
          <Link href="/press" className={linkClass}>
            Press
          </Link>
          <a href="/feed.xml" className={linkClass}>RSS</a>
        </nav>
        <span>
          {/* A page built last year keeps that year until the next build. Without suppressHydrationWarning,
              React calls the difference an error and draws the whole page again. */}
          &copy; <span suppressHydrationWarning>{new Date().getFullYear()}</span> One-Off Dev, Inc ·{" "}
          <a
            href="#main"
            className={linkClass}
            onClick={(event) => {
              // Go to the very top (not just to <main>), keep the address clean,
              // and move keyboard focus to the page content.
              event.preventDefault();
              const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
              window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
              document.getElementById("main")?.focus({ preventScroll: true });
            }}
          >
            Back to top ↑
          </a>
        </span>
      </div>
    </footer>
  );
}
