import { before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";
import { lineInputs } from "@/app/lib/cart-line";
import { getAllProducts } from "@/app/lib/catalog";
import { isPrintCloseUp, productPagePhotoOrder } from "@/app/lib/product-photo";

/*
 * A close-up of the print belongs to the colour it was drawn on. Pressing one used to choose that colour, so a shopper
 * with Black, size M, who only looked at the print had Red, size M, ready for the cart, and nothing can be exchanged.
 * These tests press the product page's own buttons: the page's file is compiled here and run with stand-ins for
 * React's state and for the components around it.
 */

const PAGE = "app/products/[handle]/ProductPageClient.tsx";
const products = getAllProducts();

type Props = Record<string, any>;
type Element = { type: unknown; props: Props };
type Component = (props: Props) => unknown;

let hooks: { values: unknown[]; next: number };
const react = {
  useState(first: unknown) {
    const { values } = hooks;
    const at = hooks.next++;
    if (!(at in values)) values[at] = typeof first === "function" ? first() : first;
    return [values[at], (value: unknown) => void (values[at] = value)];
  },
  useRef: (current: unknown) => ({ current }),
  useMemo: (make: () => unknown) => make(),
  useEffect: () => {},
};

/** The page's file as a module: its own components and the shop's libraries are real, other components their names. */
async function loadPage(): Promise<Record<string, Component>> {
  const { outputText } = ts.transpileModule(readFileSync(PAGE, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const modules: Record<string, unknown> = { react, "react/jsx-runtime": jsxRuntime };
  for (const [, name] of Array.from(outputText.matchAll(/require\("([^"]+)"\)/g))) {
    modules[name] ??= name.startsWith("@/app/lib/")
      ? await import(name)
      : { __esModule: true, default: name.split("/").pop(), CanadaSizesNote: "CanadaSizesNote" };
  }
  // Bringing a pick back after Back has tests of its own (tests/pick-after-back.test.ts).
  modules["@/app/lib/product-choice"] = { ...(modules["@/app/lib/product-choice"] as object), usePickAfterBack: () => true };
  const exports: Record<string, Component> = {};
  new Function("require", "exports", outputText)((name: string) => modules[name], exports);
  return exports;
}
let ProductPageContent: Component;
let ProductDetails: Component;
before(async () => {
  ({ ProductPageContent, ProductDetails } = await loadPage());
});

/** Every element a component drew, in order. */
function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Element;
  return [element, ...elements(element.props.children)];
}

/** The page's words, as drawn by the elements of its own file. */
const words = (node: unknown): string =>
  Array.isArray(node)
    ? node.map(words).join("")
    : node && typeof node === "object" && "props" in node
      ? words((node as Element).props.children)
      : typeof node === "string" || typeof node === "number"
        ? String(node)
        : "";

/** A product's page, open in `color` and `size`, with the buttons a shopper presses. */
function openPage(handle: string, color: string, size: string) {
  const product = products.find((p) => p.handle === handle)!;
  const { variants, price } = lineInputs(product);
  const photos = productPagePhotoOrder(product.images.edges.map(({ node }) => node));
  const images = photos.map((photo) => ({ ...photo, alt: photo.altText }));
  const colorOptions = product.options!.find((option) => option.name === "Color")!.values;
  const sizeOptions = product.options!.find((option) => option.name === "Size")!.values;
  const props = {
    product, images, variants, price, colorOptions, sizeOptions, colorAvailability: {}, sizeAvailability: {},
    isClothingItem: true, hasSizeOptions: true, hasColorOptions: true, requestedColor: color, requestedSize: size,
  };
  const states = new Map<Component, unknown[]>();
  const draw = (component: Component, given: Props) => {
    if (!states.has(component)) states.set(component, []);
    hooks = { values: states.get(component)!, next: 0 };
    return elements(component(given));
  };
  const gallery = () => draw(ProductPageContent, props);
  const details = () => draw(ProductDetails, gallery().find((e) => e.type === ProductDetails)!.props);
  return {
    photos,
    pressPicture: (index: number) =>
      gallery().filter((e) => e.type === "button" && /^Show /.test(e.props["aria-label"]))[index].props.onClick(),
    pressColor: (name: string) =>
      details().find((e) => typeof e.type === "function" && e.type.name === "ColorSelector")!.props.onColorSelect(name),
    /** The picture on screen, the words under it, the colour the page says is selected, and what Add to Cart adds. */
    seen: () => {
      const page = gallery();
      const caption = page.find((e) => e.props["aria-live"] === "polite");
      const parts = details();
      return {
        picture: page.find((e) => e.type === "ProductPhoto")!.props.src as string,
        caption: words(caption),
        selected: parts.find((e) => typeof e.type === "function" && e.type.name === "ColorSelector")!.props.selectedColor as string,
        line: parts.find((e) => e.type === "AddToCartButton")!.props.product as Props,
      };
    },
  };
}

const optionValues = (product: (typeof products)[number], name: string) =>
  product.options?.find((option) => option.name === name)?.values ?? [];
/** The products with a close-up that are sold in more than one colour, and the place of each close-up on the page. */
const withCloseUps = products
  .filter((product) => optionValues(product, "Color").length > 1)
  .map((product) => {
    const photos = productPagePhotoOrder(product.images.edges.map(({ node }) => node));
    const isCloseUp = ({ altText, presentation }: (typeof photos)[number]) => isPrintCloseUp({ alt: altText, presentation });
    return { product, closeUps: photos.flatMap((photo, index) => (isCloseUp(photo) ? [index] : [])) };
  })
  .filter(({ closeUps }) => closeUps.length > 0);

test("opening a close-up keeps the shopper's colour and size, on the page and in the cart", () => {
  assert.ok(withCloseUps.some(({ product }) => product.handle === "a-ok-scaled-up-tee"));
  for (const { product, closeUps } of withCloseUps) {
    for (const color of optionValues(product, "Color")) {
      for (const index of closeUps) {
        const page = openPage(product.handle, color, "M");
        const before = page.seen().line;
        assert.deepEqual([before.color, before.size], [color, "M"]);
        page.pressPicture(index);
        const after = page.seen();
        const where = `${product.handle} in ${color}, picture ${index + 1}`;
        assert.equal(after.picture, page.photos[index].url, where);
        assert.equal(after.selected, color, where);
        assert.deepEqual(after.line, before, where);
        // The page says so where the close-up shows another colour, and only there.
        const note = `You still have ${color} selected.`;
        assert.equal(after.caption.includes(note), page.photos[index].color !== color, where);
      }
    }
  }
});

test("every other picture of a colour still chooses it, also after a close-up, and so does a colour button", () => {
  for (const { product, closeUps } of withCloseUps) {
    const colors = optionValues(product, "Color");
    const page = openPage(product.handle, colors[0], "M");
    page.photos.forEach((photo, index) => {
      if (closeUps.includes(index)) return;
      page.pressPicture(closeUps[0]);
      const kept = page.seen().selected;
      page.pressPicture(index);
      const { picture, selected, line, caption } = page.seen();
      const where = `${product.handle}, picture ${index + 1}`;
      assert.equal(picture, photo.url, where);
      assert.equal(selected, photo.color ?? kept, where); // The artwork has no colour.
      assert.equal(line.color, selected, where);
      assert.doesNotMatch(caption, /You still have/, where);
    });
    for (const color of colors) {
      page.pressPicture(closeUps[0]);
      page.pressColor(color);
      const { picture, selected, line } = page.seen();
      assert.deepEqual([selected, line.color], [color, color]);
      assert.equal(picture, page.photos.find((photo) => photo.color === color)!.url, "the whole garment again");
    }
  }
});

test("a close-up is known by its description, so the next one keeps the colour too", () => {
  for (const product of products) {
    for (const { node } of product.images.edges) {
      if (!/close-?up|-chest\./i.test(node.url)) continue;
      assert.ok(
        isPrintCloseUp({ alt: node.altText, presentation: node.presentation }),
        `${node.url}: say "…'s print up close" in its alt text, or opening it changes the shopper's colour`
      );
    }
  }
  assert.equal(isPrintCloseUp({ alt: "Red A-OK Insert Token Tee, on its own" }), false);
  assert.equal(isPrintCloseUp({ alt: "Beige Drip hoodie, back, printed APES ON KEYS" }), false);
});
