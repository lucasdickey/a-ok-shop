import { AGENTS_PAGE_PATH } from "@/app/lib/agents-page";
import { christmasOrderByLine } from "@/app/lib/christmas-delivery";
import { deliveryTime } from "@/app/lib/delivery-time";
import { EUROPE, europeCountriesFor, europeShippingWords, openEuropeCountries, type EuropeCountry } from "@/app/lib/europe";
import { productShippingLine } from "@/app/lib/free-shipping";
import { DOWNLOAD_HELP_EMAIL, SHIPPING_COUNTRIES, regionName, type ShippingCountry } from "@/app/lib/shipping";
import { GARMENTS, type GarmentKey, type SizeChart } from "@/app/lib/size-charts";
import { isUsOnly, usOnlyColors, usOnlyPlace } from "@/app/lib/us-only";

/*
 * The product page's "Questions": short answers to what decides a purchase, each built from the code
 * that already says it elsewhere on the shop, so an answer changes when that code does:
 *   - When will it arrive?   delivery-time.ts, us-only.ts, europe.ts and the Christmas line
 *   - How does it fit?       the size chart (size-charts.ts); only where the garment is known
 *   - Who makes it?          the garment's maker and the labour group that lists it (MAKERS below);
 *                            only for makers on such a list
 *   - What does shipping cost? the rule checkout charges (shipping.ts, free-shipping.ts)
 *   - Can I return it?       the Return Policy page and the Terms: no returns or exchanges; a refund
 *                            for an item that arrives damaged, misprinted or wrong, on a photo
 *                            (days from returns.ts)
 *   - Can my AI agent buy it? what the agents page says: the agent opens checkout, the buyer pays
 * The same list feeds the page's FAQPage search markup (faqJsonLd), so what search engines read is
 * what the shopper sees. Nothing here is a new promise: a question with no answer on record is left out.
 */

export type ProductQuestion = {
  id: "arrive" | "fit" | "maker" | "shipping" | "returns" | "agent";
  question: string;
  answer: string;
  /** A page on the shop with more, shown under the answer. */
  link?: { href: string; label: string };
};

/** The independent labour groups whose lists MAKERS reads. */
export type LabourGroup = "Fair Labor Association" | "Fair Wear";

/**
 * Each labour group as the makers' lines in MAKERS word it: its name in a sentence, what it calls one member and
 * several, and what it does. tests/press.test.ts checks every listedBy is built from these words, so a line that
 * names several makers at once (the press page's Plain facts) says the same as each maker's own line.
 */
export const LABOUR_GROUPS: Readonly<Record<LabourGroup, { name: string; member: string; members: string; about: string }>> = {
  "Fair Labor Association": {
    name: "the Fair Labor Association",
    member: "a member company",
    members: "member companies",
    about: "an independent group that checks working conditions in its members' factories",
  },
  "Fair Wear": {
    name: "Fair Wear",
    member: "a member",
    members: "members",
    about: "an independent group that checks working conditions in the factories that make its members' clothes",
  },
};

/**
 * The maker of each garment the shop prints on, and the independent labour group that lists that
 * maker (read on the groups' and makers' own pages, 9 December 2026; Comfort Colors, for the cap, on the
 * Fair Labor Association's page for Gildan, which names it among Gildan's brands, 10 December 2026:
 * https://www.fairlabor.org/member/gildan-activewear-inc/). The Gildan 18000 crewneck is the same
 * maker as the Gildan 18500 hoodie. A garment missing here gets no "Who makes it?" answer: the
 * all-over prints (cut and sewn by the print partner) and the Cotton Heritage sweatshirt, whose maker
 * is on neither list.
 */
export const MAKERS: Readonly<
  Partial<
    Record<
      GarmentKey,
      {
        maker: string;
        listedBy: string;
        group: LabourGroup;
        /** The member company whose brand this maker is, when the group lists the maker under it. */
        brandOf?: string;
      }
    >
  >
