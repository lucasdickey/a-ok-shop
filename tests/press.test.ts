import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type Stripe from "stripe";
import sitemap from "@/app/sitemap";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { NO_DELIVERY_TIME } from "@/app/lib/christmas-delivery";
import { fairMadeLine, fairMakersFact, garmentFor, isFairMade } from "@/app/lib/fair-made";
import { buildCheckoutLabels } from "@/app/lib/checkout-labels";
import { ownerAlertEmail, toOrder } from "@/app/lib/paid-orders";
import {
  PRESS_DESCRIPTION,
  PRESS_GROUPS,
  PRESS_LEFT_OUT,
  PRESS_PATH,
  PRESS_PICK_HANDLES,
  PRESS_SOURCE_TAG,
  PRESS_TITLE,
  PRESS_UNRECORDED_PHOTOS,
  AI_MADE_WORDS,
  isAiMadePhoto,
  pressAiPhotoNote,
  pressMakers,
  pressPhotoLabel,
  pressSections,
  topicLineFor,
  withPressPhotos,
} from "@/app/lib/press";
import { LABOUR_GROUPS, MAKERS } from "@/app/lib/product-questions";
import { isDrawnMockup } from "@/app/lib/google-feed";
import { sizesOnSale } from "@/app/lib/sizes";
import { SITE_LEGAL_NAME } from "@/app/lib/site-jsonld";
import { OTHER_COMPANY_MARK_HANDLES, wallpapersOnSale } from "@/app/lib/wallpapers";
import { SITE_SHARE_IMAGE, shareMetadata } from "@/app/lib/share";
import { SITE_URL } from "@/app/lib/site";
import { paceClaimInSource } from "./support/pace-claims";
import { digitalSourceType } from "../scripts/chaos-monkeys/lib/ai-photo";
import {
  IN_SHOP_SOURCE_TAGS,
  SOURCE_TAG_STORAGE_KEY,
  getSourceTag,
  parseSourceTag,
  rememberSourceTag,
  rememberSourceTagIfNone,
  withSourceTag,
} from "@/app/lib/source-tag";

// The press page (/press): for writers and podcasters. Only fair-made shirts, at the catalog's price,
// with lines the topic pages already use; photos that are the catalog's own files; facts the site
// already states, with no delivery time; and only the contact routes the footer already shows.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const page = read("app/press/page.tsx");
const lib = read("app/lib/press.ts");

const all = getAllProducts();
const onSale = new Map(all.map((product) => [product.handle, product]));

/** The words a reader sees in the page's markup: text between tags, without code. */
const pageText = page
  .split(/<[^>]*>/)
  .filter((part) => /[A-Za-z]{3}/.test(part) && !/[{};=]/.test(part));

test("every shirt is on sale today, with a delivery time on record, and none appears twice", () => {
  for (const handle of PRESS_PICK_HANDLES) {
    assert.ok(onSale.has(handle), `${handle} is not on sale: replace it in app/lib/press.ts`);
    assert.ok(!NO_DELIVERY_TIME.has(handle), `${handle} has no delivery time on record`);
  }
  assert.equal(new Set(PRESS_PICK_HANDLES).size, PRESS_PICK_HANDLES.length, "a shirt appears twice");
  const shown = pressSections().flatMap((section) => section.items.map((item) => item.product.handle));
  assert.deepEqual(shown, [...PRESS_PICK_HANDLES], "every pick shows today, in order");
});

test("no featured shirt's photos show another company's mark: writers are told they may use them", () => {
  // The wallpapers page's list of designs with another company's shoe or staging, plus the press page's own.
  for (const handle of OTHER_COMPANY_MARK_HANDLES) assert.ok(PRESS_LEFT_OUT.includes(handle), `${handle} is left out`);
  for (const handle of ["a-ok-transformer-unit-exploded-view-tee", "a-ok-temperature-zero-tee", "a-ok-sovereign-tee", "a-ok-long-context-tee"]) {
    assert.ok(PRESS_LEFT_OUT.includes(handle), `${handle} is left out`);
  }
  for (const handle of PRESS_PICK_HANDLES) assert.ok(!PRESS_LEFT_OUT.includes(handle), `${handle} shows another company's mark: replace it`);
  const shown = pressSections().flatMap((section) => section.items.map((item) => item.product.handle));
  for (const handle of shown) assert.ok(!PRESS_LEFT_OUT.includes(handle), handle);
});

