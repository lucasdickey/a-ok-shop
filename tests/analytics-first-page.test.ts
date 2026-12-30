import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PostHog } from "posthog-js";
import { beforeSendToPostHog, cleanSavedPages, orderRefParams, postHogConfig } from "@/app/lib/analytics";

/*
 * PostHog keeps the first page it starts on in a browser, with its referrer, as the visitor's
 * first-visit record. It goes in PostHog's cookie and in the feature-flag request (/ingest/flags/),
 * neither of which passes through before_send. A buyer paying for an order an AI agent started
 * usually lands on the thank-you page (?session_id=<order reference>) as their first visit, so the
 * settings the shop starts PostHog with must keep the reference out of that record. These tests run
 * PostHog's own code for the record on the settings postHogConfig gives.
 */

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const SESSION_ID = "cs_live_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0";
const PI_ID = "pi_3QabcDEFghiJKLmnoPQRstu1";
const STRIPE = "https://checkout.stripe.com/";
// A mailing-list unsubscribe token: an address encrypted, base64url (#91's app/lib/newsletter-unsubscribe.ts).
const TOKEN = "q3Jx9_Lm2Vb8-RtYp0WcKd7sNf4HgEaZ1uIoT6yXk5Bv-Qe_Pn3Mr8Lw2Js9Dh0Gf4Ka7Uc1Yt6Ox";
const UNSUBSCRIBE = `https://a-ok.ai/newsletter/unsubscribe?t=${TOKEN}`;

// Just enough of a browser for PostHog's record: the page address, the referrer, and a link element
// it uses to split an address into host and path.
const page = { href: "https://a-ok.ai/" };
const browser = {
  location: page,
  referrer: "",
  createElement: () => {
    const link: Record<string, string> = {};
    Object.defineProperty(link, "href", {
      set(value: string) {
        const url = new URL(value);
        Object.assign(link, { host: url.host, pathname: url.pathname, search: url.search, hash: url.hash });
      },
    });
    return link;
  },
};
Object.assign(globalThis, {
  window: { location: page },
  location: page,
  document: {
    get referrer() {
      return browser.referrer;
    },
    get URL() {
      return page.href;
    },
    createElement: browser.createElement,
  },
});

// PostHog's own functions for the first-visit record (posthog-js depends on this package). Loaded
// after the stand-in browser above, since PostHog looks for the browser when it loads.
type PersonInfo = { r: string; u?: string };
const posthog = createRequire(import.meta.url)("@posthog/browser-common/utils/event-utils") as {
  getPersonInfo: (mask: boolean | undefined, custom: string[] | undefined) => PersonInfo;
  getInitialPersonPropsFromInfo: (info: PersonInfo) => Record<string, unknown>;
};

/** What PostHog would keep, and send with the feature-flag request, if it started on this page. */
function firstVisitRecord(href: string, referrer: string) {
  page.href = href;
  browser.referrer = referrer;
  const config = postHogConfig(href, referrer);
  if (!config) return null;
  const info = posthog.getPersonInfo(config.mask_personal_data_properties, config.custom_personal_data_properties);
  return { info, props: posthog.getInitialPersonPropsFromInfo(info) };
}

function assertNoRef(value: unknown) {
  const json = JSON.stringify(value);
  for (const ref of [SESSION_ID, PI_ID, TOKEN]) assert.ok(!json.includes(ref), `PostHog would keep ${ref}: ${json}`);
}

test("a thank-you page as the browser's first visit is counted, with its order reference masked", () => {
  for (const thankYou of ["/checkout/success", "/monthly-deals/success"]) {
    const record = firstVisitRecord(`https://a-ok.ai${thankYou}?session_id=${SESSION_ID}`, STRIPE);
    assert.ok(record, `PostHog doesn't start on ${thankYou}, so its visit isn't counted`);
    assertNoRef(record);
    assert.equal(record.props.$initial_current_url, `https://a-ok.ai${thankYou}?session_id=<masked>`);
    assert.equal(record.props.$initial_pathname, thankYou);
    assert.equal(record.props.$initial_referring_domain, "checkout.stripe.com");
  }
});

