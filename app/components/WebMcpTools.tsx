"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { MAX_QUANTITY_PER_ITEM, useCart, type CartItem } from "@/app/components/cart/CartProvider";
import { getPrintRequests, setPrintRequest } from "@/app/components/PrintRequestButton";
import { getAnalyticsId } from "@/app/lib/analytics";
import { cartOfferField } from "@/app/lib/cap-offer";
import { isDryRun } from "@/app/lib/checkout-labels";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, cartTotal, formatCents, toCents } from "@/app/lib/free-shipping";
import { SHIPPING_COUNTRIES, cartShipsNothing, isDownloadHandle, lineQuantityLimit } from "@/app/lib/shipping";
import { cartLineHandle } from "@/app/lib/monthly-deal";
import { chooseSize } from "@/app/lib/sizes";
import { getSourceTag } from "@/app/lib/source-tag";
import { cartShippingCountries, isUsOnly, usOnlyPlace, usOnlySizes } from "@/app/lib/us-only";
import { europeCountriesFor, europeNames, openEuropeCountries } from "@/app/lib/europe";

/*
 * WebMCP: the shop's own actions, offered as tools to AI agents running in the visitor's browser
 * (https://webmachinelearning.github.io/webmcp/). Browsers without WebMCP skip all of this.
 *
 * Tools act through the same code as the page: the cart is the site's cart, checkout goes through
 * the same route as the cart's button, and "Print this" uses the buttons' own store. Checkout is
 * marked consequential, and payment still happens on Stripe's page with the shopper.
 */

type StoreProduct = {
  handle: string;
  listed: boolean;
  title: string;
  url: string;
  category: string;
  price: number;
  currency: string;
  description: string;
  image: string | null;
  /** What the product page says under that picture when it's AI-made (app/lib/ai-photo.ts); null for any other. */
  imageNote: string | null;
  /** sizes: the ones sold in this color (a size can be off sale in one color only). */
  colors: Array<{ name: string; swatch: string | null; image: string | null; imageNote: string | null; sizes?: string[] }>;
  /** Sizes sold in any color. */
  sizes: string[];
  variants: Array<{ id: string; color?: string; size?: string; available: boolean }>;
};
type StoreMonkey = { id: string; title: string; slogan: string; joke: string; date: string; image: string; url: string };
// `products` are the fair-made ones search offers; `unlisted` are on sale but off the agents' lists (app/lib/fair-made.ts).
type Storefront = { products: StoreProduct[]; unlisted: StoreProduct[]; chaosMonkeys: StoreMonkey[] };

type ToolInput = Record<string, unknown>;
type Tool = {
  name: string;
  title: string;
  description: string;
  inputSchema: object;
  annotations?: { readOnlyHint?: boolean; consequentialHint?: boolean };
  execute: (input: ToolInput) => Promise<unknown>;
};
type ModelContext = {
  registerTool: (tool: Tool, options?: { signal?: AbortSignal }) => unknown;
  unregisterTool?: (name: string) => unknown;
};

let storefront: Promise<Storefront> | null = null;
function loadStorefront() {
  storefront ??= fetch("/api/storefront")
    .then((response) => {
      if (!response.ok) throw new Error("The catalog didn't load. Try again.");
      return response.json() as Promise<Storefront>;
    })
    .catch((error) => {
      storefront = null; // let the next call retry
      throw error;
    });
  return storefront;
}

const absolute = (path: string | null) => (path ? new URL(path, window.location.origin).toString() : null);
const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function summary(product: StoreProduct) {
  return {
    handle: product.handle,
    title: product.title,
    category: product.category,
    price: product.price,
    currency: product.currency,
    colors: product.colors.map((color) => color.name),
    sizes: product.sizes,
    url: absolute(product.url),
  };
}

