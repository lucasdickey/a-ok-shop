import TopicPage from "@/app/components/TopicPage";
import { MACHINE_LEARNING_SHIRTS, topicPageMetadata } from "@/app/lib/topic-pages";

/* The machine learning shirts page: products, lines and questions live in app/lib/topic-pages.ts. */

export const metadata = topicPageMetadata(MACHINE_LEARNING_SHIRTS);

export default function MachineLearningShirtsPage() {
  return <TopicPage page={MACHINE_LEARNING_SHIRTS} />;
}
