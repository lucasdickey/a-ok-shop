import { EUROPE, EUROPE_COUNTRIES } from "@/app/lib/europe";
import { SAVED_OUTPUTS_DIR, shopOutputs, writeSavedOutputs } from "./shop-outputs";

/*
 * Saves every shopper- and agent-facing output (tests/support/shop-outputs.ts), one file per output,
 * in tests/fixtures/shop-outputs-before-europe/ (or the folder named on the command line), with every
 * European setting off, as tests/europe-off.test.ts compares them:
 *   node --import ./scripts/test/register.mjs tests/support/write-snapshot.ts
 * Then read `git diff` on that folder: it shows the exact words that changed, and nothing else may.
 */
async function main() {
  for (const country of EUROPE_COUNTRIES) delete process.env[EUROPE[country].setting];
  const out = await shopOutputs();
  writeSavedOutputs(out, process.argv[2] ?? SAVED_OUTPUTS_DIR);
  console.log(Object.keys(out).length, "outputs");
}

void main();