> = {
  bc3001: {
    maker: "Bella + Canvas",
    group: "Fair Labor Association",
    listedBy: "a member company of the Fair Labor Association, an independent group that checks working conditions in its members' factories",
  },
  gildan18500: {
    maker: "Gildan",
    group: "Fair Labor Association",
    listedBy: "a member company of the Fair Labor Association, an independent group that checks working conditions in its members' factories",
  },
  gildan18000: {
    maker: "Gildan",
    group: "Fair Labor Association",
    listedBy: "a member company of the Fair Labor Association, an independent group that checks working conditions in its members' factories",
  },
  ccCap: {
    maker: "Comfort Colors",
    group: "Fair Labor Association",
    brandOf: "Gildan",
    listedBy:
      "a Gildan brand, and Gildan is a member company of the Fair Labor Association, an independent group that checks working conditions in its members' factories",
  },
  chaser: {
    maker: "Stanley/Stella",
    group: "Fair Wear",
    listedBy: "a member of Fair Wear, an independent group that checks working conditions in the factories that make its members' clothes",
  },
};

export type ProductQuestionsInput = {
  handle: string;
  /** The product's lowest price, in cents. */
  priceCents: number;
  /** The colors on sale, as the page lists them. */
  colors: readonly string[];
  /** A tee, hoodie or sweatshirt (sold in sizes). */
  isClothing: boolean;
  /** The garment it is printed on, or null when no record says (size-charts.ts garmentOf). */
  garment: GarmentKey | null;
  /** The size chart the page shows, or null. */
  sizeChart: SizeChart | null;
  /** Today, for the Christmas line. */
  now: Date;
  /** Open European countries; the shop's settings by default. */
  openEurope?: readonly EuropeCountry[];
  /** A download that ships nothing (shipsNothing in shipping.ts): no delivery date, shipping or returns answers. */
  download?: boolean;
  /**
   * A download sold through the shop's own checkout, whose file is handed over on the thank-you page
   * (isShopOnlyDownload in catalog.ts, app/lib/downloads.ts), rather than to AI agents like the sticker.
   */
  shopDownload?: boolean;
};

/**
 * A download's questions: how it arrives and how an agent buys it, as the purchase route sells it
 * (no shipping charged, no address needed). Nothing is printed, so the printed-goods answers on
 * delivery time, shipping and returns don't apply, and none is on record for a download.
 */
const DOWNLOAD_QUESTIONS: readonly ProductQuestion[] = [
  {
    id: "arrive",
    question: "How does it arrive?",
    answer: "As a download: nothing is printed, packed or shipped, so there is no shipping charge and no delivery date.",
  },
  {
    id: "agent",
    question: "Can my AI agent buy it?",
    answer:
      "Yes. An AI agent buys it with the machine-payment purchase (POST /api/mpp/purchase), paying with a Stripe shared payment token. Nothing ships, so no address is needed.",
  },
];

/**
 * The questions for a download sold through the shop's own checkout: how it arrives (a link on the
 * thank-you page and by email), that AI agents can't buy it (people in the US and Canada can), and that
 * it can't be returned but a file that won't download or open is fixed or refunded, as the Terms and
 * the Return Policy page say.
 */
const SHOP_DOWNLOAD_QUESTIONS: readonly ProductQuestion[] = [
  {
    id: "arrive",
    question: "How does it arrive?",
    answer:
      "As a download. Your link is on the page right after you pay, and in your email. Nothing is printed or shipped, so there's no shipping charge and nothing to wait for.",
  },
  {
    id: "agent",
    question: "Can my AI agent buy it?",
    answer:
      "Not through ChatGPT or an agent payment. An agent using this website can add it to your cart for you to pay for. It's sold to buyers in the US and Canada.",
  },
  {
    id: "returns",
    question: "Can I return it?",
    answer: `No. Downloads can't be returned. If the file won't download or open, email ${DOWNLOAD_HELP_EMAIL} and we'll send you a working copy, or refund it if we can't.`,
    link: { href: "/returns", label: "Return policy" },
  },
];

const capitalise = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** Where every color of this product can go, as the page says before a color is picked. */
function shipsTo(input: ProductQuestionsInput) {
  const open = input.openEurope ?? openEuropeCountries();
  const slow = usOnlyColors(input.handle, input.colors);
  const allUsOnly = isUsOnly(input.handle) || (slow.length > 0 && slow.length === input.colors.length);
  const home: ShippingCountry[] = allUsOnly ? ["US"] : [...SHIPPING_COUNTRIES];
  const europe = open.filter((country) =>
    (input.colors.length > 0 ? input.colors : [null]).every(
      (color) => europeCountriesFor(input.handle, color, [country]).length > 0
    )
  );
  return { open, slow: allUsOnly ? [] : slow, allUsOnly, home, europe };
}

