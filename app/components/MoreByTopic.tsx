import Link from "next/link";
import { TOPIC_LINKS } from "@/app/lib/topic-pages";

/**
 * The "More by topic" line in a topic page's "Before you order" list: every other topic page
 * (TOPIC_LINKS in app/lib/topic-pages.ts), then the whole shop. `current` is the page's own address.
 */
export default function MoreByTopic({ current }: { current: string }) {
  const others = TOPIC_LINKS.filter((topic) => topic.href !== current);
  return (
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
  );
}
