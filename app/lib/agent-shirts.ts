import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { GIFT_GUIDE_GROUPS, sectionsFromGroups, type GiftGuideGroup, type GiftGuideSection } from "@/app/lib/gift-guide";

/*
 * AI agent shirts (/ai-agent-shirts): the shop's tees and hoodies about AI agents, for the people
 * who build them, and a few for those who feel the AGI. For people who search for "AI agent shirt".
 * Built like the gift guide and the LLM shirts page (app/lib/gift-guide.ts, app/lib/llm-shirts.ts):
 * only handles and plain lines live here, each product is read from the catalog, so prices stay
 * current, and a product taken off sale, or one with no delivery time on record, drops out.
 *
 * Product links carry the visit tag AGENT_SHIRTS_SOURCE_TAG (app/lib/source-tag.ts), so an order
 * that started here shows "Came from: agent-shirts" in the owner's order email.
 */

/** The visit tag on the page's product links. */
export const AGENT_SHIRTS_SOURCE_TAG = "agent-shirts";

/** The page's address, in the words people search for. */
export const AGENT_SHIRTS_PATH = "/ai-agent-shirts";

/** Search title and description (about 60 and 160 characters show in results). */
export const AGENT_SHIRTS_TITLE = "AI Agent Shirts: Tees and Hoodies for Agent Builders · A-OK";
export const AGENT_SHIRTS_DESCRIPTION =
  "Tees and hoodies about AI agents, for the people who build them: long runs, auto-compact, sandboxes, orchestrators, and some for those who feel the AGI.";

/** A gift guide line, word for word, so the two pages explain a product the same way. */
function giftGuideJoke(handle: string): string {
  const pick = GIFT_GUIDE_GROUPS.flatMap((group) => group.picks).find((p) => p.handle === handle);
  if (!pick) throw new Error(`${handle} is not in the gift guide`);
  return pick.joke;
}

export const AGENT_SHIRTS_GROUPS: readonly GiftGuideGroup[] = [
  {
    id: "while-it-works",
    title: "While the agent works",
    intro: "An agent is an AI program that carries out a task on its own, sometimes for hours. These are about the hours.",
    picks: [
      { handle: "a-ok-long-running-tee", joke: giftGuideJoke("a-ok-long-running-tee") },
      { handle: "a-ok-auto-compact-tee", joke: giftGuideJoke("a-ok-auto-compact-tee") },
      { handle: "a-ok-virtual-machine-tee", joke: giftGuideJoke("a-ok-virtual-machine-tee") },
      {
        handle: "a-ok-caps-lock-tee",
        joke: "Instructions for an agent fill up with IMPORTANT and NEVER, in capitals, in case it wasn't listening. No words on this one: apes in caps, among padlocks and caps lock keys.",
      },
    ],
  },
  {
    id: "many-at-once",
    title: "Many agents at once",
    intro: "One agent hands out the work and others carry it out, side by side. Mostly in step.",
    picks: [
      { handle: "a-ok-recursive-monk-tee", joke: giftGuideJoke("a-ok-recursive-monk-tee") },
      {
        handle: "a-ok-march-of-the-agents-tee",
        joke: "An orchestrator gives the orders and the other agents carry them out, no questions asked. A drum-led march of apes, every one in step.",
      },
      {
        handle: "a-ok-multithreaded-tee",
        joke: "Many agents at once means many threads, each on a core of its own. No ape on this one: red chips and network nodes, edge to edge, on sand.",
      },
      {
        handle: "a-ok-multithreaded-hoodie",
        joke: "The tee's chips and nodes, printed edge to edge on a hoodie, hood and pocket included. Still no ape.",
      },
    ],
  },
  {
    id: "feel-the-agi",
    title: "For those who feel the AGI",
    intro: "Some people who build agents think general intelligence is close. These are for them, and for the colleagues who aren't so sure.",
    picks: [
      { handle: "a-ok-singularity-tee", joke: giftGuideJoke("a-ok-singularity-tee") },
      {
        handle: "a-ok-scaled-up-tee",
        joke: "Scaling means a bigger model, trained on more. The ape triples in size; the cap stays exactly the same.",
      },
      {
        handle: "a-ok-embodied-tee",
        joke: "Embodied AI gives a model a body to act with. Here the robot's head is a glass dome, and the ape inside works the levers.",
      },
      { handle: "a-ok-paperclip-maximizer-hoodie", joke: giftGuideJoke("a-ok-paperclip-maximizer-hoodie") },
    ],
  },
];

/** The page as it stands in the catalog today: products on sale with a delivery time on record, in the page's order. */
export function agentShirtsSections(products: readonly SimpleProduct[] = getAllProducts()): GiftGuideSection[] {
  return sectionsFromGroups(AGENT_SHIRTS_GROUPS, products);
}
