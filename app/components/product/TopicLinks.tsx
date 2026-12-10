import Link from "next/link";
import type { TopicLink } from "@/app/lib/topic-links";

/*
 * Under a product: plain links to the shop's topic pages that list it (app/lib/topic-links.ts),
 * drawn on the server so search engines see them too. Nothing is drawn when there are none.
 */
export default function TopicLinks({ links }: { links: readonly TopicLink[] }) {
  if (links.length === 0) return null;
  return (
    <nav aria-labelledby="topic-links-title" className="mt-10 max-w-3xl border-t-2 border-dashed border-dark pt-6">
      <h2 id="topic-links-title" className="micro font-normal">
        Also listed in
      </h2>
      <ul className="mt-3 space-y-2 text-sm leading-relaxed">
        {links.map((link) => (
          <li key={link.href}>
            <Link href={link.href} className="underline decoration-2 underline-offset-4">
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
