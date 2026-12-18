import { buildNewsFeedXml, NEWS_FEED_HEADERS } from "@/app/lib/news-feed";

// /feed.xml: the news feed of new designs and Chaos Monkeys, for feed readers (app/lib/news-feed.ts).
// Its items come from files bundled with the site, so it is built once per deploy.
export const dynamic = "force-static";

export function GET() {
  return new Response(buildNewsFeedXml(), { headers: NEWS_FEED_HEADERS });
}
