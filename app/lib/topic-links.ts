import { AGENT_SHIRTS_PATH, agentShirtsSections } from "@/app/lib/agent-shirts";
import { AGENTS_PAGE_PATH } from "@/app/lib/agents-page";
import { getAllProducts, isShopOnlyDownload, type SimpleProduct } from "@/app/lib/catalog";
import { DATA_SCIENTISTS_PATH, dataScientistsSections } from "@/app/lib/data-scientist-gifts";
import { GIFT_GUIDE_PATH, giftGuideSections, type GiftGuideSection } from "@/app/lib/gift-guide";
import { LLM_SHIRTS_PATH, llmShirtsSections } from "@/app/lib/llm-shirts";
import { TOPIC_PAGES, topicPageSections } from "@/app/lib/topic-pages";

/*
 * The shop's topic pages a product is on, for a short block of plain links on its product page
 * (app/components/product/TopicLinks.tsx). Each page's own list decides: the gift guide's groups,
 * the LLM shirts page's, the AI agent shirts page's, the gifts for data scientists page's and the
 * machine learning, AI researcher and software engineer shirts pages' (app/lib/topic-pages.ts), read
 * as those pages read them today, so a
 * product they drop (off sale, no delivery time on record) loses its link too. A product gets no
 * link to a page it isn't on.
 *
 * "Send your agent" (/agents) lists no products of its own: it sends an AI agent to the whole shop,
 * where every product on sale can be found and bought. So every product on sale links to it, but for a
 * download sold in the shop's own cart only (the Desk Kit, isShopOnlyDownload), which no agent route sells.
 * Its label says only what the agent does there: it can open a checkout, and the person pays.
 *
 * The links carry no visit tag: they lead from a product to a list, not to checkout.
 *
 * Each link names its page in the words of the page's own heading ("LLM joke t-shirts", "Software
 * engineer t-shirts"), then the group: a search engine reads a link's words as what the page it
 * leads to is about.
 */

export type TopicLink = { href: string; label: string };

/** The agent page link's words: the agent finds and opens checkout; the buyer still pays (app/agents/page.tsx). */
export const AGENTS_LINK_LABEL = "Shop with your AI agent: it can open checkout, you pay";

/** The group of `sections` that holds `handle`, if any. */
function groupOf(sections: readonly GiftGuideSection[], handle: string): GiftGuideSection | undefined {
  return sections.find((section) => section.items.some((item) => item.product.handle === handle));
}

/** Links to the topic pages that list the product, each to the group it sits in, in a fixed order. */
export function topicLinksFor(handle: string, products: readonly SimpleProduct[] = getAllProducts()): TopicLink[] {
  const links: TopicLink[] = [];
  const pages = [
    { path: AGENT_SHIRTS_PATH, name: "AI agent t-shirts", sections: agentShirtsSections(products) },
    { path: LLM_SHIRTS_PATH, name: "LLM joke t-shirts", sections: llmShirtsSections(products) },
    { path: DATA_SCIENTISTS_PATH, name: "Gifts for data scientists", sections: dataScientistsSections(products) },
    ...TOPIC_PAGES.map((page) => ({
      path: page.path,
      // The heading without its full stop: "Machine learning t-shirts".
      name: `${page.heading.lead} ${page.heading.accent.replace(/\.$/, "")}`,
      sections: topicPageSections(page, products),
    })),
    { path: GIFT_GUIDE_PATH, name: "Gift guide", sections: giftGuideSections(products) },
  ];
  for (const page of pages) {
    const group = groupOf(page.sections, handle);
    if (group) links.push({ href: `${page.path}#group-${group.id}`, label: `${page.name}: ${group.title}` });
  }
  if (products.some((product) => product.handle === handle) && !isShopOnlyDownload(handle)) {
    links.push({ href: AGENTS_PAGE_PATH, label: AGENTS_LINK_LABEL });
  }
  return links;
}
