import type { CaptureResult, PostHog, PostHogConfig } from 'posthog-js';

import type { GoesWithReasonKind } from './goes-with-card';
import type { SiteSignupSource } from './newsletter';
import type { BeforeSendEvent } from '@vercel/analytics/next';
import { hasOrderRef, hideOrderRefs } from './gift-card-link';

// Store events sent to PostHog. Page views and clicks are captured automatically.
type AnalyticsEvents = {
  product_added_to_cart: { product_id: string; variant_id: string; title: string; price: number; quantity: number; size?: string; color?: string };
  checkout_started: { item_count: number; subtotal: number; flow: 'catalog' | 'monthly_deals' };
  checkout_failed: { reason: string; flow: 'catalog' | 'monthly_deals' };
  // A "goes with" pick was opened (product page, thank-you page) or added (cart). `from` is the product page's
  // handle, or the cart's product handles joined with commas; the thank-you page leaves it out, so the event
  // says nothing about the order. Added items also send product_added_to_cart as usual.
  goes_with_pick: {
    placement: 'product_page' | 'cart' | 'thank_you';
    action: 'opened' | 'added';
    from?: string;
    pick: string;
    reason: GoesWithReasonKind;
    position: number;
  };
  // The cart's free-shipping note (components/cart/FreeShippingNote.tsx). Amounts in dollars.
  free_shipping_nudge_shown: { subtotal: number; remaining: number };
  free_shipping_reached: { subtotal: number };
  // The cart's cap offer (components/cart/CapOffer.tsx): shown once per open drawer and subtotal, and taken.
  cap_offer_shown: { subtotal: number };
  cap_offer_added: { subtotal: number; color: string };
  // The cart's free-shipping pick (components/cart/FreeShippingPick.tsx): shown once per open drawer and pick, and
  // taken. `pick` is the product's handle; `closes` whether it takes the cart to free shipping.
  free_shipping_pick_shown: { subtotal: number; pick: string; closes: boolean };
  free_shipping_pick_added: { subtotal: number; pick: string; closes: boolean; size?: string; color?: string };
  // A shopper opened "What the card shows" under the Christmas line (components/ChristmasOrderBy.tsx), once per page.
  christmas_gift_card_opened: { placement: 'product_page' | 'cart' | 'gift_guide' | 'agents_page' | 'team_orders' | 'llm_shirts' | 'agent_shirts' | 'data_scientists' | 'machine_learning_shirts' | 'ai_researcher_shirts' | 'software_engineer_shirts' };
  // The gift guide (/gift-guide) was opened. Sent once PostHog has started, so a first visit counts too.
  gift_guide_viewed: Record<string, never>;
  // The "Send your agent" page (/agents) was opened, and its prompt copied, by the button or the keyboard.
  agents_page_viewed: Record<string, never>;
  agents_prompt_copied: { method: 'button' | 'keys' };
  // The team orders page (/team-orders) was opened.
  team_orders_viewed: Record<string, never>;
  // The LLM shirts page (/llm-shirts) was opened.
  llm_shirts_viewed: Record<string, never>;
  // The AI agent shirts page (/ai-agent-shirts) was opened.
  agent_shirts_viewed: Record<string, never>;
  // The gifts for data scientists page (/gifts-for-data-scientists) was opened.
  data_scientists_viewed: Record<string, never>;
  // The machine learning, AI researcher and software engineer shirts pages (app/lib/topic-pages.ts) were opened.
  machine_learning_shirts_viewed: Record<string, never>;
  ai_researcher_shirts_viewed: Record<string, never>;
  software_engineer_shirts_viewed: Record<string, never>;
  // The press page (/press) was opened.
  press_viewed: Record<string, never>;
  // The free wallpapers page (/wallpapers) was opened, and a wallpaper opened from it: `design` is its id in
  // app/lib/wallpapers.ts.
  wallpapers_viewed: Record<string, never>;
  wallpaper_downloaded: { design: string; size: 'phone' | 'desktop' };
  game_won: { tokens_collected: number };
  discount_code_issued: Record<string, never>;
  discount_code_failed: { reason: string };
  print_request_changed: { monkey_id: string; wanted: boolean };
  // Mailing list. The email address itself is never sent to PostHog.
  newsletter_signed_up: { source: SiteSignupSource };
  newsletter_signup_failed: { source: SiteSignupSource; reason: string };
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
  return cleanTexts(value, hideOrderRefs);
}

/** A copy of `value` with `clean` applied to every string in it, object keys included. */
function cleanTexts<T>(value: T, clean: (text: string) => string): T {
  if (typeof value === 'string') return clean(value) as T;
  if (Array.isArray(value)) return value.map((item) => cleanTexts(item, clean)) as T;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const copy: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) copy[clean(key)] = cleanTexts(item, clean);
    return copy as T;
  }
  return value;
}

