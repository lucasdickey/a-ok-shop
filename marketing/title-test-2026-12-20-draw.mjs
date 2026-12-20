// The draw that picked the 15 test pages of the Google title test (marketing/title-test-2026-12-20.md).
// Run it with Node (`node title-test-2026-12-20-draw.mjs`); it needs nothing else and prints the draw it takes.
// It was run on 20 Dec 2026 with Node v22.23.5 and gave draw 60.
//
// Inputs, one row per product page in Google's feed on 20 Dec 2026: page (its address after /products/), kind,
// day it went on sale, items in the feed, and free-listing showings from 16 to about 12:10 UTC on 20 Dec
// (reports/google-listings-showings-2026-12-16-to-20.csv in the project files).
// Method: sort the pages by address, shuffle them with a Fisher-Yates shuffle driven by the mulberry32 generator
// seeded with 20261220, and take the first 15. Repeat (the generator runs on) until a draw meets every balance rule.
const PAGES = [["1984-ape","hoodie/sweatshirt","2024-12-31",15,0],["a-ok-ai-powered-tee","tee","2026-10-16",23,0],["a-ok-all-angles-tee","tee","2026-10-01",16,0],["a-ok-auto-compact-tee","tee","2026-11-12",17,0],["a-ok-baby-ape-little-operator","tee","2026-10-01",11,0],["a-ok-blueprint-sweatshirt","hoodie/sweatshirt","2026-10-06",5,0],["a-ok-deep-learning-tee","tee","2026-10-21",22,0],["a-ok-deepfake-hoodie","hoodie/sweatshirt","2026-10-21",25,7],["a-ok-deepfake-tee","tee","2026-10-21",28,4],["a-ok-drag-and-drop-tee","tee","2026-10-21",12,0],["a-ok-drift-hoodie","hoodie/sweatshirt","2026-10-16",20,0],["a-ok-drift-tee","tee","2026-10-16",22,0],["a-ok-embodied-tee","tee","2026-11-11",12,0],["a-ok-escape-key-hoodie","hoodie/sweatshirt","2026-10-16",10,0],["a-ok-fine-tuning-tee","tee","2026-10-16",29,2],["a-ok-flops-tee","tee","2026-10-21",28,0],["a-ok-for-america","hoodie/sweatshirt","2025-11-13",10,0],["a-ok-full-pads-tee","tee","2026-11-12",22,0],["a-ok-inpainting-tee","tee","2026-10-29",22,0],["a-ok-insert-token-tee","tee","2026-10-07",29,0],["a-ok-key-rotation-tee","tee","2026-11-11",28,0],["a-ok-knowledge-graph-tee","tee","2026-10-29",18,0],["a-ok-local-minimum-tee","tee","2026-10-07",39,0],["a-ok-long-context-tee","tee","2026-10-16",17,0],["a-ok-long-running-tee","tee","2026-11-12",29,0],["a-ok-march-of-the-agents-tee","tee","2025-05-05",16,0],["a-ok-mechanical-tee","tee","2026-10-22",17,0],["a-ok-neural-net-tee","tee","2026-10-21",10,0],["a-ok-out-of-distribution-tee","tee","2026-10-14",22,0],["a-ok-pinned-tee","tee","2026-10-21",28,0],["a-ok-recursive-monk-tee","hoodie/sweatshirt","2025-05-05",5,1],["a-ok-refusal-tee","tee","2026-12-08",6,0],["a-ok-resharded-tee","tee","2026-10-29",22,0],["a-ok-runtime-tee","tee","2026-10-21",17,0],["a-ok-scaled-up-tee","tee","2026-10-08",29,0],["a-ok-serverless-tee","tee","2026-10-27",23,0],["a-ok-sharded-tee","tee","2026-10-15",29,0],["a-ok-similarity-search-tee","tee","2026-10-27",16,0],["a-ok-singularity-tee","tee","2026-10-29",22,3],["a-ok-sovereign-tee","tee","2026-11-12",16,0],["a-ok-temperature-zero-tee","tee","2026-10-08",6,0],["a-ok-the-typewriter","tee","2024-12-09",17,0],["a-ok-transformer-unit-exploded-view-tee","tee","2026-10-01",6,0],["a-ok-virtual-machine-tee","tee","2026-10-27",5,0],["a-ok-voice-mode-tee","tee","2026-10-16",22,0],["a-ok-world-model-tee","tee","2026-10-15",28,0],["ape-ocalypse-drip-dress-for-the-unknown","hoodie/sweatshirt","2025-05-15",20,0],["hallucination-club-2026-edition","tee","2026-10-01",17,3],["hallucination-club-inference-error-edition","tee","2025-06-14",17,1],["mixture-of-apes-finetuned-personalities-tee","tee","2025-05-15",22,1],["same-vibes-but-more","hoodie/sweatshirt","2025-04-26",10,1]];

const rows = PAGES.map(([handle, top, launched, items, shows]) => ({
  handle, top, items, shows,
  age: launched < "2026-10-01" ? "before Oct 2026" : launched < "2026-11-01" ? "Oct 2026" : "Nov-Dec 2026",
}));
const total = (list, key) => list.reduce((sum, row) => sum + row[key], 0);
const count = (list, test) => list.filter(test).length;
const T_ITEMS = total(rows, "items");

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261220);

for (let draw = 1; draw <= 100000; draw++) {
  const order = [...rows].sort((a, b) => a.handle.localeCompare(b.handle));
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const test = order.slice(0, 15);
  const balanced =
    count(test, (r) => r.top !== "tee") === 3 && // 3 of the 9 hoodie and sweatshirt pages
    count(test, (r) => r.shows > 0) === 3 && // 3 of the 9 pages with any showing
    [2, 3].includes(count(test, (r) => r.age === "before Oct 2026")) && // 2 or 3 of the 9 older pages
    count(test, (r) => r.age === "Nov-Dec 2026") === 2 && // 2 of the 7 newest pages
    total(test, "items") / T_ITEMS >= 0.26 && total(test, "items") / T_ITEMS <= 0.33 && // 26% to 33% of items
    total(test, "shows") >= 5 && total(test, "shows") <= 9; // 5 to 9 of the 23 showings
  if (!balanced) continue;
  const control = rows.filter((r) => !test.includes(r));
  console.log(`Draw ${draw}: test ${total(test, "items")} items, ${total(test, "shows")} showings; control ${total(control, "items")} items, ${total(control, "shows")} showings`);
  for (const handle of test.map((r) => r.handle).sort()) console.log(handle);
  break;
}