test("an agent's own choice of return address has its reference masked too, and its tags kept", () => {
  const record = firstVisitRecord(
    `https://a-ok.ai/thanks?utm_source=agent&order=${SESSION_ID}&paid=${encodeURIComponent(PI_ID)}`,
    STRIPE
  );
  assert.ok(record);
  assertNoRef(record);
  assert.equal(record.props.$initial_current_url, "https://a-ok.ai/thanks?utm_source=agent&order=<masked>&paid=<masked>");
  assert.equal(record.props.$initial_utm_source, "agent");
});

test("PostHog waits on a page whose order reference it can't mask", () => {
  for (const [href, referrer] of [
    [`https://a-ok.ai/gift/${SESSION_ID}`, ""], // a gift card link opened from a message
    [`https://a-ok.ai/gift/${PI_ID}?utm_source=email`, ""],
    [`https://a-ok.ai/checkout/success#${SESSION_ID}`, STRIPE], // in the hash
    [`https://a-ok.ai/checkout/success?${SESSION_ID}`, STRIPE], // a parameter with no name
    [`https://a-ok.ai/thanks?x=1?order=${SESSION_ID}`, STRIPE], // a second "?"
    [`https://a-ok.ai/gift/${encodeURIComponent(SESSION_ID)}x%2F${PI_ID}`, ""],
    ["https://a-ok.ai/", `https://a-ok.ai/checkout/success?session_id=${SESSION_ID}`], // in the referrer
    ["https://a-ok.ai/", `https://a-ok.ai/gift/${SESSION_ID}`],
  ]) {
    assert.equal(postHogConfig(href, referrer), null, `PostHog would start on ${href} from ${referrer}`);
  }
});

test("an unsubscribe link as the browser's first visit is counted, with its token masked", () => {
  for (const referrer of ["", "https://mail.google.com/"]) {
    const record = firstVisitRecord(UNSUBSCRIBE, referrer);
    assert.ok(record, "PostHog doesn't start on the unsubscribe page, so its visit isn't counted");
    assertNoRef(record);
    assert.equal(record.props.$initial_current_url, "https://a-ok.ai/newsletter/unsubscribe?t=<masked>");
    assert.equal(record.props.$initial_pathname, "/newsletter/unsubscribe");
  }
  // Every other parameter on a mailing-list page is masked too, campaign tags included.
  const tagged = firstVisitRecord(`https://a-ok.ai/newsletter/unsubscribe?utm_source=email&t=${TOKEN}&t=${TOKEN}`, "");
  assert.ok(tagged);
  assertNoRef(tagged);
  assert.equal(tagged.props.$initial_current_url, "https://a-ok.ai/newsletter/unsubscribe?utm_source=<masked>&t=<masked>&t=<masked>");
  // The token's parameter is masked on every page, should a link ever carry it elsewhere.
  const elsewhere = firstVisitRecord(`https://a-ok.ai/?t=${TOKEN}`, "");
  assert.ok(elsewhere);
  assertNoRef(elsewhere);
});

test("PostHog waits on a mailing-list page holding something it can't mask, or reached from one", () => {
  for (const [href, referrer] of [
    [`https://a-ok.ai/newsletter/unsubscribe#t=${TOKEN}`, ""], // in the hash
    [`https://a-ok.ai/newsletter/unsubscribe?${TOKEN}`, ""], // a parameter with no name
    [`https://a-ok.ai/newsletter/unsubscribe?x=1?t=${TOKEN}`, ""], // a second "?"
    [`https://a-ok.ai/newsletter/unsubscribe?t%3D${TOKEN}`, ""], // an encoded "="
    [`https://a-ok.ai/Newsletter/Unsubscribe/?t=${TOKEN}#x`, ""],
    ["https://a-ok.ai/", UNSUBSCRIBE], // in the referrer, which PostHog never masks
    ["https://a-ok.ai/products/hallucinated-tee", `https://a-ok.ai/newsletter/unsubscribe#t=${TOKEN}`],
  ]) {
    assert.equal(postHogConfig(href, referrer), null, `PostHog would start on ${href} from ${referrer}`);
  }
  // A referrer that is the mailing-list page alone is fine (the page sends only the site's address on).
  assert.ok(postHogConfig("https://a-ok.ai/", "https://a-ok.ai/newsletter/unsubscribe"));
});

