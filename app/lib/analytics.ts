import type { CaptureResult, PostHog } from 'posthog-js';

import type { GoesWithReasonKind } from './goes-with-card';
import type { BeforeSendEvent } from '@vercel/analytics/next';
import { hideOrderRefs } from './gift-card-link';

// Store events sent to PostHog. Page views and clicks are captured automatically.
type AnalyticsEvents = {
  product_added_to_cart: { product_id: string; variant_id: string; title: string; price: number; quantity: number; size?: string; color?: string };
  checkout_started: { item_count: number; subtotal: number; flow: 'catalog' | 'monthly_deals' };
  checkout_failed: { reason: string; flow: 'catalog' | 'monthly_deals' };
  // A "goes with" pick was opened (product page) or added (cart). `from` is the product page's handle, or the
  // cart's product handles joined with commas. Added items also send product_added_to_cart as usual.
  goes_with_pick: {
    placement: 'product_page' | 'cart';
    action: 'opened' | 'added';
    from: string;
    pick: string;
    reason: GoesWithReasonKind;
    position: number;
  };
  // The cart's free-shipping note (components/cart/FreeShippingNote.tsx). Amounts in dollars.
  free_shipping_nudge_shown: { subtotal: number; remaining: number };
  free_shipping_reached: { subtotal: number };
  game_won: { tokens_collected: number };
  discount_code_issued: Record<string, never>;
  discount_code_failed: { reason: string };
  print_request_changed: { monkey_id: string; wanted: boolean };
};

/**
 * A copy of `value` with every Stripe order reference in its text, object keys included, replaced
 * by "[order]". The gift card (/gift/<reference>) and the thank-you pages (?session_id=<reference>)
 * carry the order's reference in their address, and the card opens for anyone holding it, so it
 * must not reach the analytics project, which is shared with other sites. PostHog puts the address
 * in many places (the page and its referrer, the first page a visitor saw, a clicked link's target,
 * heatmap data keyed by address), so every string is cleaned rather than a list of known fields.
 */
export function scrubOrderRefs<T>(value: T): T {
  if (typeof value === 'string') return hideOrderRefs(value) as T;
  if (Array.isArray(value)) return value.map((item) => scrubOrderRefs(item)) as T;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const clean: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) clean[hideOrderRefs(key)] = scrubOrderRefs(item);
    return clean as T;
  }
  return value;
}

/** PostHog's last step before an event leaves the browser: the event, with no order reference in it. */
export function beforeSendToPostHog(event: CaptureResult | null): CaptureResult | null {
  if (!event) return event;
  return {
    ...event,
    properties: scrubOrderRefs(event.properties),
    ...(event.$set ? { $set: scrubOrderRefs(event.$set) } : {}),
    ...(event.$set_once ? { $set_once: scrubOrderRefs(event.$set_once) } : {}),
  };
}

/** The same for Vercel's page-view count (app/components/analytics/VercelAnalytics.tsx). */
export function beforeSendToVercel(event: BeforeSendEvent): BeforeSendEvent {
  return { ...event, url: hideOrderRefs(event.url) };
}

let client: PostHog | null = null;
let starting: Promise<void> | null = null;

// Loads posthog-js only when a key is configured, so visitors don't download it otherwise.
export function initAnalytics(key: string) {
  starting ??= import('posthog-js').then(({ default: posthog }) => {
    posthog.init(key, {
      // Sent through our own domain (see the /ingest rewrite in next.config.js) so ad blockers don't drop it.
      api_host: '/ingest',
      ui_host: 'https://us.posthog.com',
      // Includes page views on client-side navigation.
      defaults: '2026-08-30',
      autocapture: true,
      // The launch posts' short tag (?src=x01, app/lib/source-tag.ts), read like a utm_ tag. It is already in the page address PostHog gets.
      custom_campaign_params: ['src'],
      // The PostHog project is shared with other sites; never record sessions here even if replay is
      // switched on there, since the game's win screen shows a live discount code.
      disable_session_recording: true,
      // No order reference leaves the browser (see scrubOrderRefs above).
      before_send: beforeSendToPostHog,
    });
    client = posthog;
  });
  return starting;
}

// Events fired before PostHog has loaded, or without a key, are dropped.
export function track<E extends keyof AnalyticsEvents>(event: E, properties: AnalyticsEvents[E]) {
  client?.capture(event, properties);
}

/** The analytics visitor id, sent with checkout so Stripe's records can be matched to visits. Null before PostHog loads. */
export function getAnalyticsId(): string | null {
  return client?.get_distinct_id() ?? null;
}
