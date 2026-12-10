import type { Metadata } from "next";
import { shareMetadata } from "@/app/lib/share";
import ConceptsGallery from "./ConceptsGallery";

// Design explorations, not a shop page: kept out of search.
export const metadata: Metadata = {
  ...shareMetadata({
    path: "/concepts",
    title: "Concept Gallery — A-OK",
    description:
      "Storefront design explorations for A-OK, including Club Receipt: Hallucination Club meets Receipt Machine.",
  }),
  robots: { index: false, follow: true },
};

export default function ConceptsPage() {
  return <ConceptsGallery />;
}
