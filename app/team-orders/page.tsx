import Link from "next/link";
import ChristmasOrderBy from "@/app/components/ChristmasOrderBy";
import ProductCard from "@/app/components/product/ProductCard";
import { toCardProduct } from "@/app/lib/card-product";
import { agentSetLine } from "@/app/lib/sets-server";
import { shareMetadata } from "@/app/lib/share";
import {
  TEAM_DELIVERY_LINES,
  TEAM_ORDER_LIMITS,
  TEAM_ORDER_STEPS,
  TEAM_ORDERS_DESCRIPTION,
  TEAM_ORDERS_PATH,
  TEAM_ORDERS_SOURCE_TAG,
  TEAM_ORDERS_TITLE,
  teamItems,
  teamShippingLine,
} from "@/app/lib/team-orders";
import TeamOrdersTracker from "./TeamOrdersTracker";

/*
 * Team orders: for someone buying shirts for a whole team. How the cart takes several designs and
 * sizes, and a few designs that come in many colors. Text and rules: app/lib/team-orders.ts. It
 * promises nothing the cart and checkout don't do.
 */

export const metadata = shareMetadata({
  path: TEAM_ORDERS_PATH,
  title: TEAM_ORDERS_TITLE,
  description: TEAM_ORDERS_DESCRIPTION,
});

const LINK = "underline underline-offset-2";

export default function TeamOrdersPage() {
  const items = teamItems();
  const sets = agentSetLine();
  // The Christmas line reads every product on the page, as the cart reads its lines.
  const lines = items.map((item) => ({ handle: item.product.handle }));

  return (
    <TeamOrdersTracker sourceTag={TEAM_ORDERS_SOURCE_TAG}>
      <div className="px-5 py-10 sm:px-8 lg:px-[4vw] lg:py-16">
        <header className="mb-12 max-w-3xl">
          <p className="micro">A–OK / Team orders</p>
          <h1 className="display-heading mt-4 text-[clamp(56px,8vw,112px)]">
            Shirts for
            <br />
            <span className="text-primary">the whole team.</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed">
            Ordering for a team, a lab or an offsite works like any order here: one cart, as many designs and sizes
            as you need, and one checkout.
          </p>
          <p className="mt-4 max-w-xl text-lg leading-relaxed">{TEAM_ORDER_LIMITS}</p>
          {sets && <p className="mt-4 max-w-xl text-lg leading-relaxed">{sets}</p>}
        </header>

        <section aria-labelledby="how-to-order" className="mb-16 max-w-3xl">
          <h2
            id="how-to-order"
            className="display-heading border-y-2 border-dashed border-dark py-3 text-3xl md:text-4xl"
          >
            How to order for a team
          </h2>
          <ol className="mt-4 list-decimal space-y-3 pl-5 leading-relaxed">
            {TEAM_ORDER_STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="mt-4 leading-relaxed">
            Sizes depend on the garment, and sometimes on the color. Each design below lists its own, and each
            product page shows only the sizes on sale in the color you pick.
          </p>
        </section>

        <section aria-labelledby="team-picks" className="mb-16">
          <h2
            id="team-picks"
            className="display-heading border-y-2 border-dashed border-dark py-3 text-3xl md:text-4xl"
          >
            A few that suit a team
          </h2>
          <p className="mb-8 mt-4 max-w-2xl leading-relaxed">
            Each comes in several colors, so people can wear the same design in a color of their own.
          </p>
          {/*
           * Each item takes two rows of the list's grid, the card and the text under it, so the cards in a
           * row end level, however many lines their names wrap to, and the text under them starts level.
           */}
          <ul className="grid grid-cols-1 gap-x-6 sm:grid-cols-2 lg:grid-cols-5">
            {items.map((item, index) => (
              <li key={item.product.id} className="row-span-2 grid grid-rows-subgrid gap-y-0">
                <ProductCard
                  product={toCardProduct(item.product)}
                  index={index}
                  // No card is in a phone's first screen, so none of their photos is fetched ahead of the page.
                  color={item.color}
                />
                <div className="mb-10 mt-4">
                  <p className="text-sm leading-relaxed">{item.joke}</p>
                  {item.sizes ? <p className="mt-2 text-xs text-dark-light">{item.sizes}</p> : null}
                  {item.shippingNote ? <p className="mt-1 text-xs text-dark-light">{item.shippingNote}</p> : null}
                </div>
              </li>
            ))}
          </ul>
          <p className="leading-relaxed">
            Or{" "}
            <Link href="/products" className={LINK}>
              see every design
            </Link>
            . Any of them can go in a team order.
          </p>
        </section>

        <section aria-labelledby="delivery" className="receipt-slip max-w-3xl">
          <h2 id="delivery" className="micro border-b border-dashed border-dark pb-3">
            Delivery and shipping
          </h2>
          <ul className="mt-4 space-y-3 text-sm leading-relaxed">
            {TEAM_DELIVERY_LINES.map((line) => (
              <li key={line}>{line}</li>
            ))}
            <li>{teamShippingLine()}</li>
            <li>
              Because each piece is made to order, there are no returns or exchanges, only a refund if it arrives damaged, misprinted or wrong (
              <Link href="/returns" className={LINK}>
                returns
              </Link>
              ).
            </li>
          </ul>
          <ChristmasOrderBy placement="team_orders" lines={lines} className="mt-4" />
        </section>
      </div>
    </TeamOrdersTracker>
  );
}
