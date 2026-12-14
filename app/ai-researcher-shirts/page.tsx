import TopicPage from "@/app/components/TopicPage";
import { AI_RESEARCHER_SHIRTS, topicPageMetadata } from "@/app/lib/topic-pages";

/* The AI researcher shirts page: products, lines and questions live in app/lib/topic-pages.ts. */

export const metadata = topicPageMetadata(AI_RESEARCHER_SHIRTS);

export default function AiResearcherShirtsPage() {
  return <TopicPage page={AI_RESEARCHER_SHIRTS} />;
}