/** The cart for an agent. `subtotal` is after sets (app/lib/sets.ts), as the drawer and checkout show it. */
function cartView({ cart, subtotal, setSaving }: Pick<ReturnType<typeof useCart>, "cart" | "subtotal" | "setSaving">) {
  const items = cart.map((item) => ({
    line_id: item.id,
    title: item.title,
    color: item.color ?? null,
    size: item.size ?? null,
    quantity: item.quantity,
    unit_price: item.price,
    line_total: Math.round(item.price * item.quantity * 100) / 100,
  }));
  // begin_checkout has no express, so the total is with standard shipping, as checkout charges it (app/lib/free-shipping.ts).
  // A cart of downloads alone pays none (app/lib/shipping.ts, cartShipsNothing).
  const totals = cartTotal(toCents(subtotal), cartShipsNothing(cart.map((item) => cartLineHandle(item))) ? 0 : undefined);
  // One US-only line keeps the whole order to US addresses, as the drawer says and checkout applies.
  const countries = cartShippingCountries(cart.map((item) => ({ handle: cartLineHandle(item), color: item.color, size: item.size })));
  const place = countries.includes("CA") ? "the US or Canada" : usOnlyPlace();
  const shippingNote = `The total is what checkout charges with standard shipping to ${place}: ${formatCents(FLAT_SHIPPING_CENTS)}, free on orders from ${formatCents(FREE_SHIPPING_THRESHOLD_CENTS)}. A promotion code, if the shopper has one, is entered on Stripe's page.`;
  return {
    items,
    item_count: cart.reduce((n, item) => n + item.quantity, 0),
    ...(setSaving.cents > 0 && { set_saving: setSaving.cents / 100 }),
    subtotal: totals.subtotalCents / 100,
    shipping: totals.shippingCents / 100,
    total: totals.totalCents / 100,
    currency: "USD",
    note:
      setSaving.cents > 0
        ? `${setSaving.items} items are priced as sets (two tees, or a tee and the cap): 10% off each, taken off the subtotal. ${shippingNote}`
        : shippingNote,
  };
}

const PAGES: Record<string, string> = {
  home: "/",
  shop: "/products",
  tees: "/products?category=t-shirts",
  hoodies: "/products?category=hoodies",
  "chaos-monkeys": "/chaos-monkeys",
  game: "/game",
};