function arriveAnswer(input: ProductQuestionsInput): string {
  const { open, slow, allUsOnly, home, europe } = shipsTo(input);
  const sentences = [deliveryTime(undefined, [...home, ...europe])];
  if (allUsOnly) {
    sentences.push(`We can't yet promise delivery to Canada within two weeks for this one, so it ships to ${usOnlyPlace(open)}.`);
  } else if (slow.length > 0) {
    sentences.push(
      `${slow.join(" and ")} ${slow.length > 1 ? "ship" : "ships"} to ${usOnlyPlace(open)}: we can't yet promise delivery to Canada within two weeks in ${slow.length > 1 ? "those colors" : "that color"}.`
    );
  }
  const christmas = christmasOrderByLine([{ handle: input.handle }], input.now, { countries: home });
  if (christmas) sentences.push(christmas);
  return sentences.join(" ");
}

function fitAnswer(chart: SizeChart): string {
  const measures = chart.rows.some((row) => row.sleeve) ? "chest, length and sleeve" : "chest and length";
  return [
    `${capitalise(chart.garment)}, ${chart.fit.charAt(0).toLowerCase()}${chart.fit.slice(1)}.`,
    ...(chart.sizeUp ? [chart.sizeUp] : []),
    `The size chart on this page gives the ${measures} of each size, in inches and centimetres.`,
    chart.tolerance,
  ].join(" ");
}

function makerAnswer(garment: GarmentKey): string | null {
  const maker = MAKERS[garment];
  if (!maker) return null;
  const { name, decoration = "printed" } = GARMENTS[garment];
  return `It's ${decoration} for your order on a ${name}. ${maker.maker} is ${maker.listedBy}.`;
}

/** The return rule, as the Return Policy page and the Terms state it. */
export const RETURNS_ANSWER =
  `No. It's printed for your order and we hold no stock, so a return has nowhere to go. If it arrives damaged or misprinted, or it's the wrong item, email a photo to returns@a-ok.ai and we'll refund it.`;

function shippingAnswer(input: ProductQuestionsInput): string {
  const { home, europe } = shipsTo(input);
  const line = productShippingLine(input.priceCents, europe.length > 0 ? regionName(home) : undefined);
  return [line, ...europe.map((country) => `${capitalise(EUROPE[country].name)}: shipping ${europeShippingWords(country)}.`)].join(" ");
}

/** The questions for one product, in the order the page shows them. */
export function productQuestions(input: ProductQuestionsInput): ProductQuestion[] {
  if (input.download) return input.shopDownload ? [...SHOP_DOWNLOAD_QUESTIONS] : [...DOWNLOAD_QUESTIONS];
  const questions: ProductQuestion[] = [{ id: "arrive", question: "When will it arrive?", answer: arriveAnswer(input) }];
  if (input.isClothing && input.sizeChart) {
    questions.push({ id: "fit", question: "How does it fit?", answer: fitAnswer(input.sizeChart) });
  }
  const maker = input.garment ? makerAnswer(input.garment) : null;
  if (maker) questions.push({ id: "maker", question: "Who makes it?", answer: maker });
  questions.push(
    { id: "shipping", question: "What does shipping cost?", answer: shippingAnswer(input) },
    {
      id: "returns",
      question: "Can I return it?",
      answer: RETURNS_ANSWER,
      link: { href: "/returns", label: "Return policy" },
    },
    {
      id: "agent",
      question: "Can my AI agent buy it?",
      answer:
        "Yes. An AI agent can find it, check the total and open checkout for you. You enter your address and pay there yourself.",
      link: { href: AGENTS_PAGE_PATH, label: "Send your AI agent" },
    }
  );
  return questions;
}

/** schema.org FAQPage markup for the same questions, word for word. Topic pages use it too (app/lib/topic-pages.ts). */
export function faqJsonLd(questions: readonly Pick<ProductQuestion, "question" | "answer">[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: questions.map((q) => ({
      "@type": "Question",
      name: q.question,
      acceptedAnswer: { "@type": "Answer", text: q.answer },
    })),
  };
}
