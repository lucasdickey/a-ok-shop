import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { jsonLdText } from "@/app/lib/item-list";
import { SITE_TITLE } from "@/app/lib/share";
import { SITE_URL } from "@/app/lib/site";
import {
  CONTACT_PATH,
  SITE_ALTERNATE_NAMES,
  SITE_CONTACT_EMAIL,
  SITE_DISPLAY_NAME,
  SITE_LEGAL_NAME,
  SITE_LOGO_PATH,
  SITE_PROFILES,
  siteJsonLd,
} from "@/app/lib/site-jsonld";

/*
 * The home page tells Google the site's name and the store behind it (schema.org WebSite and
 * OnlineStore, a kind of Organization), so brand searches find the shop and its result shows the
 * right name. Google reads this only on the home page, with the home page's own address.
 */

const root = process.cwd();
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

type Node = { "@type": string; "@id": string; name: string; alternateName: string[]; url: string; [key: string]: unknown };

// Parsed from the exact text the page puts inside its <script type="application/ld+json">.
const data = JSON.parse(jsonLdText(siteJsonLd())) as { "@context": string; "@graph": Node[] };
const nodeOf = (type: string) => data["@graph"].find((node) => node["@type"] === type);

test("the home page's data parses as JSON and names a WebSite and an Organization at the home page's address", () => {
  assert.equal(data["@context"], "https://schema.org");
  const website = nodeOf("WebSite");
  const store = nodeOf("OnlineStore");
  assert.ok(website, "a WebSite node");
  assert.ok(store, "an OnlineStore node (schema.org's Organization type for a shop that sells on the web)");
  assert.equal(website.url, `${SITE_URL}/`);
  assert.equal(store.url, `${SITE_URL}/`);
  assert.equal(website.publisher && (website.publisher as { "@id": string })["@id"], store["@id"]);
});

test("the site goes by A-OK, with Apes On Keys and the lowercase domain as other names", () => {
  for (const node of [nodeOf("WebSite")!, nodeOf("OnlineStore")!]) {
    assert.equal(node.name, "A-OK");
    assert.deepEqual(node.alternateName, ["Apes On Keys", "a-ok.ai"]);
  }
  // Google wants the name used the same way across the home page: its title says both names.
  assert.match(SITE_TITLE, new RegExp(SITE_DISPLAY_NAME));
  assert.match(SITE_TITLE, new RegExp(SITE_ALTERNATE_NAMES[0]));
  // A domain may only be a fallback name, written in lowercase, and comes last.
  const domain = SITE_ALTERNATE_NAMES[SITE_ALTERNATE_NAMES.length - 1];
  assert.equal(domain, domain.toLowerCase());
});

test("the store names the company that runs it, as the Terms, privacy page and footer do", () => {
  assert.equal(SITE_LEGAL_NAME, "One-Off Dev, Inc");
  assert.equal(nodeOf("OnlineStore")!.legalName, SITE_LEGAL_NAME);
  // The seller is One-Off Dev, Inc, trading as A-OK; Apes On Keys is the brand, not the company.
  // The footer gives the copyright holder alone, so it stays one line where it was one line.
  assert.match(read("app/components/layout/Footer.tsx"), new RegExp(`&copy; <span suppressHydrationWarning>\\{new Date\\(\\)\\.getFullYear\\(\\)\\}</span> ${SITE_LEGAL_NAME} ·`));
  for (const file of ["app/terms/page.tsx", "app/privacy/page.tsx"]) {
    assert.ok(read(file).includes(`${SITE_LEGAL_NAME}, doing business as A-OK`), file);
  }
  for (const file of ["app/terms/page.tsx", "app/privacy/page.tsx", "app/components/layout/Footer.tsx"]) {
    assert.doesNotMatch(read(file), /c\/o Apes on Keys|property\s+of Apes on Keys|and Apes on Keys shall|A-OK Store/i, file);
  }
});

test("the logo is the brand's badge, served by the site, and big enough for Google", () => {
  assert.equal(nodeOf("OnlineStore")!.logo, `${SITE_URL}${SITE_LOGO_PATH}`);
  const file = path.join(root, "public", SITE_LOGO_PATH);
  assert.ok(existsSync(file), SITE_LOGO_PATH);
  // A baseline JPEG's size sits in its SOF0 marker: height, then width. Google wants 112px at least.
  const jpeg = readFileSync(file);
  const sof = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
  assert.ok(sof > 0, "a baseline JPEG");
  assert.ok(jpeg.readUInt16BE(sof + 5) >= 112 && jpeg.readUInt16BE(sof + 7) >= 112);
});

test("sameAs names only profiles the site's own footer already links", () => {
  const footer = read("app/components/layout/Footer.tsx");
  assert.deepEqual(nodeOf("OnlineStore")!.sameAs, [...SITE_PROFILES]);
  // The footer may link a tab of the profile, like a channel's videos.
  for (const profile of SITE_PROFILES) assert.ok(footer.includes(`"${profile}"`) || footer.includes(`"${profile}/`), profile);
});

test("the footer's About opens the shop's own press page, and neither it nor sameAs names apesonkeys.com", () => {
  // No site is published at apesonkeys.com, so a visitor or a search engine sent there meets an error page.
  const footer = read("app/components/layout/Footer.tsx");
  assert.match(footer, /<Link href="\/press" className=\{linkClass\}>\s+About\s+<\/Link>/);
  assert.ok(existsSync(path.join(root, "app/press/page.tsx")));
  assert.doesNotMatch(footer, /\/\/(www\.)?apesonkeys\.com/);
  assert.doesNotMatch(SITE_PROFILES.join(" "), /apesonkeys\.com/);
});

test("the store gives the footer's email and the contact page as its customer support contact", () => {
  const store = nodeOf("OnlineStore")!;
  assert.equal(store.email, SITE_CONTACT_EMAIL);
  assert.deepEqual(store.contactPoint, {
    "@type": "ContactPoint",
    contactType: "customer support",
    email: SITE_CONTACT_EMAIL,
    url: `${SITE_URL}${CONTACT_PATH}`,
  });
  // The same address the footer shows on every page.
  assert.ok(read("app/components/layout/Footer.tsx").includes(`"mailto:${SITE_CONTACT_EMAIL}"`));
  // The shop publishes no phone number or street address, so its data gives neither.
  assert.equal(store.telephone, undefined);
  assert.equal(store.address, undefined);
});

test("the data is on the home page and on no other page", () => {
  assert.match(read("app/page.tsx"), /jsonLdText\(siteJsonLd\(\)\)/);
  const pages: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.tsx?$/.test(name)) pages.push(path.relative(root, full));
    }
  };
  walk(path.join(root, "app"));
  const users = pages.filter((file) => file !== "app/lib/site-jsonld.ts" && /siteJsonLd\(/.test(read(file)));
  assert.deepEqual(users, ["app/page.tsx"]);
});
