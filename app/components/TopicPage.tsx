import Link from "next/link";
import ChristmasOrderBy from "@/app/components/ChristmasOrderBy";
import TopicPageTracker from "@/app/components/TopicPageTracker";
import ChristmasLateNote from "@/app/gift-guide/ChristmasLateNote";
import GiftPickCard from "@/app/gift-guide/GiftPickCard";
import { toCardProduct } from "@/app/lib/card-product";
import { deliveryTime, europeAlsoLines } from "@/app/lib/delivery-time";
import { openEuropeCountries } from "@/app/lib/europe";
import { formatCents } from "@/app/lib/free-shipping";
import { itemListJsonLd, jsonLdText } from "@/app/lib/item-list";
import { faqJsonLd } from "@/app/lib/product-questions";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, SHIPPING_REGION } from "@/app/lib/shipping";
import { TOPIC_PAGES, topicPageQuestions, topicPageSections, type TopicPage as TopicPageSpec } from "@/app/lib/topic-pages";

/*
 * One topic page (app/lib/topic-pages.ts): its products in groups, each with one plain line on the
 * joke, the shopper's questions, and the shop's own delivery and shipping wording. Built like the LLM
 * shirts and gifts for data scientists pages, with the gift guide's cards and Add. Delivery wording
 * comes only from the shop's own delivery code and Christmas line; the page promises nothing they don't.
 * Search engines get the same two lists a shopper reads: the products (ItemList) and the questions
 * (FAQPage), word for word.
 */

/** The shop's other topic pages, for the line at the foot of the page. */
const OTHER_TOPICS: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/gift-guide", label: "gifts for people in AI" },
  { href: "/llm-shirts", label: "LLM shirts" },
  { href: "/ai-agent-shirts", label: "AI agent shirts" },
  { href: "/gifts-for-data-scientists", label: "gifts for data scientists" },
  ...TOPIC_PAGES.map((page) => ({ href: page.path, label: page.linkLabel })),
];

export default function TopicPage({ page }: { page: TopicPageSpec }) {
  const sections = topicPageSections(page);
  const questions = topicPageQuestions(page, sections);
  // The Christmas line reads every product on the page, as the cart reads its lines.
  const lines = sections.flatMap((section) => section.items.map((item) => ({ handle: item.product.handle })));
  const listed = sections.flatMap((section) => section.items.map((item) => item.product));
  const others = OTHER_TOPICS.filter((topic) => topic.href !== page.path);
  let position = 0;

  return (
    <TopicPageTracker sourceTag={page.sourceTag} event={page.viewedEvent}>
      <div className="px-5 py-10 sm:px-8 lg:px-[4vw] lg:py-16">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdText(itemListJsonLd(page.name, page.path, listed)) }}
        />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(faqJsonLd(questions)) }} />
        <header className="mb-12 max-w-3xl">
          <p className="micro">A–OK / {page.name}</p>
          <h1 className="display-heading mt-4 text-[clamp(56px,8vw,112px)]">
            {page.heading.lead} <span className="text-primary">{page.heading.accent}</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed">{page.intro}</p>
          <p className="mt-4 max-w-xl text-lg leading-relaxed">
            One line under each says what it&apos;s about. Everything is printed when you order.
          </p>
          <ChristmasOrderBy placement={page.placement} lines={lines} className="mt-6 max-w-xl" />
        </header>

        {sections.map((section) => (
          <section key={section.id} aria-labelledby={`group-${section.id}`} className="mb-16 sm:mb-6">
            <h2
              id={`group-${section.id}`}
              className="display-heading scroll-mt-24 border-y-2 border-dashed border-dark py-3 text-3xl md:text-4xl"
            >
              {section.title}
            </h2>
            <p className="mb-8 mt-4 max-w-2xl leading-relaxed">{section.intro}</p>
            <ul className="grid grid-cols-1 gap-x-6 gap-y-10 sm:grid-cols-2 sm:gap-y-0 lg:grid-cols-4">
              {section.items.map((item) => {
                const index = position++;
                return (
                  <li key={item.product.id} className="flex flex-col sm:row-span-6 sm:grid sm:grid-cols-1 sm:grid-rows-subgrid sm:pb-10">
                    {/* As on the gift guide: colour, size and Add on the card. No card is in a phone's
                        first screen, so none of their photos is fetched ahead of the page. */}
                    <GiftPickCard product={toCardProduct(item.product)} index={index} priority={false} sourceTag={page.sourceTag} />
                    <p className="mt-4 text-sm leading-relaxed">{item.joke}</p>
                    {item.shippingNote ? <p className="mt-2 text-xs text-dark-light">{item.shippingNote}</p> : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}

        <section aria-labelledby="questions" className="receipt-slip mb-10 max-w-3xl">
          <h2 id="questions" className="micro border-b border-dashed border-dark pb-3">
            Questions
          </h2>
          <dl className="mt-4 space-y-4 text-sm leading-relaxed">
            {questions.map((q) => (
              <div key={q.id}>
                <dt className="font-bold">{q.question}</dt>
                <dd className="mt-1">{q.answer}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section aria-labelledby="before-you-order" className="receipt-slip max-w-3xl">
          <h2 id="before-you-order" className="micro border-b border-dashed border-dark pb-3">
            Before you order
          </h2>
          <ul className="mt-4 space-y-3 text-sm leading-relaxed">
            <li>{deliveryTime()}</li>
            <li>
              Each piece is printed for your order, so sales are final (
              <Link href="/returns">returns</Link>).
            </li>
            <li>
              We ship to {SHIPPING_REGION}.{" "}
              {openEuropeCountries().length === 0
                ? "Any piece or color that ships to US addresses only is marked above."
                : "Any piece or color that doesn't ship to Canada is marked above."}{" "}
              Shipping is free from {formatCents(FREE_SHIPPING_THRESHOLD_CENTS)}, and a flat{" "}
              {formatCents(FLAT_SHIPPING_CENTS)} below that.{europeAlsoLines() ? ` ${europeAlsoLines()}` : ""}
            </li>
            {/* Only while the shop's Christmas line says an order may not arrive in time. */}
            <ChristmasLateNote lines={lines} />
            <li>
              More by topic:{" "}
              {others.map((topic, i) => (
                <span key={topic.href}>
                  {i > 0 ? ", " : null}
                  <Link href={topic.href}>{topic.label}</Link>
                </span>
              ))}
              , or <Link href="/products">the whole shop</Link>.
            </li>
          </ul>
        </section>
      </div>
    </TopicPageTracker>
  );
}
