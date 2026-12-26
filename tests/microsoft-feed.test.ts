import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { chatGptPhoto } from "@/app/lib/chatgpt-feed";
import { buildGoogleFeedXml, googleFeedItems, googlePhotoLink, type GoogleFeedItem } from "@/app/lib/google-feed";
import { buildMicrosoftFeedXml, microsoftPhotoLink } from "@/app/lib/microsoft-feed";
import { GET as googleFeed } from "@/app/api/feed/google.xml/route";
import { GET as microsoftFeed } from "@/app/api/feed/microsoft.xml/route";

/*
 * Microsoft Merchant Center takes bmp, gif, jpg, png or tiff photos, never WebP, and spells identifier_exists
 * TRUE or FALSE. Its feed is Google's with those two things changed, and Google's feed must not move at all.
 */

const items = googleFeedItems();
const googleXml = buildGoogleFeedXml(items);
const microsoftXml = buildMicrosoftFeedXml(items);

const tagValues = (xml: string, tag: string) =>
  Array.from(xml.matchAll(new RegExp(`<g:${tag}>([^<]*)</g:${tag}>`, "g")), (match) => match[1]);
const photoLinks = (xml: string) => [...tagValues(xml, "image_link"), ...tagValues(xml, "additional_image_link")];

/** One made-up item, so the guard below holds whatever the catalog sells. */
const FIXED_ITEM: GoogleFeedItem = {
  id: "fixed_1",
  title: "Fixed Tee (Black, M)",
  googleTitle: 'A-OK Fixed Tee <Black> & "M"',
  description: "Plain.",
  googleDescription: "Black, 100% cotton. It's fixed.",
  link: "https://a-ok.ai/products/fixed?color=Black&size=M",
  imageLink: "https://a-ok.ai/images/products/fixed-black.webp",
  additionalImageLinks: ["https://a-ok.ai/images/products/fixed-black-back.png"],
  availability: "in_stock",
  price: "30.00 USD",
  brand: "A-OK",
  condition: "new",
  identifierExists: "no",
  googleProductCategory: "212",
  productType: "Apparel > Tees",
  customLabel0: "ai-title",
  itemGroupId: "fixed",
  color: "Black",
  material: "cotton",
  pattern: "graphic print",
  size: "M",
  productHighlights: ["Soft", "Printed to order"],
  productDetails: [{ section: "General", name: "Fit", value: "Unisex" }],
  sizeSystem: "US",
  gender: "unisex",
  ageGroup: "adult",
  shippingPrice: "9.99 USD",
  checkout: { variantId: "v1", color: "Black", size: "M" },
};

test("Google's feed is byte for byte what it was before Microsoft's feed: the same item, the same XML", () => {
  // Written by the Google feed builder before Microsoft's feed reused it.
  const before = [
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
    "<rss version=\"2.0\" xmlns:g=\"http://base.google.com/ns/1.0\">",
    "<channel>",
    "<title>A-OK Shop</title>",
    "<link>https://a-ok.ai</link>",
    "<description>Nerdwear from Apes On Keys, printed or embroidered to order.</description>",
    "<item>",
    "  <g:id>fixed_1</g:id>",
    "  <g:title>A-OK Fixed Tee &lt;Black&gt; &amp; &quot;M&quot;</g:title>",
    "  <g:description>Black, 100% cotton. It&apos;s fixed.</g:description>",
    "  <g:link>https://a-ok.ai/products/fixed?color=Black&amp;size=M</g:link>",
    "  <g:image_link>https://a-ok.ai/images/products/fixed-black.webp</g:image_link>",
    "  <g:additional_image_link>https://a-ok.ai/images/products/fixed-black-back.png</g:additional_image_link>",
    "  <g:availability>in_stock</g:availability>",
    "  <g:price>30.00 USD</g:price>",
    "  <g:brand>A-OK</g:brand>",
    "  <g:condition>new</g:condition>",
    "  <g:identifier_exists>no</g:identifier_exists>",
    "  <g:google_product_category>212</g:google_product_category>",
    "  <g:product_type>Apparel &gt; Tees</g:product_type>",
    "  <g:custom_label_0>ai-title</g:custom_label_0>",
    "  <g:item_group_id>fixed</g:item_group_id>",
    "  <g:color>Black</g:color>",
    "  <g:material>cotton</g:material>",
    "  <g:pattern>graphic print</g:pattern>",
    "  <g:size>M</g:size>",
    "  <g:size_system>US</g:size_system>",
    "  <g:gender>unisex</g:gender>",
    "  <g:age_group>adult</g:age_group>",
    "  <g:product_highlight>Soft</g:product_highlight>",
    "  <g:product_highlight>Printed to order</g:product_highlight>",
    "  <g:product_detail><g:section_name>General</g:section_name><g:attribute_name>Fit</g:attribute_name><g:attribute_value>Unisex</g:attribute_value></g:product_detail>",
    "  <g:shipping><g:country>US</g:country><g:service>Standard</g:service><g:price>9.99 USD</g:price></g:shipping>",
    "  <g:free_shipping_threshold><g:country>US</g:country><g:price_threshold>30.00 USD</g:price_threshold></g:free_shipping_threshold>",
    "</item>",
    "</channel>",
    "</rss>",
    "",
  ].join("\n");
  assert.equal(buildGoogleFeedXml([FIXED_ITEM]), before);
});

