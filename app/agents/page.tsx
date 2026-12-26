import Link from "next/link";
import ChristmasOrderBy from "@/app/components/ChristmasOrderBy";
import {
  AGENT_PROMPT,
  AGENTS_DELIVERY_LINES,
  AGENTS_GUIDE_PATH,
  AGENTS_PAGE_DESCRIPTION,
  AGENTS_PAGE_PATH,
  AGENTS_PAGE_TITLE,
  AGENTS_SOURCE_TAG,
  agentsDeliveryLines,
  agentsShippingLine,
} from "@/app/lib/agents-page";
import { canadaSizesSentence } from "@/app/lib/agent-docs";
import { BUILDERS_PAGE_PATH } from "@/app/lib/agent-builders-page";
import { agentSetLine } from "@/app/lib/sets-server";
import { AGENTS_SHARE_IMAGE, shareMetadata } from "@/app/lib/share";
import AgentsPageTracker from "./AgentsPageTracker";
import CopyPrompt from "./CopyPrompt";

/*
 * "Send your agent": for people who use an AI assistant, a prompt to copy that has it shop here
 * for them, and plainly what it can and can't do. Text and rules: app/lib/agents-page.ts.
 */

export const metadata = shareMetadata({
  path: AGENTS_PAGE_PATH,
  title: AGENTS_PAGE_TITLE,
  description: AGENTS_PAGE_DESCRIPTION,
  image: AGENTS_SHARE_IMAGE,
});

const LINK = "underline underline-offset-2";

const CAN_DO = [
  "Read the whole shop: every product's price in US dollars, colors, sizes and pictures, from pages written for agents.",
  "Show you a few designs, and explain a joke if you ask.",
  "Check the total, shipping included, without opening anything.",
  "Open a checkout for exactly what you chose, and give you the link.",
  "In a browser that offers in-page tools for agents (WebMCP), fill the cart on the page itself.",
];

const YOUR_PART = [
  "You choose the color and size. The prompt tells your agent to ask rather than guess.",
  "You pay. Checkout is Stripe's page: you check the order and type your address and card there yourself. The prompt tells your agent you'll do that part.",
  "Nothing is ordered until you pay.",
];

export default function AgentsPage() {
  const lines = agentsDeliveryLines();
  const sets = agentSetLine();

  return (
    <AgentsPageTracker sourceTag={AGENTS_SOURCE_TAG}>
      <div className="px-5 py-10 sm:px-8 lg:px-[4vw] lg:py-16">
        <header className="mb-12 max-w-3xl">
          <p className="micro">A–OK / For AI agents</p>
          <h1 className="display-heading mt-4 text-[clamp(56px,8vw,112px)]">
            Your agent
            <br />
            <span className="text-primary">can shop here.</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed">
            This shop is written to be read by AI agents as well as people. Paste the prompt below into your AI
            assistant, and it can find a tee or hoodie, check your size and the total, and open a checkout for you.
          </p>
          <p className="mt-4 max-w-xl text-lg leading-relaxed">You still pay, on the checkout page.</p>
        </header>

        <section aria-labelledby="the-prompt" className="mb-16 max-w-3xl">
          <h2 id="the-prompt" className="display-heading border-y-2 border-dashed border-dark py-3 text-3xl md:text-4xl">
            The prompt
          </h2>
          <p className="mb-6 mt-4 leading-relaxed">
            It works with an assistant that can browse the web or call web services. One that can only read pages
            can still find designs and give you the product&apos;s page, where you check out yourself. Add what you
            like, if you want: a color, the kind of joke you&apos;d get, who it&apos;s for.
          </p>
          <CopyPrompt prompt={AGENT_PROMPT} />
        </section>

        <div className="mb-16 grid max-w-5xl grid-cols-1 gap-12 md:grid-cols-2">
          <section aria-labelledby="agent-can">
            <h2 id="agent-can" className="display-heading border-y-2 border-dashed border-dark py-3 text-3xl">
              What your agent can do
            </h2>
            <ul className="mt-4 list-disc space-y-3 pl-5 leading-relaxed">
              {CAN_DO.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="your-part">
            <h2 id="your-part" className="display-heading border-y-2 border-dashed border-dark py-3 text-3xl">
              Where you come in
            </h2>
            <ul className="mt-4 list-disc space-y-3 pl-5 leading-relaxed">
              {YOUR_PART.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
        </div>

        <section aria-labelledby="delivery" className="receipt-slip mb-16 max-w-3xl">
          <h2 id="delivery" className="micro border-b border-dashed border-dark pb-3">
            Delivery
          </h2>
          <ul className="mt-4 space-y-3 text-sm leading-relaxed">
            {AGENTS_DELIVERY_LINES.map((line) => (
              <li key={line}>{line}</li>
            ))}
            <li>
              {agentsShippingLine()}
              {canadaSizesSentence()}
            </li>
            {sets && <li>{sets}</li>}
            <li>
              Because each piece is made to order, there are no returns or exchanges, only a refund if it arrives damaged, misprinted or wrong (<Link href="/returns" className={LINK}>returns</Link>).
            </li>
          </ul>
          <ChristmasOrderBy placement="agents_page" lines={lines} className="mt-4" />
        </section>

        <section aria-labelledby="details" className="max-w-3xl text-sm leading-relaxed">
          <h2 id="details" className="micro">
            For the agent, or for you
          </h2>
          <p className="mt-3">
            The prompt points your agent to{" "}
            <a href={AGENTS_GUIDE_PATH} className={LINK}>
              a short guide written for it
            </a>
            . The whole shop for agents is in{" "}
            <a href="/llms.txt" className={LINK}>
              llms.txt
            </a>
            . Testing an agent of your own? The agent checkout and the in-browser checkout tool take{" "}
            <code>&quot;dry_run&quot;: true</code>, which returns the total and opens nothing. Building one?{" "}
            <Link href={BUILDERS_PAGE_PATH} className={LINK}>
              The page for developers
            </Link>{" "}
            has every address and a real test purchase.
          </p>
          <p className="mt-3">
            Rather shop yourself?{" "}
            <Link href="/products" className={LINK}>
              Everything is here
            </Link>
            .
          </p>
        </section>
      </div>
    </AgentsPageTracker>
  );
}
