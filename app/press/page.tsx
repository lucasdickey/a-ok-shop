import Link from "next/link";
import NewsletterSignup from "@/app/components/NewsletterSignup";
import ProductCard from "@/app/components/product/ProductCard";
import { toCardProduct } from "@/app/lib/card-product";
import { europeAlsoSentence, openEuropeCountries } from "@/app/lib/europe";
import { fairMadeLine, fairMakersFact, listWords } from "@/app/lib/fair-made";
import { PRESS_DESCRIPTION, PRESS_PATH, PRESS_SOURCE_TAG, PRESS_TITLE, pressAiPhotoNote, pressMakers, pressPhotoLabel, pressSections } from "@/app/lib/press";
import { shareMetadata } from "@/app/lib/share";
import { SHIPPING_REGION } from "@/app/lib/shipping";
import { SITE_LEGAL_NAME } from "@/app/lib/site-jsonld";
import { WALLPAPERS_PATH, wallpapersOnSale } from "@/app/lib/wallpapers";
import PressTracker from "./PressTracker";

/*
 * The press page: what Apes On Keys is, the shirts to feature, photos writers may use, the free
 * wallpapers, plain facts and how to get in touch. Shirts, their lines and the makers: app/lib/press.ts.
 * Every fact is one the site already states (the shipping region, the maker record, the Return Policy
 * page, the wallpapers page's count and its personal-use line, the Terms' legal name, the footer's contact
 * lines). It gives no delivery time: the product pages and checkout say that, and keep it current.
 * Photos an image model made say so under their shirt and in their link's label (pressAiPhotoNote).
 * The share card is the site's own until one is drawn for this page.
 */

export const metadata = shareMetadata({
  path: PRESS_PATH,
  title: PRESS_TITLE,
  description: PRESS_DESCRIPTION,
});