test("every product shown is on sale in at least one size, and every photo it shows is a real photo, not a drawn mockup", () => {
  // The page is linked from writer pitches: a product a writer clicks must be one they can buy, and its card and
  // full-size photo links must be photos of the garment, never a drawn mockup with its red stamp. A pick that
  // goes off sale, or a new colour added only as a drawing, fails here: replace the pick in app/lib/press.ts.
  const shown = pressSections().flatMap((section) => section.items.map((item) => item.product));
  assert.ok(shown.length > 0, "the page shows products");
  for (const product of shown) {
    assert.ok(
      product.variants.edges.some(({ node }) => node.availableForSale),
      `${product.handle} has no variant on sale`,
    );
    assert.ok(sizesOnSale(product).length > 0, `${product.handle} sells in no size`);
    assert.ok(product.images.edges.length > 0, `${product.handle} has no photo`);
    for (const { node } of product.images.edges) {
      assert.ok(!isDrawnMockup(node), `${product.handle} shows a drawn mockup (${node.url}); feature a product with real photos`);
    }
  }
  // Every pick, not only those the shared filter lets through, so a pick that drops out can't hide here.
  for (const handle of PRESS_PICK_HANDLES) {
    const product = onSale.get(handle);
    assert.ok(product, `${handle} is not on sale`);
    // The page leaves out a drawing, such as a close-up of the print, so each colour needs a real photo of its own.
    for (const color of product.options?.find((option) => option.name === "Color")?.values ?? []) {
      const hasPhoto = product.images.edges.some(({ node }) => node.color === color && !isDrawnMockup(node));
      assert.ok(hasPhoto, `${handle} has no real photo of its own in ${color}`);
    }
  }
  // The check itself: a drawn mockup's own description is caught.
  assert.ok(isDrawnMockup({ altText: "Drawn mockup of the Red A-OK Refusal Tee, not a photo" }));
});

test("it offers writers the free wallpapers, in the wallpapers page's own words and count", () => {
  assert.ok(wallpapersOnSale().length > 0, "the wallpapers page shows designs");
  assert.match(page, /const wallpaperCount = wallpapersOnSale\(\)\.length;/);
  assert.match(page, /<Link href=\{WALLPAPERS_PATH\}>free wallpapers<\/Link> for phones and desktops:\{" "\}\s+\{wallpaperCount\} designs/);
  assert.match(page, /free for personal use/);
  assert.match(read("app/wallpapers/page.tsx"), /Free for personal use\./);
  assert.ok(existsSync(path.join(root, "app/wallpapers/page.tsx")), "the wallpapers page lives at its address");
});

test("the seller's legal name is the one the Terms give", () => {
  assert.match(
    page,
    /The shop is run by \{SITE_LEGAL_NAME\}, doing business as <span className="whitespace-nowrap">A-OK<\/span>\{" "\}\s+\(<Link href="\/terms">Terms<\/Link>\)\./,
  );
  assert.match(read("app/terms/page.tsx"), new RegExp(`${SITE_LEGAL_NAME}, doing business as\\s+A-OK`));
});

const PLAIN_PACE = /most days|every day|each day|daily/i;

test("it promises no pace for new apes: the Chaos Monkeys series shows its own dates", () => {
  for (const file of ["app/press/page.tsx", "app/chaos-monkeys/page.tsx"]) {
    const text = read(file);
    assert.doesNotMatch(text, PLAIN_PACE);
    // On top, the paired rule the pages for AI agents use (tests/support/pace-claims.ts): "every week",
    // "twice a week" or "regularly" beside apes, the series, drops or new designs.
    const found = paceClaimInSource(text);
    assert.equal(found, null, `${file} promises a pace: ${JSON.stringify(found)}`);
  }
});

test("both checks catch a pace put back on the Chaos Monkeys page", () => {
  const source = read("app/chaos-monkeys/page.tsx");
  const anchor = "{DESCRIPTION}</p>";
  assert.ok(source.includes(anchor), "the page shows its description");
  // A bare "Updated daily." has no ape word in its own sentence: the plain list catches it.
  assert.match(source.replace(anchor, "{DESCRIPTION} Updated daily.</p>"), PLAIN_PACE);
  // "Every week" isn't on the plain list: the paired rule catches it.
  assert.notEqual(paceClaimInSource(source.replace(anchor, "{DESCRIPTION} New apes every week.</p>")), null);
});