test("Google's route still serves Google's own XML, WebP photos and identifier_exists no included", async () => {
  const xml = await (await googleFeed()).text();
  assert.equal(xml, googleXml);
  assert.deepEqual(
    tagValues(xml, "image_link"),
    items.map((item) => googlePhotoLink(item.imageLink))
  );
  assert.ok(photoLinks(xml).some((link) => /\.webp(\?|$)/.test(link)), "Google's feed keeps its WebP photos");
  assert.ok(tagValues(xml, "identifier_exists").every((value) => value === "no"));
});

test("Microsoft's feed lists the same items as Google's, in the same order, with the same ids", () => {
  assert.ok(items.length > 0);
  assert.equal(microsoftXml.match(/<item>/g)?.length, items.length);
  assert.deepEqual(tagValues(microsoftXml, "id"), tagValues(googleXml, "id"));
  assert.deepEqual(tagValues(microsoftXml, "item_group_id"), tagValues(googleXml, "item_group_id"));
});

test("no photo in Microsoft's feed is WebP: every one is a JPEG or PNG the site has", () => {
  const links = photoLinks(microsoftXml);
  assert.equal(links.length, photoLinks(googleXml).length);
  for (const link of links) {
    const path = new URL(link).pathname;
    assert.match(path, /\.(jpg|png)$/, link);
    assert.ok(existsSync(join(process.cwd(), "public", decodeURIComponent(path))), `${link} is a file the site serves`);
  }
  assert.doesNotMatch(microsoftXml, /\.webp/);
});

test("each Microsoft photo is the JPEG copy of Google's, keeping Google's ?v= on a replaced photo", () => {
  const google = photoLinks(googleXml);
  const microsoft = photoLinks(microsoftXml);
  google.forEach((link, index) => {
    const [plain, version] = link.split("?");
    assert.equal(microsoft[index], chatGptPhoto(plain) + (version ? `?${version}` : ""));
  });
  const replaced = google.find((link) => link.includes(".webp?v="));
  if (replaced) assert.match(microsoftPhotoLink(replaced.split("?")[0]), /\/images\/feed-photos\/[^/?]+\.jpg\?v=[0-9a-f]{12}$/);
  // A PNG product photo is sent as it is.
  assert.equal(microsoftPhotoLink("https://a-ok.ai/images/products/x.png"), "https://a-ok.ai/images/products/x.png");
});

test("Microsoft's feed differs from Google's only in its photo links and identifier_exists", () => {
  const strip = (xml: string) =>
    xml.replace(/<g:(additional_)?image_link>[^<]*<\/g:\1image_link>/g, "PHOTO").replace(/<g:identifier_exists>[^<]*</g, "<g:identifier_exists>X<");
  assert.equal(strip(microsoftXml), strip(googleXml));
  const values = tagValues(microsoftXml, "identifier_exists");
  assert.equal(values.length, items.length);
  assert.ok(values.every((value) => value === "FALSE"), "Microsoft spells it TRUE or FALSE");
});

test("the route serves Microsoft's feed as XML", async () => {
  const response = await microsoftFeed();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^application\/xml/);
  assert.equal(await response.text(), buildMicrosoftFeedXml());
});
