#!/usr/bin/env node
/*
 * Fills in each product's `printful` field in product-catalog.json from the print-files archive,
 * so paid orders can go to Printful on their own (app/lib/printful.ts). `chaos sell` writes the
 * field for new products; this covers products sold before it did, and can be rerun at any time.
 *
 *   node scripts/backfill-printful-designs.mjs [archive folder]          update the catalog
 *   node scripts/backfill-printful-designs.mjs [archive folder] --check  report only
 *
 * The archive folder defaults to ~/.a-ok-chaos/print-files (the design tool's clone of
 * lucasdickey/a-ok-print-files). For each merch/<run>/<handle>-product.json it reads which print
 * file goes with which colour, checks that the archive's Printful variant ids match the catalog's
 * SKUs and that the files are in the archive, and records their paths. A product template id
 * already set by hand (`printful.template`) is kept.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
const check = args.includes("--check");
const archive = path.resolve(args.find((a) => !a.startsWith("--")) ?? path.join(os.homedir(), ".a-ok-chaos", "print-files"));
const catalogFile = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "product-catalog.json");

// Files git knows in the archive (works in a partial or sparse clone too).
const inArchive = new Set(execFileSync("git", ["-C", archive, "ls-files", "merch"], { encoding: "utf8", maxBuffer: 64 << 20 }).split("\n").filter(Boolean));

const products = new Map();
for (const file of inArchive) {
  if (!file.endsWith("-product.json")) continue;
  const product = JSON.parse(fs.readFileSync(path.join(archive, file), "utf8"));
  if (products.has(product.handle)) console.warn(`! ${product.handle}: two product files; using ${file}`);
  products.set(product.handle, { ...product, folder: path.dirname(file) });
}

const catalog = JSON.parse(fs.readFileSync(catalogFile, "utf8"));
let updated = 0;
let skipped = 0;
for (const { node } of catalog.products.edges) {
  const source = products.get(node.handle);
  if (!source) continue;

  const problems = [];
  for (const { node: variant } of node.variants.edges) {
    if (variant.availableForSale === false) continue;
    const expected = source.variants?.[variant.title] ?? null;
    const actual = (variant.sku ?? "").replace(/^printful-/, "") || null;
    if (expected !== actual) problems.push(`${variant.title}: catalog SKU ${variant.sku || "(none)"}, archive ${expected ?? "(none)"}`);
  }
  const placement = String(source.print?.placement ?? "").startsWith("all-over") ? "all-over" : "front";
  const files = {};
  for (const { color, printFile } of source.colors ?? []) {
    const filePath = `${source.folder}/${printFile}`;
    if (!inArchive.has(filePath)) problems.push(`${color}: ${filePath} is not in the archive`);
    files[color] = filePath;
  }
  for (const color of node.options.find((o) => o.name === "Color")?.values ?? []) {
    if (!files[color]) problems.push(`${color}: no print file in the archive`);
  }
  if (problems.length) {
    skipped++;
    console.warn(`! ${node.handle}: left out\n    ${problems.join("\n    ")}`);
    continue;
  }

  const printful = { placement, files, ...(node.printful?.template ? { template: node.printful.template } : {}) };
  if (JSON.stringify(node.printful) !== JSON.stringify(printful)) {
    node.printful = printful;
    updated++;
    console.log(`${check ? "would set" : "set"} ${node.handle}: ${placement}, ${Object.keys(files).length} colour(s)`);
  }
}

const missing = catalog.products.edges.filter(({ node }) => !node.printful && !node.archived).map(({ node }) => node.handle);
console.log(`\n${updated} product(s) ${check ? "to update" : "updated"}, ${skipped} left out; ${missing.length} on sale without a Printful design: ${missing.join(", ") || "none"}`);
if (!check && updated) fs.writeFileSync(catalogFile, `${JSON.stringify(catalog, null, 2)}\n`);