test("only fair-made shirts: each maker is on a labour group's list, by the topic pages' shared rule", () => {
  for (const handle of PRESS_PICK_HANDLES) {
    const product = onSale.get(handle)!;
    assert.ok(isFairMade(product), `${handle} is printed on ${garmentFor(product) ?? "an unknown garment"}, whose maker isn't on a list`);
    assert.ok(["T-Shirts", "Hoodies"].includes(product.productType), `${handle} is not a shirt`);
  }
  // The page reads its shirts through the same filter as every topic page, so a product whose maker
  // leaves the list, or that goes off sale, drops out on its own.
  assert.match(lib, /sectionsFromGroups\(PRESS_GROUPS, products\.map\(withPressPhotos\)\)/);
  const withoutFirst = all.filter((product) => product.handle !== PRESS_PICK_HANDLES[0]);
  assert.ok(!pressSections(withoutFirst).some((s) => s.items.some((i) => i.product.handle === PRESS_PICK_HANDLES[0])));
});

test("the makers named are the shop's own record for the shirts shown", () => {
  const makers = pressMakers();
  assert.ok(makers.length > 0);
  const expected = new Set(PRESS_PICK_HANDLES.map((handle) => MAKERS[garmentFor(onSale.get(handle)!)!]!.maker));
  assert.deepEqual(new Set(makers.map((m) => m.maker)), expected);
  for (const { maker, listedBy } of makers) {
    assert.ok(Object.values(MAKERS).some((record) => record?.maker === maker && record.listedBy === listedBy), maker);
  }
  // The box names them by name after the shop-wide makers line, which says what each labour group is.
  assert.match(page, /The shirts on this page are printed on \$\{listWords\(makers\.map\(\(\{ maker \}\) => maker\)\)\} garments\./);
});

/** The makers the intro's fair-made line names: the record's makers that appear in it. */
const makersIn = (line: string) =>
  new Set(Object.values(MAKERS).flatMap((record) => (record && line.includes(record.maker) ? [record.maker] : [])));
const occurrences = (text: string, part: string) => text.split(part).length - 1;

test("Plain facts names every maker the intro names, and says what each labour group is once", () => {
  const intro = fairMadeLine();
  const fact = fairMakersFact();
  assert.ok(intro && fact);
  assert.deepEqual(makersIn(fact), makersIn(intro), fact);
  assert.ok(makersIn(intro).has("Comfort Colors"), "the cap's maker is on sale today");
  for (const { name, about } of Object.values(LABOUR_GROUPS)) {
    assert.ok(occurrences(fact, about) <= 1, `${name}'s description is said once`);
    assert.equal(occurrences(fact, about), occurrences(fact, name), `${name} is named once, with its description`);
  }
  assert.equal(
    fact,
    "Garment makers: Bella + Canvas and Gildan are member companies of the Fair Labor Association, an independent group " +
      "that checks working conditions in its members' factories, and Comfort Colors is a Gildan brand; Stanley/Stella is a " +
      "member of Fair Wear, an independent group that checks working conditions in the factories that make its members' clothes."
  );
  // The page prints it from the shared rule, beside the intro's line, not a copy.
  assert.match(page, /const makersFact = fairMakersFact\(\);/);
  assert.match(page, /\{makersFact\}/);
  assert.doesNotMatch(page, /\{listedBy\}/);
});

test("the intro and the home page's maker line say what Plain facts says: a brand sits beside the members, never among them", () => {
  const intro = fairMadeLine()!;
  assert.ok(
    intro.endsWith(
      "on garments from makers on independent labour groups' lists: Bella + Canvas and Gildan, member companies of the " +
        "Fair Labor Association, and Comfort Colors, a Gildan brand; and Stanley/Stella, a member of Fair Wear."
    ),
    intro
  );
  // The older grouped wording read as if every maker in the brackets were a member in its own right.
  assert.doesNotMatch(intro, /\((Fair Labor Association|Fair Wear)\)/);
  for (const record of Object.values(MAKERS)) {
    if (!record!.brandOf || !intro.includes(record!.maker)) continue;
    assert.ok(intro.includes(`${record!.maker}, a ${record!.brandOf} brand`), record!.maker);
    assert.doesNotMatch(intro, new RegExp(`${record!.maker}[^.;]*member`), `${record!.maker} is never called a member`);
  }
  // The home page prints the same line as the press page, from the same rule (tests/who-its-for.test.ts).
  for (const source of [read("app/page.tsx"), page]) assert.match(source, /const fairMade = fairMadeLine\(\);/);
  // A brand on sale without its company's own garments still names the company as the member.
  const cap = all.filter((product) => product.handle === "a-ok-cap");
  assert.match(
    fairMadeLine(cap)!,
    /: Comfort Colors, a Gildan brand \(Gildan is a member company of the Fair Labor Association\)\.$/
  );
});

