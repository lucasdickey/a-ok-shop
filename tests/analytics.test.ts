import { test } from "node:test";
import assert from "node:assert/strict";
import { beforeSendToVercel, postHogConfig, scrubPrivateUrls } from "../app/lib/analytics";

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

test("an event's inner values are cleaned like its own", () => {
  const link = "https://a-ok.ai/newsletter/unsubscribe?t=SECRET-TOKEN";
  const original = {
    uuid: "3",
    event: "$exception",
    properties: { $exception_list: [{ type: "Error", stacktrace: { frames: [{ filename: link, lineno: 4 }] } }], $heatmap_data: { [link]: [{ x: 1 }] } },
  };
  const event = scrubPrivateUrls(original);
  assert.deepEqual(event?.properties, {
    $exception_list: [{ type: "Error", stacktrace: { frames: [{ filename: "https://a-ok.ai/newsletter/unsubscribe", lineno: 4 }] } }],
    $heatmap_data: { "https://a-ok.ai/newsletter/unsubscribe": [{ x: 1 }] },
  });
});

test("PostHog's recordings, support chat and console copy stay off, whatever the project switches on", () => {
  const config = postHogConfig("https://a-ok.ai/", "");
  assert.equal(config?.disable_session_recording, true);
  assert.equal(config?.disable_conversations, true);
  const keep = config?.logs?.beforeSend;
  assert.ok(typeof keep === "function");
  assert.equal(keep({ body: "a console line" }), null);
});

test("other pages keep their query string", () => {
  const url = "https://a-ok.ai/products?filter=tees";
  const event = scrubPrivateUrls({ uuid: "2", event: "$pageview", properties: { $current_url: url } });
  assert.equal(event?.properties.$current_url, url);
  assert.equal(scrubPrivateUrls(null), null);
});

test("Vercel's page-view count gets the unsubscribe page without its token", () => {
  for (const url of [
    "https://a-ok.ai/newsletter/unsubscribe?t=SECRET-TOKEN",
    "https://a-ok.ai/newsletter/unsubscribe?utm_source=email&t=SECRET-TOKEN#top",
    "https://a-ok.ai/newsletter/unsubscribe#t=SECRET-TOKEN",
  ]) {
    assert.deepEqual(beforeSendToVercel({ type: "pageview", url }), {
      type: "pageview",
      url: "https://a-ok.ai/newsletter/unsubscribe",
    });
  }
  assert.equal(beforeSendToVercel({ type: "pageview", url: "https://a-ok.ai/newsletter?t=SECRET-TOKEN" }).url, "https://a-ok.ai/newsletter");
});

test("Vercel's page-view count keeps other pages' query string", () => {
  const url = "https://a-ok.ai/products?filter=tees&src=x01";
  assert.equal(beforeSendToVercel({ type: "pageview", url }).url, url);
  assert.equal(beforeSendToVercel({ type: "pageview", url: "https://a-ok.ai/products?from=/newsletter/x" }).url, "https://a-ok.ai/products?from=/newsletter/x");
});