export default function WebMcpTools() {
  const cartApi = useCart();
  const router = useRouter();
  // Tools are registered once; these refs give them the current cart and router.
  const live = useRef({ cartApi, router });
  live.current = { cartApi, router };
  // Set while begin_checkout is opening a checkout, so a repeated call doesn't open a second one.
  const checkoutStarting = useRef(false);

  useEffect(() => {
    const context: ModelContext | undefined =
      (document as unknown as { modelContext?: ModelContext }).modelContext ??
      (navigator as unknown as { modelContext?: ModelContext }).modelContext;
    if (!context?.registerTool) return;

    // European countries open for orders (app/lib/europe.ts); empty while every setting is off,
    // and then the tools read exactly as before.
    const europe = openEuropeCountries();

    const findProduct = async (handle: unknown) => {
      const { products, unlisted } = await loadStorefront();
      const key = String(handle ?? "");
      // A product off the agents' lists is still on sale: it answers to its exact handle, never to search or a title.
      return (
        products.find((p) => p.handle === key) ??
        products.find((p) => sameText(p.title, key)) ??
        unlisted.find((p) => p.handle === key) ??
        null
      );
    };

    const tools: Tool[] = [
      {
        name: "search_products",
        title: "Search the shop",
        description:
          "Search A-OK's tees and hoodies. Matches words in the name, description, category or colors. Leave query empty to list everything. Returns handles to use with get_product and add_to_cart.",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "Words to look for, e.g. 'hallucination' or 'navy'." },
            category: { type: "string", enum: ["all", "tees", "hoodies", "hats"], description: "Limit to one category." },
            limit: { type: "integer", minimum: 1, maximum: 50, description: "Most results to return (default 10)." },
          },
        },
        annotations: { readOnlyHint: true },
        execute: async ({ query, category, limit } = {}) => {
          const { products } = await loadStorefront();
          const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
          const wanted = { tees: "Tees", hoodies: "Hoodies", hats: "Hats" }[String(category ?? "all")];
          const matches = products.filter((p) => {
            if (wanted && p.category !== wanted) return false;
            const text = [p.title, p.description, p.category, ...p.colors.map((c) => c.name)].join(" ").toLowerCase();
            return words.every((word) => text.includes(word));
          });
          const max = Math.min(50, Math.max(1, Number(limit) || 10));
          return { total: matches.length, results: matches.slice(0, max).map(summary) };
        },
      },
      {
        name: "get_product",
        title: "Product details",
        description:
          "Full details for one product: description, price, the colors and sizes it's sold in, and a photo for each color, with a photo_note to pass on when the photo is AI-made. Each color lists its own sizes: pick a size from the chosen color's list. Each color also lists the countries it ships to, and in us_only_sizes any sizes that ship to the US but not Canada.",
        inputSchema: {
          type: "object",
          properties: { handle: { type: "string", description: "The product's handle from search_products." } },
          required: ["handle"],
        },
        annotations: { readOnlyHint: true },
        execute: async ({ handle }) => {
          const product = await findProduct(handle);
          if (!product) return { error: `No product with handle "${String(handle)}". Use search_products to find one.` };
          return {
            ...summary(product),
            description: product.description,
            colors: product.colors.map((c) => ({
              name: c.name,
              swatch: c.swatch,
              photo: absolute(c.image),
              photo_note: c.imageNote,
              sizes: c.sizes ?? product.sizes,
              // Some colors can't reach Canada within two weeks, so they ship to the US only. Open
              // European countries (app/lib/europe.ts) follow for the colors that may go there.
              ships_to: [
                ...(isUsOnly(product.handle, c.name) ? ["US"] : SHIPPING_COUNTRIES),
                ...europeCountriesFor(product.handle, c.name),
              ],
              // Sizes of this color that don't reach Canada in time, though its other sizes do (XS).
              us_only_sizes: usOnlySizes(product.handle, c.name, c.sizes ?? product.sizes),
            })),
            photo: absolute(product.image),
            photo_note: product.imageNote,
            printed_on_demand: product.sizes.length > 0,
            ...(!product.listed && {
              in_search: false,
              note: isDownloadHandle(product.handle)
                ? "A download: nothing is printed or shipped, so one copy is all a shopper needs. It isn't in search or the shop's agent feeds because it is sold through this website's own cart only, not through ChatGPT or an agent payment. You can add it to the cart here for the shopper to pay for; the download link is on the page right after they pay. Sold to buyers in the US and Canada."
                : "Not in search or the shop's agent feeds: we list only products whose garment maker we can show is on an independent labour group's list, and we can't show that for this one yet. It is still on sale.",
            }),
          };
        },
      },
      {
        name: "add_to_cart",
        title: "Add to cart",
        description:
          "Add a product to the shopper's cart in a chosen color and size. Color and size must be ones the product is sold in (see get_product: each color lists its own sizes); for tees and hoodies a size is required, so ask the shopper rather than guessing.",
        inputSchema: {
          type: "object",
          properties: {
            handle: { type: "string", description: "The product's handle." },
            color: { type: "string", description: "One of the product's colors. Optional when it has only one." },
            size: { type: "string", description: "For tees and hoodies: one of the sizes get_product lists for the chosen color (XS–2XL, but some start at S)." },
            quantity: { type: "integer", minimum: 1, maximum: MAX_QUANTITY_PER_ITEM, description: "How many (default 1)." },
          },
          required: ["handle"],
        },
        execute: async ({ handle, color, size, quantity }) => {
          const product = await findProduct(handle);
          if (!product) return { error: `No product with handle "${String(handle)}". Use search_products to find one.` };

          const colorNames = product.colors.map((c) => c.name);
          let chosenColor: string | undefined;
          if (colorNames.length > 0) {
            chosenColor = color ? colorNames.find((c) => sameText(c, String(color))) : colorNames.length === 1 ? colorNames[0] : undefined;
            if (!chosenColor) return { error: color ? `"${String(color)}" isn't sold for this product.` : "Choose a color.", colors: colorNames };
          }

          let chosenSize: string | undefined;
          if (product.sizes.length > 0) {
            // Only the sizes sold in this color, as on the product page and at checkout (White XS
            // can be off sale while other colors keep it).
            const inColor = product.colors.find((c) => c.name === chosenColor)?.sizes ?? product.sizes;
            const picked = chooseSize(size, product.sizes, inColor, chosenColor);
            if ("error" in picked) return picked;
            chosenSize = picked.size;
          }

          const count = quantity === undefined ? 1 : Number(quantity);
          const limit = lineQuantityLimit(product.handle, MAX_QUANTITY_PER_ITEM);
          if (!Number.isInteger(count) || count < 1 || count > limit) {
            return { error: limit === 1 ? "This is a download: the cart holds one copy." : `Quantity must be a whole number from 1 to ${limit}.` };
          }

          // Same variant choice as the product page: match the color, prefer the chosen size.
          const forColor = product.variants.filter((v) => v.available && (!chosenColor || v.color === chosenColor));
          const variant = forColor.find((v) => v.size === chosenSize) ?? forColor[0];
          if (!variant) return { error: "That combination isn't available right now." };

          const item: CartItem = {
            id: [variant.id, chosenSize, chosenColor].filter(Boolean).join(":"),
            title: product.title + (chosenSize ? ` - ${chosenSize}` : "") + (chosenColor ? ` - ${chosenColor}` : ""),
            price: product.price,
            quantity: count,
            image: product.colors.find((c) => c.name === chosenColor)?.image ?? product.image ?? "/product-placeholder.jpg",
            variantId: variant.id,
            handle: product.handle,
            size: chosenSize,
            color: chosenColor,
          };
          live.current.cartApi.addToCart(item);
          const inCart = live.current.cartApi.cart.find((line) => line.id === item.id)?.quantity ?? 0;
          return {
            added: { title: product.title, color: chosenColor ?? null, size: chosenSize ?? null, quantity: count },
            line_id: item.id,
            quantity_in_cart: Math.min(limit, inCart + count),
          };
        },
      },
      {
        name: "view_cart",
        title: "View cart",
        description: "What's in the shopper's cart: each line with its line_id, color, size, quantity and price, plus the subtotal, shipping and total.",
        inputSchema: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: async () => cartView(live.current.cartApi),
      },
      {
        name: "update_cart_item",
        title: "Change cart quantity",
        description: "Change the quantity of one cart line (use its line_id from view_cart). Quantity 0 removes it.",
        inputSchema: {
          type: "object",
          properties: {
            line_id: { type: "string", description: "The line_id from view_cart." },
            quantity: { type: "integer", minimum: 0, maximum: MAX_QUANTITY_PER_ITEM },
          },
          required: ["line_id", "quantity"],
        },
        execute: async ({ line_id, quantity }) => {
          const { cart, updateQuantity, removeFromCart } = live.current.cartApi;
          const line = cart.find((item) => item.id === line_id);
          if (!line) return { error: "No cart line with that line_id. Use view_cart to see the lines." };
          const count = Number(quantity);
          const limit = lineQuantityLimit(cartLineHandle(line), MAX_QUANTITY_PER_ITEM);
          if (!Number.isInteger(count) || count < 0 || count > limit) {
            return { error: limit === 1 ? "This is a download: the cart holds one copy (0 removes it)." : `Quantity must be a whole number from 0 to ${limit}.` };
          }
          if (count === 0) removeFromCart(line.id);
          else updateQuantity(line.id, count);
          return { line_id: line.id, quantity: count, removed: count === 0 };
        },
      },
      {
        name: "begin_checkout",
        title: "Go to checkout",
        description:
          (europe.length === 0
            ? "Take the shopper to secure checkout (Stripe) for everything in the cart. The shopper enters shipping and payment there themselves; nothing is charged by this tool. Confirm the cart with the shopper first. We ship to the US and Canada only. Testing your agent? Pass dry_run: true to get the price, shipping and countries we ship to without opening a checkout."
            : `Take the shopper to secure checkout (Stripe) for everything in the cart. The shopper enters shipping and payment there themselves; nothing is charged by this tool. Confirm the cart with the shopper first. We ship to the US and Canada, and most tees and hoodies to ${europeNames(europe)}: for an address there, pass ship_to with its country code (${europe.join(", ")}). Testing your agent? Pass dry_run: true to get the price, shipping and countries we ship to without opening a checkout.`) +
          " Before it opens checkout, the shop checks the country the order goes to: pass delivery_country (ask the shopper if unsure), or the shopper's own country, from their connection, is used. For a country we don't ship to it opens nothing and says so. Once open, it returns the total with shipping and what the shopper must do next: tell them.",
        inputSchema: {
          type: "object",
          properties: {
            dry_run: {
              type: "boolean",
              description: "Return what checkout would charge, without opening a checkout or leaving the page. Use it for tests.",
            },
            delivery_country: {
              type: "string",
              description: "Two-letter code of the country the order ships to, e.g. US or CA. Leave out to use the shopper's own country.",
            },
            ...(europe.length > 0 && {
              ship_to: {
                type: "string",
                enum: ["US", "CA", ...europe],
                description: "Where the order goes. Leave out, or US or CA, for the US and Canada. A European code opens a checkout for that country alone, at its own shipping.",
              },
            }),
          },
        },
        annotations: { consequentialHint: true },
        execute: async ({ dry_run, ship_to, delivery_country } = {}) => {
          const { cart, subtotal, closeCart, noteCheckout, takeLinesNow } = live.current.cartApi;
          if (cart.length === 0) return { error: "The cart is empty." };
          // Read the flag as the server does, so "true" never opens a real checkout.
          const dryRun = isDryRun(dry_run);
          if (!dryRun && checkoutStarting.current) return { error: "Checkout is already opening." };
          if (!dryRun) checkoutStarting.current = true;
          let opening = false;
          try {
            const response = await fetch("/api/catalog/checkout", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                items: cart,
                subtotal,
                channel: "agent_browser",
                analytics_id: getAnalyticsId(),
                source_tag: getSourceTag(),
                // Tagged only if the cart really holds the cap (app/lib/cap-offer.ts).
                cart_offer: cartOfferField(cart),
                dry_run: dryRun,
                ...(europe.length > 0 && typeof ship_to === "string" ? { ship_to } : {}),
                // The server opens the agent's checkout only for a country this cart ships to (app/lib/agent-checkout.ts).
                ...(typeof delivery_country === "string" ? { delivery_country } : {}),
              }),
            });
            const data = (await response.json().catch(() => ({}))) as { url?: string; error?: unknown; ships_to?: unknown; lines?: unknown };
            if (!response.ok) {
              // A price changed while this page was open: view_cart gives today's from here on.
              if (Array.isArray(data.lines)) takeLinesNow(cart, data.lines);
              return {
                error: typeof data.error === "string" ? data.error : "Checkout couldn't start. Try again.",
                ...(Array.isArray(data.ships_to) && { ships_to: data.ships_to }),
              };
            }
            if (dryRun) return data;
            if (!data.url) return { error: "Checkout couldn't start. Try again." };
            noteCheckout(data.url, cart);
            closeCart();
            opening = true;
            const { url, reused: _reused, ...order } = data as { url: string; reused?: unknown } & Record<string, unknown>;
            // Leave a moment for this result to reach the agent before the page changes.
            window.setTimeout(() => window.location.assign(url), 400);
            // order: the total with shipping, where it ships, when the link expires, and the shopper's next step.
            return { status: "Opening secure checkout. The shopper completes shipping and payment there.", checkout_url: url, ...order };
          } finally {
            // Free the guard at once if checkout didn't start; otherwise keep it up while the
            // page moves to Stripe, and free it later in case the move is blocked.
            if (!dryRun && !opening) checkoutStarting.current = false;
            if (opening) window.setTimeout(() => (checkoutStarting.current = false), 10000);
          }
        },
      },
      {
        name: "list_chaos_monkeys",
        title: "Chaos Monkeys",
        description:
          "The latest Chaos Monkeys: new ape artworks that customers can ask us to print on a tee. Shows request counts once a monkey has 5 or more, and whether this shopper already asked.",
        inputSchema: {
          type: "object",
          properties: { limit: { type: "integer", minimum: 1, maximum: 50, description: "How many, newest first (default 6)." } },
        },
        annotations: { readOnlyHint: true },
        execute: async ({ limit } = {}) => {
          const [{ chaosMonkeys }, requests] = await Promise.all([loadStorefront(), getPrintRequests()]);
          const max = Math.min(50, Math.max(1, Number(limit) || 6));
          return {
            print_requests_open: requests.available,
            monkeys: chaosMonkeys.slice(0, max).map((monkey) => ({
              ...monkey,
              image: absolute(monkey.image),
              url: absolute(monkey.url),
              print_requests: requests.counts[monkey.id] ?? null,
              requested_by_shopper: requests.mine.includes(monkey.id),
            })),
          };
        },
      },
      {
        name: "request_print",
        title: "Ask to print a Chaos Monkey",
        description:
          "Ask A-OK to print a Chaos Monkey on a tee, on the shopper's behalf, or take that request back. One request per shopper per monkey.",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string", description: "The monkey's id from list_chaos_monkeys, e.g. '0005'." },
            want: { type: "boolean", description: "true to ask (default), false to take the request back." },
          },
          required: ["id"],
        },
        execute: async ({ id, want }) => {
          const { chaosMonkeys } = await loadStorefront();
          const monkey = chaosMonkeys.find((m) => m.id === String(id));
          if (!monkey) return { error: `No Chaos Monkey "${String(id)}". Use list_chaos_monkeys.` };
          const result = await setPrintRequest(monkey.id, want !== false);
          if (!result.ok) return { error: result.error };
          return { id: monkey.id, title: monkey.title, requested: result.wanted, print_requests: result.count };
        },
      },
      {
        name: "open_page",
        title: "Open a page",
        description: "Show the shopper a page of the shop: the home page, the shop, tees, hoodies, Chaos Monkeys, the game, a product (with handle), or the cart.",
        inputSchema: {
          type: "object",
          properties: {
            page: { type: "string", enum: [...Object.keys(PAGES), "product", "cart"] },
            handle: { type: "string", description: "The product's handle, when page is 'product'." },
          },
          required: ["page"],
        },
        execute: async ({ page, handle }) => {
          if (page === "cart") {
            live.current.cartApi.openCart();
            return { opened: "cart" };
          }
          let path = PAGES[String(page)];
          if (page === "product") {
            const product = await findProduct(handle);
            if (!product) return { error: "Give the handle of a product from search_products." };
            path = product.url;
          }
          if (!path) return { error: "Unknown page." };
          live.current.router.push(path);
          return { opened: absolute(path) };
        },
      },
    ];

    const controller = new AbortController();
    for (const tool of tools) {
      // registerTool returns a promise in the current spec; older builds returned nothing.
      Promise.resolve()
        .then(() => context.registerTool(tool, { signal: controller.signal }))
        .catch((error) => console.warn(`WebMCP: couldn't register ${tool.name}`, error));
    }
    return () => {
      controller.abort();
      // Builds without the signal option unregister by name.
      for (const tool of tools) {
        try {
          context.unregisterTool?.(tool.name);
        } catch {
          // already gone
        }
      }
    };
  }, []);

  return null;
}