test("only this site's own mailing-list pages hold PostHog back as a referrer", () => {
  // Another site's newsletter page, with a query or hash, is a normal outside visit: it is counted.
  for (const referrer of [
    "https://example.com/newsletter/weekly?issue=5",
    "https://example.com/newsletter/x?y=1",
    "https://example.com/Newsletter/#latest",
    "https://a-ok.ai.example.com/newsletter/unsubscribe?t=1", // a look-alike host is not ours
  ]) {
    const record = firstVisitRecord("https://a-ok.ai/", referrer);
    assert.ok(record, `PostHog would not start on https://a-ok.ai/ from ${referrer}`);
    assert.equal(record.props.$initial_referrer, referrer);
    assert.ok(postHogConfig("https://a-ok.ai/products/hallucinated-tee", referrer));
  }
  // The shop's own mailing-list page with a query still makes PostHog wait, on any page of the shop.
  for (const href of ["https://a-ok.ai/", "https://a-ok.ai/products/hallucinated-tee?src=x01"]) {
    assert.equal(postHogConfig(href, `https://a-ok.ai/newsletter/weekly?issue=5`), null);
    assert.equal(postHogConfig(href, UNSUBSCRIBE), null);
  }
});

test("other pages start PostHog as before, with their address and tags whole", () => {
  const href = "https://a-ok.ai/products/hallucinated-tee?utm_source=x&utm_campaign=first-buyers&src=x01#reviews";
  const record = firstVisitRecord(href, "https://news.ycombinator.com/");
  assert.ok(record);
  assert.equal(record.props.$initial_current_url, href);
  assert.equal(record.props.$initial_utm_campaign, "first-buyers");
  assert.equal(record.props.$initial_referring_domain, "news.ycombinator.com");
  const config = postHogConfig(href, "")!;
  assert.deepEqual(config.custom_campaign_params, ["src"]);
  assert.equal(config.disable_session_recording, true);
  assert.equal(config.api_host, "/ingest");
  // Alone, or in a list beside other cleaning steps (PostHog runs a list in order).
  assert.ok([config.before_send].flat().includes(beforeSendToPostHog));
});

test("only parameters holding a reference are added to the masked list", () => {
  assert.deepEqual(orderRefParams("https://a-ok.ai/?utm_source=x&src=x01"), ["session_id", "t"]);
  assert.deepEqual(orderRefParams(`https://a-ok.ai/thanks?ref=${PI_ID}&a=b#x=${SESSION_ID}`), ["session_id", "t", "ref"]);
  assert.deepEqual(orderRefParams(`https://a-ok.ai/thanks?api=api_3QabcDEFghiJKLmnoPQRstu1`), ["session_id", "t"]);
  assert.deepEqual(orderRefParams("https://a-ok.ai/newsletter/unsubscribe?utm_source=email&t=x"), ["session_id", "t", "utm_source"]);
});

test("PostHog starts only on settings read right before it starts", () => {
  const init = read("app/lib/analytics.ts");
  assert.match(
    init,
    /const config = postHogConfig\(window\.location\.href, document\.referrer\);\s*if \(!config\) \{\s*starting = null;\s*return;\s*\}\s*posthog\.init\(key, config\);/
  );
  assert.equal(init.match(/posthog\.init\(/g)?.length, 1, "PostHog is started somewhere else too");
  assert.match(read("app/components/analytics/PostHogInit.tsx"), /void initAnalytics\(key\);/);
});

test("every page passes on only the site's address as referrer, and the gift and thank-you pages none", async () => {
  const config = createRequire(import.meta.url)(path.join(root, "next.config.js")) as {
    headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]>;
  };
  const rules = (await config.headers()).flatMap(({ source, headers }) =>
    headers.filter(({ key }) => key.toLowerCase() === "referrer-policy").map(({ value }) => ({ source, value }))
  );
  // One rule for the whole site, so no page can be left out or given a wider one.
  assert.deepEqual(rules, [{ source: "/:path*", value: "strict-origin" }]);
  // Set by the page itself too, as on the gift pages.
  for (const file of [
    "app/gift/[ref]/share.ts",
    "app/checkout/gift-card/page.tsx",
    "app/checkout/success/layout.tsx",
    "app/monthly-deals/success/layout.tsx",
  ]) {
    assert.match(read(file), /^  referrer: "no-referrer",$/m, `${file} sets no referrer rule of its own`);
  }
});