function cleanEvent(event: CaptureResult | null, clean: (text: string) => string): CaptureResult | null {
  if (!event) return event;
  return {
    ...event,
    properties: cleanTexts(event.properties, clean),
    ...(event.$set ? { $set: cleanTexts(event.$set, clean) } : {}),
    ...(event.$set_once ? { $set_once: cleanTexts(event.$set_once, clean) } : {}),
  };
}

/** PostHog's last step before an event leaves the browser: the event, with no order reference in it. */
export function beforeSendToPostHog(event: CaptureResult | null): CaptureResult | null {
  return cleanEvent(event, hideOrderRefs);
}

/**
 * The same for Vercel's page-view count (app/components/analytics/VercelAnalytics.tsx). A mailing-list page
 * (isListPage below) is counted by its path alone, so the unsubscribe link's private token (?t=) never
 * reaches Vercel.
 */
export function beforeSendToVercel(event: BeforeSendEvent): BeforeSendEvent {
  const [path] = event.url.split(/[?#]/);
  return { ...event, url: hideOrderRefs(isListPage(path) ? path : event.url) };
}

/*
 * The first page PostHog starts on in a browser is kept, with its referrer, as the visitor's first-visit
 * record: in PostHog's cookie, and in the feature-flag request (/ingest/flags/), which doesn't pass
 * through before_send. So an order reference must be out of that record before PostHog starts. That
 * happens on a thank-you page that is the browser's first visit, the usual case for a buyer paying for
 * an order an AI agent started. PostHog's own masking replaces the value of the query parameters named
 * below with "<masked>" in that record and in every event's address; any other place in the address
 * (a gift card's path, the hash) or a referrer holding one, and PostHog waits for a page without one.
 * The same goes for the mailing list's unsubscribe link (/newsletter/unsubscribe?t=<token>), often a
 * browser's first visit since it is opened from an email: its token would take the reader off the list.
 */

/**
 * Masked always: the thank-you pages' `?session_id=` (app/checkout/success, app/monthly-deals/success),
 * and the mailing list's unsubscribe link's `?t=` (/newsletter/unsubscribe), a private token that takes
 * the address off the list. No other page uses `t`.
 */
const ORDER_REF_PARAMS = ['session_id', 't'];

/**
 * Click ids PostHog's own list leaves out, masked like gclid: Google's free-listing mark `srsltid`
 * (app/lib/source-tag.ts keeps only that the visit came from Google, as `google-free`).
 */
const CLICK_ID_PARAMS = ['srsltid'];

/** The mailing list's pages: their address may hold a subscriber's private token, so PostHog keeps none of their query. */
const isListPage = (path: string) => /\/newsletter(\/|$)/i.test(path);

/** Decoded text, or the text as it was if it isn't valid percent-encoding. */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function holdsOrderRef(text: string): boolean {
  return hasOrderRef(text) || hasOrderRef(decoded(text));
}

/**
 * The address's query parameters for PostHog to mask: `session_id`, and any other whose value holds an
 * order reference (an agent may send the buyer back to its own choice of address). Names are taken as
 * written in the address, split the way PostHog splits them, so they match the names it compares.
 */
export function orderRefParams(href: string): string[] {
  const [path, query = ''] = href.split('#')[0].split('?');
  const names = new Set(ORDER_REF_PARAMS);
  for (const part of query.split('&')) {
    const [name, ...value] = part.split('=');
    // On a mailing-list page, every named parameter.
    if (value.length && (isListPage(path) || holdsOrderRef(value.join('=')))) names.add(name);
  }
  return Array.from(names);
}

/** A mailing-list page's address with something past its path that PostHog can't mask. */
function listPageLeftovers(href: string, maskedParams: string[]): boolean {
  const [beforeHash, ...hash] = href.split('#');
  const [path, ...query] = beforeHash.split('?');
  if (!isListPage(path)) return false;
  if (hash.length || query.length > 1) return true;
  const parts = (query[0] ?? '').split('&').filter(Boolean);
  return parts.some((part) => !part.includes('=') || !maskedParams.includes(part.split('=')[0]));
}

/**
 * A referrer that is one of this site's mailing-list pages with anything past its path (PostHog never
 * masks the referrer). Another site's page is never ours, whatever its path, so a visit from it counts.
 */
function listPageReferrer(referrer: string, href: string): boolean {
  if (!referrer.startsWith(new URL(href).origin + '/')) return false;
  const [path, ...rest] = referrer.split(/[?#]/);
  return isListPage(path) && rest.join('').length > 0;
}

/**
 * True when nothing in the address, once those parameters are masked, or in the referrer, is an order
 * reference or a mailing-list page's token.
 */
export function safeFirstPage(href: string, referrer: string, maskedParams: string[]): boolean {
  const [beforeHash, ...hash] = href.split('#');
  const [path, ...query] = beforeHash.split('?');
  const kept = query
    .join('?')
    .split('&')
    .map((part) => {
      const name = part.split('=')[0];
      return part.includes('=') && maskedParams.includes(name) ? name : part;
    });
  return (
    !holdsOrderRef([path, ...kept, ...hash].join(' ')) &&
    !holdsOrderRef(referrer) &&
    !listPageLeftovers(href, maskedParams) &&
    !listPageReferrer(referrer, href)
  );
}

/**
 * PostHog's settings for a page at `href`, reached from `referrer`; null when PostHog must not start on
 * it (see above). Read again right before PostHog starts, since it reads the page's address then.
 */
export function postHogConfig(href: string, referrer: string): Partial<PostHogConfig> | null {
  const maskedParams = orderRefParams(href);
  if (!safeFirstPage(href, referrer, maskedParams)) return null;
  return {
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
    // Nor PostHog's support chat or its copy of the browser's console: the shop uses neither, and like
    // recordings they can be switched on in the project for its other sites.
    disable_conversations: true,
    logs: { beforeSend: () => null },
    // Order references and the unsubscribe token are masked in the first-visit record (see above). This also masks ad click ids
    // (gclid, fbclid, twclid, rdt_cid and the like, and Google's srsltid) to "<masked>"; utm_ and src tags are kept.
    mask_personal_data_properties: true,
    custom_personal_data_properties: [...maskedParams, ...CLICK_ID_PARAMS],
    // No mailing-list token (scrubPrivateUrls below) and no order reference (see scrubOrderRefs above) leaves the browser in an event.
    before_send: [scrubPrivateUrls, beforeSendToPostHog],
    // Runs once PostHog has read what it saved on an earlier visit, before its first request.
    loaded: keepSavedPagesClean,
  };
}

/** Where PostHog keeps the page a visitor first came to, and the page their present session began on. */
const SAVED_PAGES = ['$initial_person_info', '$client_session_props'];

type SavedPagesClient = Pick<PostHog, 'get_property' | 'register' | 'persistence'>;

/**
 * Gives the pages PostHog has saved the same cleaning as every event (scrubOrderRefs above). The visitor's
 * id and the rest of what PostHog saved stay, so they still count as the same visitor.
 */
export function cleanSavedPages(posthog: SavedPagesClient) {
  const cleaned: Record<string, unknown> = {};
  for (const name of SAVED_PAGES) {
    const saved: unknown = posthog.get_property(name);
    if (saved && hasOrderRef(JSON.stringify(saved))) cleaned[name] = scrubOrderRefs(saved);
  }
  if (Object.keys(cleaned).length === 0) return;
  posthog.register(cleaned);
  // PostHog saves a moment later by itself; its first request goes out sooner.
  posthog.persistence?.flush();
}

/** Cleans them as PostHog starts, and again each time it begins a new session, when it saves a page anew. */
function keepSavedPagesClean(posthog: SavedPagesClient & Pick<PostHog, 'onSessionId'>) {
  cleanSavedPages(posthog);
  posthog.onSessionId(() => cleanSavedPages(posthog));
}

let client: PostHog | null = null;
let starting: Promise<void> | null = null;

// Loads posthog-js only when a key is configured, so visitors don't download it otherwise. On a page
// PostHog must not start on, it does nothing; the next page the visitor opens tries again.
export function initAnalytics(key: string) {
  if (starting) return starting;
  if (!postHogConfig(window.location.href, document.referrer)) return Promise.resolve();
  starting = import('posthog-js').then(({ default: posthog }) => {
    // The visitor may have moved on while posthog-js loaded, and PostHog reads the address now.
    const config = postHogConfig(window.location.href, document.referrer);
    if (!config) {
      starting = null;
      return;
    }
    posthog.init(key, config);
    client = posthog;
  });
  return starting;
}

// Pages whose address carries a private token (a mailing-list unsubscribe link). PostHog
// gets the page but never its query string, wherever an address is recorded.
const PRIVATE_PATHS = ['/newsletter/'];
const stripQuery = (text: string) =>
  PRIVATE_PATHS.some((path) => text.includes(path)) ? text.split(/[?#]/)[0] : text;

export function scrubPrivateUrls(event: CaptureResult | null): CaptureResult | null {
  return cleanEvent(event, stripQuery);
}

// Events fired before PostHog has loaded, or without a key, are dropped.
export function track<E extends keyof AnalyticsEvents>(event: E, properties: AnalyticsEvents[E]) {
  client?.capture(event, properties);
}

/**
 * Like track, but for an event sent as a page opens: waits for PostHog to start (it is loading on a
 * visitor's first page). Dropped without a key, or on a page PostHog doesn't start on.
 */
export function trackOnceStarted<E extends keyof AnalyticsEvents>(event: E, properties: AnalyticsEvents[E]): Promise<void> {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key) return Promise.resolve();
  return initAnalytics(key).then(() => track(event, properties));
}

/** The analytics visitor id, sent with checkout so Stripe's records can be matched to visits. Null before PostHog loads. */
export function getAnalyticsId(): string | null {
  return client?.get_distinct_id() ?? null;
}
