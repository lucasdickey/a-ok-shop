import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sitemap from "@/app/sitemap";
import { RETURNS_EMAIL } from "@/app/lib/returns";
import { SITE_URL } from "@/app/lib/site";
import { CONTACT_PATH, SITE_CONTACT_EMAIL, SITE_LEGAL_NAME } from "@/app/lib/site-jsonld";

// The contact page (/contact): Google's Merchant Center rules ask that a shop's contact details be easy to
// find from every page and the same in the footer, the contact page and Merchant Center. The page may give
// only what the site already publishes, and never a phone number or street address it doesn't.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
/** A page's code with the returns address it takes from app/lib/returns.ts written out, as a visitor sees it. */
const withReturnsEmail = (code: string) => code.replaceAll("{RETURNS_EMAIL}", RETURNS_EMAIL);
const page = read("app/contact/page.tsx");
// The page's code with its comments set aside, for checks on what it says.
const shown = page.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const footer = read("app/components/layout/Footer.tsx");

test("the page lives at /contact, in the sitemap, and the footer links it from every page", () => {
  assert.equal(CONTACT_PATH, "/contact");
  assert.ok(existsSync(path.join(root, "app/contact/page.tsx")));
  assert.ok(sitemap().some((entry) => entry.url === `${SITE_URL}/contact`));
  assert.match(page, /shareMetadata\(\{\s+path: CONTACT_PATH,/);
  assert.doesNotMatch(page, /robots|noindex/);
  // The footer's policy row, beside Shipping, Returns, Privacy and Terms.
  assert.match(footer, /<Link href="\/contact" className=\{linkClass\}>\s+Contact\s+<\/Link>\s+<Link href="\/shipping"/);
});

test("the footer, which shows on every page with the site's header, still carries the email itself", () => {
  assert.ok(footer.includes(`mailto:${SITE_CONTACT_EMAIL}`));
  const chrome = read("app/components/layout/SiteChrome.tsx");
  assert.match(chrome, /const CHROME_FREE_ROUTES = \["\/concepts"\];/);
});

test("every address on the page is one the site already publishes on its policy pages", () => {
  const published = ["app/terms/page.tsx", "app/returns/page.tsx", "app/privacy/page.tsx", "app/shipping/page.tsx"]
    .map(read)
    .map(withReturnsEmail)
    .join("\n");
  const addresses = Array.from(new Set(Array.from(withReturnsEmail(page).matchAll(/[a-z]+@a-ok\.ai/g), (match) => match[0])));
  assert.equal(SITE_CONTACT_EMAIL, "info@a-ok.ai");
  assert.ok(page.includes("mailto:${SITE_CONTACT_EMAIL}"));
  for (const address of addresses.concat(SITE_CONTACT_EMAIL)) assert.ok(published.includes(address), address);
  assert.deepEqual(addresses.sort(), ["privacy@a-ok.ai", "returns@a-ok.ai"]);
  // The X profile is the one the footer links.
  assert.ok(page.includes('"https://x.com/apesonkeys"') && footer.includes('"https://x.com/apesonkeys"'));
});

test("it gives no phone number or street address, and names the company as the Terms do", () => {
  assert.doesNotMatch(shown, /tel:|phone|\(\d{3}\)|\d{3}[-. ]\d{3}[-. ]\d{4}|street|suite|\bP\.?O\.? Box/i);
  assert.match(page, /\{SITE_LEGAL_NAME\}, doing business as A-OK/);
  assert.ok(read("app/terms/page.tsx").includes(`${SITE_LEGAL_NAME}, doing business as`));
});

test("it states no refund rule or delivery time of its own, only links to the pages that do", () => {
  assert.match(page, /<Link href="\/returns">Return Policy<\/Link>/);
  assert.match(page, /<Link href="\/shipping">Shipping<\/Link>/);
  assert.doesNotMatch(shown, /\d+\s*(-|–|to)\s*\d+\s+(business )?days|\$\d|30-day|exchange/i);
});

test("every page and component gives shoppers only the addresses the policy pages publish", () => {
  // Google asks for the same contact details everywhere; an address shown nowhere else reads as a stray.
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith(".tsx")) files.push(full);
    }
  };
  walk(path.join(root, "app"));
  const shownAddresses = new Set<string>();
  for (const file of files) {
    for (const match of Array.from(withReturnsEmail(readFileSync(file, "utf8")).matchAll(/[a-z0-9._-]+@a-ok\.ai/g))) shownAddresses.add(match[0]);
  }
  assert.deepEqual(Array.from(shownAddresses).sort(), ["info@a-ok.ai", "privacy@a-ok.ai", "returns@a-ok.ai"]);
  assert.match(read("app/monthly-deals/success/page.tsx"), /href=\{`mailto:\$\{SITE_CONTACT_EMAIL\}`\}/);
});
