// What the in-browser view_cart tool (app/components/WebMcpTools.tsx) answers an agent: no total for an empty
// cart, and checkout's own total for one with something in it. The page around the tool is a stand-in.
import { after, mock, test } from "node:test";
import assert from "node:assert/strict";

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module: (specifier: string, options: { namedExports?: Record<string, unknown>; defaultExport?: unknown }) => void;
}).module.bind(mock);

type Line = { id: string; title: string; price: number; quantity: number; handle: string; size?: string; color?: string };
let cart: Line[] = [];

mockModule("react", {
  namedExports: { useEffect: (effect: () => void) => effect(), useRef: <T>(current: T) => ({ current }) },
});
mockModule("next/navigation", { namedExports: { useRouter: () => ({}) } });
mockModule("@/app/components/PrintRequestButton", { namedExports: { getPrintRequests: null, setPrintRequest: null } });
mockModule("@/app/components/cart/CartProvider", {
  namedExports: {
    MAX_QUANTITY_PER_ITEM: 10,
    useCart: () => ({
      cart,
      subtotal: cart.reduce((sum, line) => sum + line.price * line.quantity, 0),
      setSaving: { cents: 0, items: 0 },
    }),
  },
});

type Tool = { name: string; execute: (input: object) => Promise<Record<string, unknown>> };
const page = globalThis as { document?: unknown };
const before = page.document;
after(() => {
  page.document = before;
});

/** Puts these lines in the cart, opens the page, and asks its view_cart tool. */
async function viewCart(lines: Line[]) {
  cart = lines;
  const tools: Tool[] = [];
  page.document = { modelContext: { registerTool: (tool: Tool) => tools.push(tool) } };
  const { default: WebMcpTools } = await import("@/app/components/WebMcpTools");
  WebMcpTools();
  await new Promise((resolve) => setImmediate(resolve)); // tools are registered a moment later
  const tool = tools.find(({ name }) => name === "view_cart");
  assert.ok(tool, "the page offers view_cart");
  return tool.execute({});
}

test("an empty cart gives no total, subtotal or shipping, and says it is empty", async () => {
  assert.deepEqual(await viewCart([]), {
    items: [],
    item_count: 0,
    note: "The cart is empty, so there is no total.",
  });
});

test("a cart with one tee still gives its total with shipping", async () => {
  const tee = { id: "tee:M:Black", title: "Tee", price: 30, quantity: 1, handle: "a-ok-sovereign-tee", size: "M", color: "Black" };
  const view = await viewCart([tee]);
  assert.equal(view.item_count, 1);
  assert.equal(view.subtotal, 30);
  assert.equal(view.shipping, 9.99);
  assert.equal(view.total, 39.99);
  assert.match(String(view.note), /^The total is what checkout charges/);
});
