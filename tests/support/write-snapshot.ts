import { writeFileSync } from "node:fs";
import { shopOutputs } from "./shop-outputs";

/*
 * Writes the fingerprints of every shopper- and agent-facing output (tests/support/shop-outputs.ts)
 * to the file named on the command line. Used once, on main before the Europe settings, to make
 * tests/fixtures/shop-outputs-before-europe.json:
 *   node --import ./scripts/test/register.mjs tests/support/write-snapshot.ts <file>
 */
async function main() {
  const out = await shopOutputs();
  writeFileSync(process.argv[2], JSON.stringify(out, null, 1) + "\n");
  console.log(Object.keys(out).length, "outputs");
}

void main();
