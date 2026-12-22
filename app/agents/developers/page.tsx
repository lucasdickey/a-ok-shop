import Link from "next/link";
import {
  ACP_CHECKOUT_URL,
  ADDRESSES,
  BUILDERS_PAGE_DESCRIPTION,
  BUILDERS_PAGE_PATH,
  BUILDERS_PAGE_TITLE,
  CHALLENGE_HEADER_EXCERPT,
  CHECKED_LIVE,
  CHECKED_LOCALLY,
  NOT_SEEN_YET,
  PURCHASE_URL,
  TERMINAL_TRY,
  challengeBodyExcerpt,
  curlPost,
  dryRunExcerpt,
  testItem,
  testOrder,
} from "@/app/lib/agent-builders-page";
import { machinePaymentSetLine } from "@/app/lib/sets-server";
import { shareMetadata } from "@/app/lib/share";

/*
 * For developers who build AI shopping agents: how this shop takes agent orders, where everything
 * is, and the $0.50 sticker as a real test purchase. Words, requests and checks:
 * app/lib/agent-builders-page.ts.
 */

export const metadata = shareMetadata({
  path: BUILDERS_PAGE_PATH,
  title: BUILDERS_PAGE_TITLE,
  description: BUILDERS_PAGE_DESCRIPTION,
});

const LINK = "underline underline-offset-2";
const H2 = "display-heading border-y-2 border-dashed border-dark py-3 text-3xl md:text-4xl";
const CODE_BLOCK = "mt-3 overflow-x-auto border-2 border-dark bg-white p-4 font-mono text-xs leading-relaxed";

function Code({ children }: { children: string }) {
  return <pre className={CODE_BLOCK}>{children}</pre>;
}

const json = (value: unknown) => JSON.stringify(value, null, 2);