test("the group words are the record's own: each maker's line is built from them, and a brand is never called a member", () => {
  for (const record of Object.values(MAKERS)) {
    const { name, member, about } = LABOUR_GROUPS[record!.group];
    const own = `${member} of ${name}, ${about}`;
    if (!record!.brandOf) {
      assert.equal(record!.listedBy, own, record!.maker);
      continue;
    }
    assert.equal(record!.listedBy, `a ${record!.brandOf} brand, and ${record!.brandOf} is ${own}`, record!.maker);
    // The company whose brand it is sits in the record as a member of the same group, not as another brand.
    const company = Object.values(MAKERS).find((r) => r!.maker === record!.brandOf);
    assert.ok(company && company.group === record!.group && !company.brandOf, record!.maker);
  }
  // A brand on sale without its company's own garments still names the company as the member.
  const cap = all.filter((product) => product.handle === "a-ok-cap");
  assert.equal(
    fairMakersFact(cap),
    "Garment makers: Comfort Colors is a Gildan brand, and Gildan is a member company of the Fair Labor Association, " +
      "an independent group that checks working conditions in its members' factories."
  );
});

test("Plain facts follows the catalog: a second labour group gets its own words once, and a count while a piece fails the check", () => {
  // Read off-sale records as if back on sale: the Stanley/Stella hoodie, and the Cotton Heritage sweatshirt, whose maker is on no list.
  const backOnSale = (handle: string) => {
    const product = getProductByHandle(handle, { includeArchived: true })!;
    return {
      ...product,
      variants: { ...product.variants, edges: product.variants.edges.map(({ node }) => ({ node: { ...node, availableForSale: true } })) },
    };
  };
  const chaser = backOnSale("a-ok-operator-turnaround-hoodie");
  const withChaser = [...all, chaser];
  const fact = fairMakersFact(withChaser)!;
  assert.deepEqual(makersIn(fact), makersIn(fairMadeLine(withChaser)!));
  assert.match(
    fact,
    /; Stanley\/Stella is a member of Fair Wear, an independent group that checks working conditions in the factories that make its members' clothes\.$/
  );
  for (const { about } of Object.values(LABOUR_GROUPS)) assert.equal(occurrences(fact, about), 1);

  const fuzzy = backOnSale("a-ok-fuzzy-spectrum-sweatshirt");
  const withUnlisted = [...all, fuzzy];
  const onSaleCount = withUnlisted.filter((p) => p.variants.edges.some(({ node }) => node.availableForSale)).length;
  assert.match(fairMakersFact(withUnlisted)!, new RegExp(`^Garment makers for ${onSaleCount - 1} of the ${onSaleCount} pieces on sale: `));
  assert.doesNotMatch(fairMakersFact(withUnlisted)!, /Cotton Heritage/);
  assert.equal(fairMakersFact([fuzzy]), null);
});

test("each shirt's line is the one a topic page already gives it", () => {
  for (const pick of PRESS_GROUPS.flatMap((group) => group.picks)) {
    assert.equal(pick.joke, topicLineFor(pick.handle));
  }
  assert.throws(() => topicLineFor("a-ok-blueprint-sweatshirt"));
});

test("prices and names come from the catalog: the page writes none of its own", () => {
  assert.doesNotMatch(lib, /\$\d/);
  assert.doesNotMatch(page, /\$\d/);
  assert.match(page, /<ProductCard\s+product=\{toCardProduct\(item\.product\)\}/);
});

test("no delivery time: no days, weeks or dates for arrival anywhere on the page", () => {
  for (const text of [page, lib]) {
    assert.doesNotMatch(text, /deliveryTime|europeAlsoLines|business days|weeks|arrives? by|in time for|guarantee/i);
    assert.doesNotMatch(text, /delivery-time/);
  }
  // The return rule sets no time limit for reporting a problem, so the page names none.
  assert.doesNotMatch(page, /REPORT_PROBLEM_DAYS|within \d+ days/);
});