/** A stand-in for PostHog holding `saved` from an earlier visit, noting what is written to it and in which order. */
function returningVisitor(saved: Record<string, unknown>) {
  const props = { ...saved };
  const calls: string[] = [];
  const client = {
    get_property: (name: string) => props[name],
    register: (changes: Record<string, unknown>) => {
      calls.push("register");
      Object.assign(props, changes);
    },
    persistence: { flush: () => calls.push("flush") },
  };
  return { props, calls, client: client as unknown as Parameters<typeof cleanSavedPages>[0] };
}

test("a returning visitor's first-visit record is cleaned like every event, and the visitor stays the same", () => {
  // PostHog's own names, so an upgrade that renames the record or its save step is noticed here.
  const load = createRequire(import.meta.url);
  const { INITIAL_PERSON_INFO } = load("posthog-js/lib/src/constants") as { INITIAL_PERSON_INFO: string };
  const { PostHogPersistence } = load("posthog-js/lib/src/posthog-persistence") as {
    PostHogPersistence: { prototype: Record<string, unknown> };
  };
  assert.equal(typeof PostHogPersistence.prototype.flush, "function");

  const visitor = { distinct_id: "visitor-1", $device_id: "visitor-1", $user_state: "anonymous" };
  const { props, calls, client } = returningVisitor({
    ...visitor,
    [INITIAL_PERSON_INFO]: { r: `https://a-ok.ai/gift/${PI_ID}`, u: `https://a-ok.ai/checkout/success?session_id=${SESSION_ID}&src=x01` },
  });
  cleanSavedPages(client);
  assert.deepEqual(props, {
    ...visitor,
    [INITIAL_PERSON_INFO]: { r: "https://a-ok.ai/gift/[order]", u: "https://a-ok.ai/checkout/success?session_id=[order]&src=x01" },
  });
  // Saved at once, not a moment later as PostHog would by itself.
  assert.deepEqual(calls, ["register", "flush"]);

  // Every other visitor's record, or none yet, is left alone.
  for (const saved of [
    { ...visitor, [INITIAL_PERSON_INFO]: { r: "https://news.ycombinator.com/", u: "https://a-ok.ai/products/hallucinated-tee?src=x01" } },
    { ...visitor, [INITIAL_PERSON_INFO]: { r: "$direct", u: "https://a-ok.ai/checkout/success?session_id=<masked>" } },
    {},
  ]) {
    const other = returningVisitor(saved);
    cleanSavedPages(other.client);
    assert.deepEqual(other.props, saved);
    assert.deepEqual(other.calls, []);
  }
});

test("the saved pages are cleaned as PostHog starts, and again at each new session", () => {
  const { CLIENT_SESSION_PROPS } = createRequire(import.meta.url)("posthog-js/lib/src/constants") as { CLIENT_SESSION_PROPS: string };
  const page = (sessionId: string) => ({ sessionId, props: { r: "$direct", u: `https://a-ok.ai/gift/${PI_ID}` } });
  const cleaned = (sessionId: string) => ({ sessionId, props: { r: "$direct", u: "https://a-ok.ai/gift/[order]" } });
  const { props, client } = returningVisitor({ distinct_id: "visitor-1", [CLIENT_SESSION_PROPS]: page("session-1") });
  let newSession = () => {};
  const posthog = Object.assign(client, { onSessionId: (callback: () => void) => (newSession = callback) });

  postHogConfig("https://a-ok.ai/", "")?.loaded?.(posthog as unknown as PostHog);
  assert.deepEqual(props[CLIENT_SESSION_PROPS], cleaned("session-1"));
  props[CLIENT_SESSION_PROPS] = page("session-2");
  newSession();
  assert.deepEqual(props, { distinct_id: "visitor-1", [CLIENT_SESSION_PROPS]: cleaned("session-2") });
});

test("a visit from Google's free listings has Google's click id masked, and the shop's src tag kept", () => {
  const record = firstVisitRecord(
    "https://a-ok.ai/products/a-ok-long-context-tee?srsltid=AfmBOoq1Xy2Zclickid&src=team-check",
    "https://www.google.com/"
  );
  assert.ok(record, "PostHog doesn't start on a page reached from a Google listing");
  assert.ok(!JSON.stringify(record).includes("AfmBOoq1Xy2Zclickid"), "PostHog would keep Google's click id");
  assert.equal(
    record.props.$initial_current_url,
    "https://a-ok.ai/products/a-ok-long-context-tee?srsltid=<masked>&src=team-check"
  );
});