export default function AgentBuildersPage() {
  const item = testItem();
  const setLine = machinePaymentSetLine();

  return (
    <div className="px-5 py-10 sm:px-8 lg:px-[4vw] lg:py-16">
      <header className="mb-12 max-w-3xl">
        <p className="micro">
          A–OK / <Link href="/agents">For AI agents</Link> / For people building them
        </p>
        <h1 className="display-heading mt-4 text-[clamp(44px,6vw,88px)]">
          A real store to test
          <br />
          <span className="text-primary">agent checkout against.</span>
        </h1>
        <p className="mt-6 max-w-xl text-lg leading-relaxed">
          A-OK is a small print-on-demand clothing shop. It takes orders from AI agents through two HTTP routes, each
          described in OpenAPI. If you build a shopping agent and want a live merchant rather than a mock, you can
          point it here.
        </p>
        <p className="mt-4 max-w-xl text-lg leading-relaxed">
          The smallest real purchase is the {item.title}, {item.price}, sold to agents only.
        </p>
        <p className="mt-4 max-w-xl text-lg leading-relaxed">
          Try: <code>{TERMINAL_TRY}</code> for the whole catalog as plain text.
        </p>
      </header>

      <section aria-labelledby="two-routes" className="mb-16 max-w-5xl">
        <h2 id="two-routes" className={H2}>
          Two ways to order
        </h2>
        <div className="mt-6 grid grid-cols-1 gap-10 md:grid-cols-2">
          <div>
            <h3 className="micro">Machine payment (HTTP 402)</h3>
            <p className="mt-2 break-all font-mono text-xs">POST {PURCHASE_URL}</p>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed">
              <li>
                Send the order with no <code>Authorization</code> header. The answer is <code>402 Payment Required</code>{" "}
                with a <code>WWW-Authenticate: Payment</code> payment request (method <code>stripe</code>, intent{" "}
                <code>charge</code>) and a problem+json body.
              </li>
              <li>
                Pay it with a Stripe shared payment token and send the same order again with{" "}
                <code>Authorization: Payment …</code>. The answer is <code>200</code> with the order and a{" "}
                <code>Payment-Receipt</code> header.
              </li>
              {setLine && <li>{setLine}</li>}
              <li>
                Described in{" "}
                <a href="/openapi.json" className={LINK}>
                  /openapi.json
                </a>
                ; products in{" "}
                <a href="/api/mpp/products" className={LINK}>
                  /api/mpp/products
                </a>
                .
              </li>
            </ul>
          </div>
          <div>
            <h3 className="micro">Hosted checkout (ACP draft)</h3>
            <p className="mt-2 break-all font-mono text-xs">POST {ACP_CHECKOUT_URL}</p>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed">
              <li>
                Send a cart. The answer is a Stripe Checkout link, where a person enters the address and pays. For an
                agent that shops for someone.
              </li>
              <li>
                This is the shop&apos;s own draft shape: one POST that returns a hosted Stripe page. It is not the
                published ACP checkout-sessions and delegated-payment flow.
              </li>
              <li>
                Described in{" "}
                <a href="/.well-known/openapi.json" className={LINK}>
                  /.well-known/openapi.json
                </a>
                ; manifest at{" "}
                <a href="/.well-known/acp.json" className={LINK}>
                  /.well-known/acp.json
                </a>
                .
              </li>
            </ul>
          </div>
        </div>
      </section>

      <section aria-labelledby="test-purchase" className="mb-16 max-w-3xl">
        <h2 id="test-purchase" className={H2}>
          The test purchase
        </h2>
        <p className="mt-4 leading-relaxed">
          The {item.title} is a download: nothing is printed or shipped, so there is no address and no shipping
          charge. At {item.price} it is the smallest card payment Stripe takes. It is sold only through the machine
          payment; the cart and the hosted checkout refuse it.
        </p>

        <h3 className="micro mt-8">1. Price it without paying</h3>
        <Code>{curlPost(PURCHASE_URL, testOrder(true))}</Code>
        <p className="mt-3 text-sm leading-relaxed">The answer (shortened). Nothing is charged, saved or emailed:</p>
        <Code>{`HTTP/1.1 200 OK\n\n${json(dryRunExcerpt())}`}</Code>

        <h3 className="micro mt-8">2. Get the payment request</h3>
        <p className="mt-3 text-sm leading-relaxed">The same order without the dry run:</p>
        <Code>{curlPost(PURCHASE_URL, testOrder(false))}</Code>
        <p className="mt-3 text-sm leading-relaxed">The answer (shortened):</p>
        <Code>{`HTTP/1.1 402 Payment Required\nContent-Type: application/problem+json\n${CHALLENGE_HEADER_EXCERPT}\n\n${json(
          challengeBodyExcerpt()
        )}`}</Code>
        <p className="mt-3 text-sm leading-relaxed">
          A POST with an empty body gets the same kind of payment request, for one sticker, which is handy for a
          listing check.
        </p>

        <h3 className="micro mt-8">3. Pay</h3>
        <p className="mt-3 text-sm leading-relaxed">
          Your payment client gets a Stripe shared payment token for the amount in the payment request, then sends the
          same order again with <code>Authorization: Payment</code> and a base64url JSON credential:{" "}
          <code>{'{"challenge": <the payment request, or at least its id>, "payload": {"spt": "spt_…"}}'}</code>. The
          answer is <code>200</code> with the order, a <code>Payment-Receipt</code> header and the download link in{" "}
          <code>downloads</code>. Sending the same paid order again charges nothing new.
        </p>
        <p className="mt-3 text-sm leading-relaxed">
          This step is a real payment: {item.price} is charged to the card behind the token. There are no test cards
          here. To test without paying, use the dry run.
        </p>
      </section>

      <section aria-labelledby="no-paying" className="mb-16 max-w-3xl">
        <h2 id="no-paying" className={H2}>
          Testing without paying
        </h2>
        <ul className="mt-4 list-disc space-y-3 pl-5 leading-relaxed">
          <li>
            Both routes take <code>&quot;dry_run&quot;: true</code> in the body. It returns the line items, subtotal,
            shipping, total and the countries the order can ship to, and opens or charges nothing.
          </li>
          <li>
            On the machine payment, a dry run with an <code>Authorization: Payment</code> header also checks the
            credential&apos;s form without using it.
          </li>
          <li>
            Both routes refuse a field they don&apos;t read, and name it, rather than ignore it. A guessed test flag
            such as <code>test_mode</code> gets a <code>400</code> and is never charged.
          </li>
          <li>
            A refused order comes back as JSON with an <code>error</code> message that says what was wrong.
          </li>
          <li>Clothing ships to the US and Canada only.</li>
        </ul>
      </section>

      <section aria-labelledby="addresses" className="mb-16 max-w-3xl">
        <h2 id="addresses" className={H2}>
          Addresses
        </h2>
        <ul className="mt-4 space-y-3 text-sm leading-relaxed">
          {ADDRESSES.map(({ path, what }) => (
            <li key={path}>
              <a href={path} className={`${LINK} font-mono`}>
                {path}
              </a>
              <span className="ml-2">{what}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="checked" className="receipt-slip mb-16 max-w-3xl">
        <h2 id="checked" className="micro border-b border-dashed border-dark pb-3">
          What has been checked, and what hasn&apos;t
        </h2>
        <ul className="mt-4 space-y-3 text-sm leading-relaxed">
          <li>{CHECKED_LIVE}</li>
          <li>{CHECKED_LOCALLY}</li>
          <li>
            {NOT_SEEN_YET}{" "}
            <Link href="/contact" className={LINK}>
              Contact
            </Link>
            .
          </li>
        </ul>
      </section>

      <p className="max-w-3xl text-sm leading-relaxed">
        Sending your own assistant to shop for you instead?{" "}
        <Link href="/agents" className={LINK}>
          Start here
        </Link>
        .
      </p>
    </div>
  );
}