test("plain facts are the site's own: made to order by Printful, the shipping region, the Return Policy", () => {
  assert.match(page, /printed or embroidered by Printful, the shop&apos;s print partner, when it is ordered/);
  assert.match(page, /The shop ships to \{SHIPPING_REGION\}\./);
  assert.match(page, /there are no returns or exchanges, only a refund if it arrives\s+damaged, misprinted or wrong/);
  assert.match(read("app/returns/page.tsx"), /No Returns or Exchanges/);
  assert.match(page, /<Link href="\/returns">Return Policy<\/Link>/);
});

test("contact: only the routes the footer already shows, and no new address", () => {
  const footer = read("app/components/layout/Footer.tsx").replace(/\s+@\s+/g, "@");
  const emails = page.match(/[a-z0-9.+-]+@[a-z0-9.-]+\.[a-z]+/gi) ?? [];
  assert.ok(emails.length > 0, "the page gives an email");
  for (const email of emails) assert.ok(footer.includes(email), `${email} is not in the footer`);
  const outside = (page.match(/https?:\/\/[^"\s]+/g) ?? []).filter((url) => !url.startsWith(SITE_URL));
  for (const url of outside) assert.ok(footer.includes(url), `${url} is not in the footer`);
  // No contact form. The shop's own mailing-list form (<NewsletterSignup source="press" />) is not a way to
  // reach anyone; tests/newsletter-download-pages.test.ts covers it.
  assert.doesNotMatch(page, /<form|<input/);
});

test("photos are the catalog's own files, offered for coverage only, with no other terms", () => {
  for (const section of pressSections()) {
    for (const { product } of section.items) {
      assert.ok(product.images.edges.length > 0, product.handle);
      for (const { node } of product.images.edges) {
        assert.ok(node.url.startsWith("/images/"), `${node.url} is not one of the shop's files`);
        assert.ok(existsSync(path.join(root, "public", node.url)), `${node.url} is missing`);
      }
    }
  }
  assert.ok(existsSync(path.join(root, "public/images/a-ok-suprised.jpg")));
  assert.match(page, /may be used for coverage of Apes On Keys\./);
  for (const text of [page, lib]) assert.doesNotMatch(text, /licen[cs]e|copyright|royalty|creative commons|attribution/i);
});

test("it says which offered photos an image model made, matching the mark in each photo's own file", () => {
  // Writers are told they may use these photos; one who prints an AI-made photo as a real one would be misled.
  // The page reads the catalog's description; the file's IPTC mark (scripts/chaos-monkeys/lib/ai-photo.ts) is
  // the record, so the two must agree for every photo offered.
  let made = 0;
  for (const { product } of pressSections().flatMap((section) => section.items)) {
    product.images.edges.forEach(({ node }, i) => {
      const marked = digitalSourceType(readFileSync(path.join(root, "public", node.url))) !== null;
      assert.equal(isAiMadePhoto(node), marked, `${product.handle} photo ${i + 1} (${node.url}): page and file disagree`);
      if (marked) {
        made++;
        assert.ok(pressPhotoLabel(product, i).endsWith(`, ${AI_MADE_WORDS}`), `${product.handle} photo ${i + 1}'s link says so`);
      }
    });
    const note = pressAiPhotoNote(product);
    if (product.images.edges.some(({ node }) => isAiMadePhoto(node))) {
      assert.match(note ?? "", /made by an image model\./);
      // The note speaks of a person exactly when one of the photos shows a made-up one.
      const person = product.images.edges.some(({ node }) => /worn by a model$/.test(node.altText ?? ""));
      assert.equal(/The person in .+ is not real\./.test(note ?? ""), person, `${product.handle}: ${note}`);
    }
    else assert.equal(note, null, `${product.handle} has no AI-made photo, so no note`);
  }
  assert.ok(made > 0, "today the page offers AI-made photos");
  assert.match(page, /Some photos are made by an image model\. Each says so under its shirt, and in its file\./);
  assert.match(page, /Please say so\s+if you use one\./);
  assert.match(page, /\{aiNote \? <p[^>]*>\{aiNote\}<\/p> : null\}/, "each shirt shows its note under its photo links");
  // Writers must not skim past it: body-text size and full ink, never the small faint grey.
  const noteClass = page.match(/\{aiNote \? <p className="([^"]*)">/)?.[1] ?? "";
  assert.match(noteClass, /\btext-sm\b/, "the note is body-text size");
  assert.match(noteClass, /\btext-dark\b(?!-)/, "the note is in full ink");
  assert.doesNotMatch(noteClass, /\btext-xs\b|text-dark-light|opacity-/, "the note is not small or faint");

  // The note names exactly the AI-made photos: all, some, one, or none.
  const shirt = pressSections().flatMap((section) => section.items)[0].product;
  const withPhotos = (alts: string[]) => ({
    ...shirt,
    images: { edges: alts.map((altText, i) => ({ node: { ...shirt.images.edges[0].node, url: `/images/x-${i}.webp`, altText } })) },
  });
  const model = "Red Tee, worn by a model";
  assert.equal(pressAiPhotoNote(withPhotos([model, model])), "All made by an image model. The person in them is not real.");
  assert.equal(pressAiPhotoNote(withPhotos([model])), "This photo is made by an image model. The person in it is not real.");
  assert.equal(pressAiPhotoNote(withPhotos(["Red Tee, front", model])), "Photo 2 is made by an image model. The person in it is not real.");
  assert.equal(
    pressAiPhotoNote(withPhotos([model, "Tee artwork", model, model])),
    "Photos 1, 3 and 4 are made by an image model. The person in them is not real.",
  );
  assert.equal(pressAiPhotoNote(withPhotos(["Red Tee, front"])), null);
  // A garment on its own has no person in it: the note names only the photos that do.
  const alone = "Red Tee, on its own";
  assert.equal(pressAiPhotoNote(withPhotos([alone])), "This photo is made by an image model.");
  assert.equal(pressAiPhotoNote(withPhotos([alone, "Tee artwork", `${alone}: an ape`])), "Photos 1 and 3 are made by an image model.");
  assert.equal(pressAiPhotoNote(withPhotos([alone, model])), "All made by an image model. The person in photo 2 is not real.");
  assert.equal(
    pressAiPhotoNote(withPhotos([alone, alone, "Tee artwork", model, model])),
    "Photos 1, 2, 4 and 5 are made by an image model. The person in photos 4 and 5 is not real.",
  );
  assert.ok(isAiMadePhoto({ altText: "Red Drip Hoodie, all-over print on a model" }));
});

test("it offers no photo of a person whose origin no record states, and the product pages keep them", () => {
  // A writer prints an offered photo as it is: one of a person with no AI-made mark must be known to be real, or
  // stay off the page. No shirt on the page has one now; one added to the list is held to the checks below.
  const offered = new Set(pressSections().flatMap((section) => section.items.flatMap((item) => item.product.images.edges.map(({ node }) => node.url))));
  for (const url of PRESS_UNRECORDED_PHOTOS) {
    assert.ok(!offered.has(url), `${url} is offered on the press page`);
    // Each is still a photo of a pick in the catalog, so the list can't go stale and hide nothing.
    const owner = PRESS_PICK_HANDLES.map((handle) => onSale.get(handle)).find((product) => product?.images.edges.some(({ node }) => node.url === url));
    assert.ok(owner, `${url} is no longer a photo of a featured shirt: take it off PRESS_UNRECORDED_PHOTOS`);
    assert.ok(!isAiMadePhoto(owner.images.edges.find(({ node }) => node.url === url)!.node), `${url} is marked AI-made now: offer it`);
  }
  // A shirt that once had such photos is offered with every picture the catalog holds.
  const shown = new Map(pressSections().flatMap((section) => section.items.map((item) => [item.product.handle, item.product])));
  for (const handle of ["hallucination-club-2026-edition"]) {
    const urls = shown.get(handle)?.images.edges.map(({ node }) => node.url);
    assert.equal(urls?.length, 4, `${handle} offers its artwork and each colour`);
    assert.deepEqual(urls, onSale.get(handle)?.images.edges.map(({ node }) => node.url), handle);
  }
  const plain = onSale.get("a-ok-inpainting-tee");
  assert.ok(plain);
  assert.equal(withPressPhotos(plain), plain, "a shirt with nothing to leave out is passed through as it is");
});

test("the Photos box sends writers to no other page for photos: only the photos on this page, and email for more", () => {
  // Product pages show photos the press page leaves out (PRESS_UNRECORDED_PHOTOS), so the box must not point there.
  const box = page.match(/aria-labelledby="photos"[\s\S]*?<\/section>/)?.[0]?.replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
  assert.ok(box, "the page has a Photos box");
  assert.doesNotMatch(box, /<(Link|a)\s[^>]*href="\/(products|chaos-monkeys)/, "the Photos box links to pages with other photos");
  assert.doesNotMatch(box, /more photos|in the shop|product pages?\b|on the site/i, "the Photos box invites writers to take photos from elsewhere");
  // "Only these" left a writer to guess which photos; the line names the photos on this page.
  const text = box.replace(/\{" "\}/g, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
  assert.match(text, /Please use only the photos on this page\. For any other photo, email info@a-ok\.ai first\./);
  assert.doesNotMatch(text, /only these\b/i, "the box says \"only these\" without naming which photos");
  assert.match(box, /href="mailto:info@a-ok\.ai"/, "the box asks writers to write in, at the page's own address");
  // Search and agent text name the press page alone for photos.
  assert.doesNotMatch(PRESS_DESCRIPTION, /product pages?\b|in the shop|more photos/i);
  assert.match(read("app/lib/agent-docs.ts"), /\[Press\]\(\$\{SITE_URL\}\/press\): about Apes On Keys, photos and facts/);
  // The shirts still link to their pages, for reading about or buying one.
  assert.match(page, /<ProductCard/);
});

test("each photo link names its shirt colour from the catalog, and is a comfortable tap on a phone", () => {
  for (const section of pressSections()) {
    for (const { product } of section.items) {
      const labels = product.images.edges.map((_, i) => pressPhotoLabel(product, i));
      assert.equal(new Set(labels).size, labels.length, `${product.handle}: two photo links share one description`);
      product.images.edges.forEach(({ node }, i) => {
        if (node.color) assert.match(labels[i], new RegExp(`\\b${node.color}\\b`, "i"), `${product.handle} photo ${i + 1}`);
      });
    }
  }
  const club = pressSections()
    .flatMap((section) => section.items)
    .find((item) => item.product.handle === "hallucination-club-2026-edition");
  assert.ok(club, "Hallucination Club is on the page");
  // Its photos carry the catalog's own descriptions (tests/photo-alt-text.test.ts), which the links read.
  assert.deepEqual(
    club.product.images.edges.map((_, i) => pressPhotoLabel(club.product, i)),
    club.product.images.edges.map(({ node }) => (isAiMadePhoto(node) ? `${node.altText}, ${AI_MADE_WORDS}` : node.altText)),
  );
  // A photo the catalog left undescribed (its description is then the title) gets its colour and number. The
  // catalog's own Hallucination Club, with all four photos.
  const clubInCatalog = onSale.get("hallucination-club-2026-edition");
  assert.ok(clubInCatalog, "Hallucination Club is in the catalog");
  const undescribed = {
    ...clubInCatalog,
    images: {
      edges: clubInCatalog.images.edges.map(({ node }) => ({ node: { ...node, altText: clubInCatalog.title } })),
    },
  };
  assert.deepEqual(
    undescribed.images.edges.map((_, i) => pressPhotoLabel(undescribed, i)),
    ["Navy ", "Green ", "Oat ", ""].map((colour, i) => `${colour}${clubInCatalog.title}, photo ${i + 1}`),
  );
  assert.match(page, /aria-label=\{pressPhotoLabel\(item\.product, i\)\}/);
  assert.match(page, /min-h-11 min-w-11[^"]*sm:min-h-0 sm:min-w-0/, "photo links are 44px tap targets on phones");
  assert.match(page, /className="text-link [^"]*min-h-11/, "and look like links");
});

test("the copy stays dry, with no invented history, numbers or quotes", () => {
  const copy = [PRESS_TITLE, PRESS_DESCRIPTION, ...PRESS_GROUPS.flatMap((g) => [g.title, g.intro]), ...pageText];
  for (const text of copy) {
    assert.doesNotMatch(text, /!/, text);
    assert.doesNotMatch(text, /\b(best|ultimate|funny|hilarious|must-have|perfect|hurry|limited time|order now|selling fast|nerdy|geeky)\b/i, text);
    assert.doesNotMatch(text, /\b(OpenAI|ChatGPT|GPT|Claude|Anthropic|Gemini|Google|Llama|Meta|Mistral|Copilot)\b/, text);
    assert.doesNotMatch(text, /\b(founded|since 20\d\d|founder|customers love|thousands|million)\b/i, text);
    assert.doesNotMatch(text, /[“”]|&quot;/, text);
  }
});

test("its own search title, description and address, open to search engines", () => {
  assert.ok(PRESS_TITLE.length <= 60, `title is ${PRESS_TITLE.length} characters`);
  assert.ok(PRESS_DESCRIPTION.length <= 160, `description is ${PRESS_DESCRIPTION.length} characters`);
  const metadata = shareMetadata({ path: PRESS_PATH, title: PRESS_TITLE, description: PRESS_DESCRIPTION });
  assert.equal((metadata.alternates as { canonical: string }).canonical, `${SITE_URL}/press`);
  const og = metadata.openGraph as { url: string; images: Array<{ url: string }> };
  assert.equal(og.url, `${SITE_URL}/press`);
  assert.equal(og.images[0].url, `${SITE_URL}${SITE_SHARE_IMAGE.url}`);
  assert.match(page, /shareMetadata\(\{\s+path: PRESS_PATH,\s+title: PRESS_TITLE,\s+description: PRESS_DESCRIPTION,\s+\}\)/);
  assert.doesNotMatch(page, /robots|noindex/);
});

test("the sitemap and the footer link it", () => {
  assert.equal(PRESS_PATH, "/press");
  assert.ok(sitemap().some((entry) => entry.url === `${SITE_URL}/press`));
  const footer = read("app/components/layout/Footer.tsx");
  assert.match(footer, /<Link href="\/press" className=\{linkClass\}>\s+Press\s+<\/Link>/);
  assert.ok(existsSync(path.join(root, "app/press/page.tsx")), "the page lives at the address");
});

/** Stands in for the tab's session storage. */
function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

test("a click on a product link keeps the page's visit tag, one of the shop's own, which never takes a post's credit", () => {
  assert.equal(PRESS_SOURCE_TAG, "press");
  assert.equal(parseSourceTag(PRESS_SOURCE_TAG), PRESS_SOURCE_TAG);
  assert.ok(IN_SHOP_SOURCE_TAGS.has(PRESS_SOURCE_TAG));
  assert.match(page, /<PressTracker sourceTag=\{PRESS_SOURCE_TAG\}>/);
  // The cards' links carry no tag (search engines would file the product under it): the tracker keeps it on a click.
  assert.doesNotMatch(page, /sourceTag=\{PRESS_SOURCE_TAG\}\s+\/>/);
  assert.match(read("app/press/PressTracker.tsx"), /if \(href\.startsWith\('\/products\/'\)\) \{\s*rememberSourceTagIfNone\(sourceTag\);/);
  assert.match(read("app/press/PressTracker.tsx"), /trackOnceStarted\('press_viewed', \{\}\)/);

  const link = withSourceTag("/products/a-ok-long-context-tee", PRESS_SOURCE_TAG);
  const search = link.slice(link.indexOf("?"));
  const fromPitch = memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "wo-latentspace" });
  rememberSourceTagIfNone(PRESS_SOURCE_TAG, fromPitch);
  rememberSourceTag(search, fromPitch);
  assert.equal(getSourceTag(fromPitch), "wo-latentspace");
  const fresh = memoryStorage();
  rememberSourceTagIfNone(PRESS_SOURCE_TAG, fresh);
  assert.equal(getSourceTag(fresh), "press");
});

test("an order from the page says so in the owner's email", () => {
  const labels = buildCheckoutLabels({ channel: "site", country: "US", sourceTag: parseSourceTag(PRESS_SOURCE_TAG) });
  assert.equal(labels.source_tag, "press");
  const session = {
    id: "cs_test_press",
    created: 1765180800,
    livemode: false,
    payment_intent: "pi_test_1",
    metadata: { source: "a-ok-shop-catalog", ...labels },
    customer_details: { name: "Ada Buyer", email: "ada@example.com", phone: "" },
    collected_information: {
      shipping_details: { name: "Ada Buyer", address: { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" } },
    },
    amount_subtotal: 3000,
    amount_total: 3999,
    total_details: { amount_shipping: 999, amount_tax: 0 },
  } as unknown as Stripe.Checkout.Session;
  const email = ownerAlertEmail(toOrder(session, []), { status: "nothing-to-ship" }, new Date());
  assert.match(email.text, /^Came from: press$/m);
});
