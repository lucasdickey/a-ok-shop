import { test } from "node:test";
import assert from "node:assert/strict";
import { scrubPrivateUrls } from "../app/lib/analytics";

test("unsubscribe tokens never reach PostHog, wherever an address is recorded", () => {
  const link = "https://a-ok.ai/newsletter/unsubscribe?t=SECRET-TOKEN";
  const event = scrubPrivateUrls({
    uuid: "1",
    event: "$pageview",
    properties: { $current_url: link, $referrer: link, $pathname: "/newsletter/unsubscribe", other: 3 },
    $set: { $current_url: link },
    $set_once: { $initial_current_url: link },
  });
  assert.ok(event);
  assert.equal(JSON.stringify(event).includes("SECRET-TOKEN"), false);
  assert.equal(event.properties.$current_url, "https://a-ok.ai/newsletter/unsubscribe");
  assert.equal(event.properties.other, 3);
});

test("other pages keep their query string", () => {
  const url = "https://a-ok.ai/products?filter=tees";
  const event = scrubPrivateUrls({ uuid: "2", event: "$pageview", properties: { $current_url: url } });
  assert.equal(event?.properties.$current_url, url);
  assert.equal(scrubPrivateUrls(null), null);
});
