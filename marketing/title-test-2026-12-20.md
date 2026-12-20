# Google title test, started 20 December 2026

**What changes.** In the Google feed only (`/api/feed/google.xml`), the titles of the items on 15 of the 51 product pages now open with the words buyers type, then the garment, then the design: "LLM Joke T-Shirt, Mixture of Experts Ape Lineup, Yellow" instead of "A-OK Mixture of Apes T-Shirt, Mixture of Experts Satire, Yellow". The other 36 pages keep their titles and are the control. Product pages, their names and headings, the brand attribute (still "A-OK") and every other feed field are unchanged. The colour stays at the end of each title, as before, and the size stays in its own field.

**Why.** Every title began with "A-OK", which nobody searches for and which Google reads as the everyday phrase "a ok". From 16 to 20 December Google showed only 23 of the 957 items, once each, with no clicks. The team's search study of 19 December found that the listings Google does name open with the joke or the buyer's topic words, not the brand (AI answers report, `marketing/google-ai-answers-2026-12-19.md` in the project files), and the free-listings report of the same day suggested trying the garment and buyer words before the design name, on part of the catalog only (free listings report, `reports/2026-12-19-google-free-listings.md` in the project files).

**How the new titles were written.** Each opens with topic words that are true of that design, taken from what buyers searched in the 19 December study ("LLM", "machine learning", "AI agent", "AI safety", "cloud computing", "software engineer") or from the design's own subject ("corporate humor" for the executive ape), then the garment word Google needs, then the design's name or picture. No hype words, no sizes, no other company's or model's names, and every title is 63 characters or fewer with its longest colour (the feed's tests hold all titles to 70). "Unisex" is left out: the study found it rare among the listings Google names, and the gender field already says unisex. The brand is left out of these 15 titles; Google still gets it from the brand field.

**How the 15 were chosen.** By a random draw with balance rules, not by hand, so that neither group starts ahead. The 51 pages were sorted by address and shuffled (a Fisher-Yates shuffle driven by the mulberry32 random generator, seeded with 20261220), the first 15 forming a draw; the first draw that met all of these rules, the 60th, was taken. The script that made the draw, with its inputs, is `marketing/title-test-2026-12-20-draw.mjs`, beside this file: `node title-test-2026-12-20-draw.mjs` prints draw 60 and these 15 pages. The rules:

- 3 of the 9 hoodie and sweatshirt pages (and so 12 of the 42 tee pages);
- 3 of the 9 pages that got any showing from 16 to 20 December;
- 2 or 3 of the 9 pages on sale before October 2026, and 2 of the 7 put on sale in November or December 2026;
- 26% to 33% of the feed's 957 items (15 of 51 pages is 29%);
- 5 to 9 of the 23 baseline showings.

## Baseline, 16 to about 12:10 UTC on 20 December

From the Merchant Center products report read on 19 and 20 December (in the project files: the analyst's table `reports/google-listings-showings-2026-12-16-to-20.csv` and report `reports/google-listings-2026-12-20.md`).

| Group | Pages | Items | Showings | Showings per 100 items | Pages with any showing | Clicks |
|---|---|---|---|---|---|---|
| Test (new titles) | 15 | 270 (28%) | 6 (26%) | 2.2 | 3 | 0 |
| Control (unchanged) | 36 | 687 (72%) | 17 (74%) | 2.5 | 6 | 0 |
| All | 51 | 957 | 23 | 2.4 | 9 | 0 |

The Deepfake design is split across the groups: its tee (4 baseline showings) is in the test and its hoodie (7, the most of any page) is a control.

### The 15 test pages

| Page | Kind | On sale since | Items | Showings 16-20 Dec | Title before (then ", <colour>") | Title after (then ", <colour>") |
|---|---|---|---|---|---|---|
| /products/a-ok-baby-ape-little-operator | Tee | 2026-10-01 | 11 | 0 | A-OK Little Operator Adult T-Shirt, Baby Ape Graphic | Tech Graphic Adult T-Shirt, Baby Ape Little Operator |
| /products/a-ok-deepfake-tee | Tee | 2026-10-21 | 28 | 4 | A-OK Deepfake T-Shirt, AI Satire Ape Graphic | Deepfake AI Joke T-Shirt, Ape Holding a Mask of Himself |
| /products/a-ok-drift-hoodie | Hoodie | 2026-10-16 | 20 | 0 | A-OK Drift Hoodie, Model Drift Ape | Machine Learning Joke Hoodie, Model Drift Ape |
| /products/a-ok-drift-tee | Tee | 2026-10-16 | 22 | 0 | A-OK Drift T-Shirt, Data Drift AI Satire | Machine Learning Joke T-Shirt, Data Drift Ape |
| /products/a-ok-for-america | Hoodie | 2025-11-13 | 10 | 0 | A-OK For America Hoodie, Executive Ape AI Satire | Corporate Humor Hoodie, Executive Ape in a Suit |
| /products/a-ok-insert-token-tee | Tee | 2026-10-07 | 29 | 0 | A-OK Insert Token T-Shirt, Pixel AI Satire | LLM Joke Pixel Art T-Shirt, Insert Token Ape |
| /products/a-ok-out-of-distribution-tee | Tee | 2026-10-14 | 22 | 0 | A-OK Out of Distribution T-Shirt, 8-Bit AI Satire | Machine Learning 8-Bit T-Shirt, Out of Distribution |
| /products/a-ok-recursive-monk-tee | Hoodie | 2025-05-05 | 5 | 1 | A-OK Recursive Monk Hoodie, Meditating Agent Apes | AI Agent Joke Hoodie, Recursive Monk Meditating Apes |
| /products/a-ok-refusal-tee | Tee | 2026-12-08 | 6 | 0 | A-OK Refusal T-Shirt, 8-Bit AI Guardrails | AI Safety Pixel Art T-Shirt, Refusal Shield Ape |
| /products/a-ok-resharded-tee | Tee | 2026-10-29 | 22 | 0 | A-OK Resharded T-Shirt, Ape Magic Cabinet AI Satire | Software Engineer Joke T-Shirt, Resharded Ape |
| /products/a-ok-serverless-tee | Tee | 2026-10-27 | 23 | 0 | A-OK Serverless T-Shirt, Exploded Cloud Ape Graphic | Cloud Computing Joke T-Shirt, Serverless Ape Diagram |
| /products/a-ok-sovereign-tee | Tee | 2026-11-12 | 16 | 0 | A-OK Sovereign T-Shirt, Sovereign AI Ape on a Server Rack | Sovereign AI T-Shirt, Crowned Ape on a Server Rack |
| /products/a-ok-transformer-unit-exploded-view-tee | Tee | 2026-10-01 | 6 | 0 | A-OK Transformer Unit T-Shirt, Exploded View Ape Diagram | AI Exploded View Diagram T-Shirt, Transformer Unit Ape |
| /products/a-ok-world-model-tee | Tee | 2026-10-15 | 28 | 0 | A-OK World Model T-Shirt for People Who Build AI | Generative AI Pixel Art T-Shirt, World Model Ape |
| /products/mixture-of-apes-finetuned-personalities-tee | Tee | 2025-05-15 | 22 | 1 | A-OK Mixture of Apes T-Shirt, Mixture of Experts Satire | LLM Joke T-Shirt, Mixture of Experts Ape Lineup |
| **Total: 15 pages** | 12 tees, 3 hoodies or sweatshirts | | **270** | **6** | | |

### The 36 control pages (titles unchanged)

| Page | Kind | On sale since | Items | Showings 16-20 Dec | Title before and after (then ", <colour>") |
|---|---|---|---|---|---|
| /products/1984-ape | Hoodie | 2024-12-31 | 15 | 0 | A-OK 2034 Prophecy Hoodie, AI Alignment Satire |
| /products/a-ok-ai-powered-tee | Tee | 2026-10-16 | 23 | 0 | A-OK AI-Powered T-Shirt, Ape Behind the Robot Mask |
| /products/a-ok-all-angles-tee | Tee | 2026-10-01 | 16 | 0 | A-OK All Angles T-Shirt, Ape Character Turnaround |
| /products/a-ok-auto-compact-tee | Tee | 2026-11-12 | 17 | 0 | A-OK Auto-Compact T-Shirt, Vacuum-Sealed Ape AI |
| /products/a-ok-blueprint-sweatshirt | Sweatshirt | 2026-10-06 | 5 | 0 | A-OK Blueprint Sweatshirt, Ape Engineering Drawing |
| /products/a-ok-deep-learning-tee | Tee | 2026-10-21 | 22 | 0 | A-OK Deep Learning T-Shirt, AI Satire Ape Graphic |
| /products/a-ok-deepfake-hoodie | Hoodie | 2026-10-21 | 25 | 7 | A-OK Deepfake Hoodie, AI Satire Ape Graphic |
| /products/a-ok-drag-and-drop-tee | Tee | 2026-10-21 | 12 | 0 | A-OK Drag and Drop T-Shirt, AI Satire |
| /products/a-ok-embodied-tee | Tee | 2026-11-11 | 12 | 0 | A-OK Embodied T-Shirt, Ape-Piloted Robot AI Satire |
| /products/a-ok-escape-key-hoodie | Hoodie | 2026-10-16 | 10 | 0 | A-OK Escape Key Hoodie, AI Satire |
| /products/a-ok-fine-tuning-tee | Tee | 2026-10-16 | 29 | 2 | A-OK Fine-Tuning T-Shirt, AI Satire Ape Service Diagram |
| /products/a-ok-flops-tee | Tee | 2026-10-21 | 28 | 0 | A-OK FLOPS T-Shirt, Graphics Card Skateboard Ape |
| /products/a-ok-full-pads-tee | Tee | 2026-11-12 | 22 | 0 | A-OK Full Pads T-Shirt, AI Safety Satire Skate Ape |
| /products/a-ok-inpainting-tee | Tee | 2026-10-29 | 22 | 0 | A-OK Inpainting T-Shirt, AI Satire Torn-Poster Ape |
| /products/a-ok-key-rotation-tee | Tee | 2026-11-11 | 28 | 0 | A-OK Key Rotation T-Shirt, Pixel Art Signing Key |
| /products/a-ok-knowledge-graph-tee | Tee | 2026-10-29 | 18 | 0 | A-OK Knowledge Graph T-Shirt, AI Satire Streetwear |
| /products/a-ok-local-minimum-tee | Tee | 2026-10-07 | 39 | 0 | A-OK Local Minimum T-Shirt, AI Satire Skate Bowl Graphic |
| /products/a-ok-long-context-tee | Tee | 2026-10-16 | 17 | 0 | A-OK Long Context T-Shirt for People Who Work With LLMs |
| /products/a-ok-long-running-tee | Tee | 2026-11-12 | 29 | 0 | A-OK Long-Running Agent T-Shirt for AI Engineers |
| /products/a-ok-march-of-the-agents-tee | Tee | 2025-05-05 | 16 | 0 | A-OK March of the Agents T-Shirt, Ape Drum Line Graphic |
| /products/a-ok-mechanical-tee | Tee | 2026-10-22 | 17 | 0 | A-OK Mechanical T-Shirt, Exploded Keyboard Switch Ape |
| /products/a-ok-neural-net-tee | Tee | 2026-10-21 | 10 | 0 | A-OK Neural Net T-Shirt, Fully Connected Hammock Ape |
| /products/a-ok-pinned-tee | Tee | 2026-10-21 | 28 | 0 | A-OK Pinned T-Shirt, Ape on a Safety Pin |
| /products/a-ok-runtime-tee | Tee | 2026-10-21 | 17 | 0 | A-OK Runtime T-Shirt, Wind-Up Ape AI Satire |
| /products/a-ok-scaled-up-tee | Tee | 2026-10-08 | 29 | 0 | A-OK Scaled Up T-Shirt, Pixel Ape Power-Up |
| /products/a-ok-sharded-tee | Tee | 2026-10-15 | 29 | 0 | A-OK Sharded T-Shirt, Model Sharding Ape Graphic |
| /products/a-ok-similarity-search-tee | Tee | 2026-10-27 | 16 | 0 | A-OK Similarity Search T-Shirt, AI Embeddings Ape |
| /products/a-ok-singularity-tee | Tee | 2026-10-29 | 22 | 3 | A-OK Singularity T-Shirt, AI Satire Ape Graphic |
| /products/a-ok-temperature-zero-tee | Tee | 2026-10-08 | 6 | 0 | A-OK Temperature 0.0 T-Shirt, AI Satire Streetwear |
| /products/a-ok-the-typewriter | Tee | 2024-12-09 | 17 | 0 | A-OK Hallucinated Keystrokes T-Shirt, Typewriter AI Satire |
| /products/a-ok-virtual-machine-tee | Tee | 2026-10-27 | 5 | 0 | A-OK Virtual Machine T-Shirt, AI Agent Recursion |
| /products/a-ok-voice-mode-tee | Tee | 2026-10-16 | 22 | 0 | A-OK Voice Mode T-Shirt, Ape Loudspeaker Cutaway |
| /products/ape-ocalypse-drip-dress-for-the-unknown | Hoodie | 2025-05-15 | 20 | 0 | A-OK Ape-ocalypse Drip Hoodie, Infinite Monkeys Satire |
| /products/hallucination-club-2026-edition | Tee | 2026-10-01 | 17 | 3 | A-OK Hallucination Club v1.0 T-Shirt, Agentic Era Edition |
| /products/hallucination-club-inference-error-edition | Tee | 2025-06-14 | 17 | 1 | A-OK Hallucination Club v0.0 T-Shirt, Inference Error |
| /products/same-vibes-but-more | Hoodie | 2025-04-26 | 10 | 1 | A-OK Day 2 Monkey Hoodie, Simplified Ape Icon |
| **Total: 36 pages** | 30 tees, 6 hoodies or sweatshirts | | **687** | **17** | |

## When to read

Google fetches the feed at 00:00 UTC each day. **Day 0 is the first 00:00 UTC fetch after the merge is deployed: 21 December 2026.** The change was merged on 20 December at 12:45 UTC (pull request #390) and live on the shop from 12:46 UTC. Merchant Center reports days in the account's own time zone and its counts lag a day or two, so take each read two days after its date, for the same range of days.

| Read | Date | Covers |
|---|---|---|
| 7-day read, which only reports | 30 December 2026 (Day 0 + 9 days) | 21 to 27 December |
| 14-day read, which decides | 6 January 2027 (Day 0 + 16 days) | 21 December 2026 to 3 January 2027 |

The two extra days on each read allow for Merchant Center's lag. The 14-day read lands before the paid ads planned for 19 to 31 January.

## How to read

1. In Merchant Center, read each item's free-listing showings and clicks for the window, as the 20 December read did, and add them up by page and then by group, using the two tables above. Count only these 51 pages: a product added during the test is in neither group.
2. **Compare the group totals, not single items.** At this volume most items get no showing at all. Report for each group: showings, showings per 100 items, pages with any showing, and clicks. Showings bunch on a few pages (the Deepfake hoodie, a control, had 7 of the 23), so also give the totals without the single busiest page: the one of the 51 with the most showings in the window, whichever group it is in, taken out of both groups' totals along with its items.
3. **Changed titles go back through Google's review.** Report how many of the 270 test items are approved on each read. If more than 27 (10%) sat in review or were turned down for more than two days, extend the window by those days, for both groups, before deciding.
4. If nothing changed, the test pages should get about 28% of all showings (their share of items; they had 26% in the baseline). The new titles have done better than chance only if their share is well above that. With a one-sided binomial test at 5%:

| Showings in all, both groups | The test pages need at least |
|---|---|
| 20 | 10 (50%) |
| 30 | 14 (47%) |
| 50 | 20 (40%) |
| 100 | 37 (37%) |

For any other total n, the threshold is `=BINOM.INV(n, 270/957, 0.95)+1` in a spreadsheet, which gives every row above.

**The new titles win only if the bar is met twice:** with all 51 pages, and again with the single busiest page left out of both groups. For the second, n is the showings left, and the expected share is the test group's items divided by all items, both without that page's items: for example, without the Deepfake hoodie it is `=BINOM.INV(n, 270/932, 0.95)+1`, and without a test page of 28 items `=BINOM.INV(n, 242/929, 0.95)+1`. If the bar is met with all 51 pages but not without the busiest one, one page's burst carried the result, and the test can't decide. The test is set for one decision, at 14 days: the 7-day read reports the numbers but doesn't end the test or decide it, since deciding on an early look makes a chance result likelier.

5. Fewer than 20 showings in all after 14 days means reach, not wording, is the limit, as the 19 December reports warned; then the test can't decide, and saying so is the result.
6. Don't change any of the 51 titles during the 14 days. Anything else that changes in the feed in that time should be noted beside the read, since it reaches both groups.

The 14-day read decides whether the buyer's-words form goes to every product or the 15 go back to the old form. Either way the table `TITLE_TEST` in `app/lib/google-feed.ts` then goes.

**What this test can't show.** Whether the titles bring buyers: with no clicks in the baseline, even a clear lift in showings may bring none in 14 days. The Microsoft feed reuses Google's titles, so it would carry the same 15 test titles once the owner's Microsoft store is live; it isn't today, and Bing's numbers aren't part of this test.
