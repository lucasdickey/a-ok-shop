import type { ReactNode } from "react";
import GiftPickCard from "@/app/gift-guide/GiftPickCard";
import { toCardProduct } from "@/app/lib/card-product";
import type { GiftGuideSection } from "@/app/lib/gift-guide";

/*
 * The products of the gift guide and the topic pages, in their groups: a heading and a line for each
 * group, then its cards, each with colour, size and Add, the line on its joke and its shipping note.
 *
 * On phones, a page's words about itself (about) follow the first product, so that the first screen
 * shows that product; from sm they sit under the page's heading. The page draws them there in a
 * "hidden sm:block" box and hands the same words here, so they are written once and shown, and read
 * out by a screen reader, in one place at any width.
 */
export default function ProductGroups({
  sections,
  sourceTag,
  about,
}: {
  sections: readonly GiftGuideSection[];
  /** The page's visit tag, kept on an add. */
  sourceTag: string;
  about: ReactNode;
}) {
  let position = 0;

  return sections.map((section) => (
    <section key={section.id} aria-labelledby={`group-${section.id}`} className="mb-16 sm:mb-6">
      <h2
        id={`group-${section.id}`}
        className="display-heading scroll-mt-24 border-y-2 border-dashed border-dark py-2 text-3xl sm:py-3 md:text-4xl"
      >
        {section.title}
      </h2>
      <p className="mb-5 mt-3 max-w-2xl leading-relaxed sm:mb-8 sm:mt-4">{section.intro}</p>
      <ul className="grid grid-cols-1 gap-x-6 gap-y-10 sm:grid-cols-2 sm:gap-y-0 lg:grid-cols-4">
        {section.items.map((item) => {
          const index = position++;
          return (
            <li key={item.product.id} className="flex flex-col sm:row-span-6 sm:grid sm:grid-cols-1 sm:grid-rows-subgrid sm:pb-10">
              {/* Only the first card is in a phone's first screen, so only its photo is fetched ahead of the page. */}
              <GiftPickCard
                product={toCardProduct(item.product)}
                index={index}
                priority={index === 0}
                sourceTag={sourceTag}
              />
              <p className="mt-4 text-sm leading-relaxed">{item.joke}</p>
              {item.shippingNote ? <p className="mt-2 text-xs text-dark-light">{item.shippingNote}</p> : null}
              {index === 0 ? <div className="mt-10 sm:hidden">{about}</div> : null}
            </li>
          );
        })}
      </ul>
    </section>
  ));
}
