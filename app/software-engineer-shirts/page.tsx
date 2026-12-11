import TopicPage from "@/app/components/TopicPage";
import { SOFTWARE_ENGINEER_SHIRTS, topicPageMetadata } from "@/app/lib/topic-pages";

/* The software engineer shirts page: products, lines and questions live in app/lib/topic-pages.ts. */

export const metadata = topicPageMetadata(SOFTWARE_ENGINEER_SHIRTS);

export default function SoftwareEngineerShirtsPage() {
  return <TopicPage page={SOFTWARE_ENGINEER_SHIRTS} />;
}