export default function PressPage() {
  const sections = pressSections();
  const makers = pressMakers(sections);
  const fairMade = fairMadeLine();
  const makersFact = fairMakersFact();
  const wallpaperCount = wallpapersOnSale().length;
  let position = 0;

  return (
    <PressTracker sourceTag={PRESS_SOURCE_TAG}>
      <div className="px-5 py-10 sm:px-8 lg:px-[4vw] lg:py-16">
        <header className="mb-12 max-w-3xl">
          <p className="micro">A–OK / Press</p>
          <h1 className="display-heading mt-4 text-[clamp(56px,8vw,112px)]">
            For the <span className="text-primary">press.</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed">
            Apes On Keys makes tees and hoodies with jokes for people who build with AI. Its shop is A-OK. The
            jokes are about how AI works: tokens, context windows, hallucinations, agents. Most designs take one real
            idea from the field and have the ape live through it.
          </p>
          {fairMade && <p className="mt-4 max-w-xl text-lg leading-relaxed">{fairMade}</p>}
          <p className="mt-4 max-w-xl text-lg leading-relaxed">
            The ape is always the same character: a chimpanzee in a red-and-white A-OK cap and red headphones, a
            little overwhelmed by the future and doing his best. More apes are in the{" "}
            <Link href="/chaos-monkeys">Chaos Monkeys</Link> series, the shop&apos;s self-replicating art
            experiment: each is written and art-directed by one AI model, illustrated by another, and approved by
            a person before it ships. An AI model also picked most of the newest shirts. Made by people and models,
            joking about models.
          </p>
          <p className="mt-4 max-w-xl text-lg leading-relaxed">
            The shop is built to be read by AI agents as well as people. An agent can find a shirt and open
            checkout, and the person pays (<Link href="/agents">how that works</Link>).
          </p>
          {wallpaperCount > 0 && (
            <p className="mt-4 max-w-xl text-lg leading-relaxed">
              There are also <Link href={WALLPAPERS_PATH}>free wallpapers</Link> for phones and desktops:{" "}
              {wallpaperCount} designs, made from the same print files as the shirts and free for personal use. A
              reader can take one without buying anything.
            </p>
          )}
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
            <ul className="grid grid-cols-1 gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
              {section.items.map((item) => {
                const index = position++;
                const aiNote = pressAiPhotoNote(item.product);
                return (
                  <li key={item.product.id} className="flex flex-col">
                    <ProductCard
                      product={toCardProduct(item.product)}
                      index={index}
                      priority={false}
                    />
                    <p className="mt-4 text-sm leading-relaxed">{item.joke}</p>
                    {item.shippingNote ? <p className="mt-2 text-xs text-dark-light">{item.shippingNote}</p> : null}
                    <p className="mt-2 flex flex-wrap items-center gap-x-1 text-xs leading-relaxed">
                      <span className="mr-1">Full-size photos:</span>
                      {/* Each dot follows its own link, so a wrapped row starts with a number, not a dot.
                          Phones show no dots: their links are big, spaced tap boxes already. */}
                      {item.product.images.edges.map(({ node }, i, edges) => (
                        <span key={node.url} className="inline-flex items-center gap-x-1">
                          <a
                            href={node.url}
                            target="_blank"
                            rel="noopener"
                            aria-label={pressPhotoLabel(item.product, i)}
                            className="text-link inline-flex min-h-11 min-w-11 items-center justify-center sm:min-h-0 sm:min-w-0 sm:px-0.5"
                          >
                            {i + 1}
                          </a>
                          {i < edges.length - 1 ? (
                            <span aria-hidden="true" className="hidden sm:inline">
                              ·
                            </span>
                          ) : null}
                        </span>
                      ))}
                    </p>
                    {/* Body-text size and full ink, so a writer skimming the photos can't miss it. */}
                    {aiNote ? <p className="mt-2 text-sm font-semibold leading-relaxed text-dark">{aiNote}</p> : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}

        <div className="grid max-w-5xl grid-cols-1 gap-8 lg:grid-cols-2">
          <section aria-labelledby="photos" className="receipt-slip">
            <h2 id="photos" className="micro border-b border-dashed border-dark pb-3">
              Photos
            </h2>
            <ul className="mt-4 space-y-3 text-sm leading-relaxed">
              <li>The product photos on this page may be used for coverage of Apes On Keys.</li>
              <li>
                Some photos, people included, are made by an image model. Each says so under its shirt, and in its
                file. Please say so if you use one.
              </li>
              <li>
                The ape&apos;s face is the brand&apos;s logo:{" "}
                <a href="/images/a-ok-suprised.jpg" target="_blank" rel="noopener">
                  the A-OK badge
                </a>
                .
              </li>
              {/* Only this page's photos are cleared: product pages show some whose origin no record states. */}
              <li>
                Please use only the photos on this page. For any other photo, email{" "}
                <a href="mailto:info@a-ok.ai">info@a-ok.ai</a> first.
              </li>
            </ul>
          </section>

          <section aria-labelledby="facts" className="receipt-slip">
            <h2 id="facts" className="micro border-b border-dashed border-dark pb-3">
              Plain facts
            </h2>
            <ul className="mt-4 space-y-3 text-sm leading-relaxed">
              <li>Each piece is made to order: printed or embroidered by Printful, the shop&apos;s print partner, when it is ordered.</li>
              <li>
                The shop ships to {SHIPPING_REGION}.{" "}
                {openEuropeCountries().length === 0
                  ? "A few pieces ship to US addresses only; each product page says which."
                  : "A few pieces don't ship to Canada; each product page says which."}
                {europeAlsoSentence() ? ` ${europeAlsoSentence()}` : ""}
              </li>
              {makersFact ? (
                <li>
                  {makersFact}
                  {makers.length > 0 ? ` The shirts on this page are printed on ${listWords(makers.map(({ maker }) => maker))} garments.` : null}
                </li>
              ) : null}
              <li>
                Because each piece is made for its order, there are no returns or exchanges, only a refund if it arrives
                damaged, misprinted or wrong and the buyer emails a photo of it
                (<Link href="/returns">Return Policy</Link>).
              </li>
              <li>
                The shop is run by {SITE_LEGAL_NAME}, doing business as <span className="whitespace-nowrap">A-OK</span>{" "}
                (<Link href="/terms">Terms</Link>).
              </li>
            </ul>
          </section>

          <section aria-labelledby="contact" className="receipt-slip">
            <h2 id="contact" className="micro border-b border-dashed border-dark pb-3">
              Get in touch
            </h2>
            <ul className="mt-4 space-y-3 text-sm leading-relaxed">
              <li>
                Email <a href="mailto:info@a-ok.ai">info@a-ok.ai</a>, or find us on X at{" "}
                <a href="https://x.com/apesonkeys" target="_blank" rel="noopener">
                  @apesonkeys
                </a>
                .
              </li>
            </ul>
          </section>

          {/* The shop's own sign-up, for readers who came for the photos or the wallpapers, stored as source
              "press" (app/lib/newsletter.ts). */}
          <NewsletterSignup source="press" className="receipt-slip" />
        </div>
      </div>
    </PressTracker>
  );
}
