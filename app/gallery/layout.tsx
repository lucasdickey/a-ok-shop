import type { ReactNode } from "react";
import { shareMetadata } from "@/app/lib/share";

/*
 * The gallery draws its pictures in the browser, so a search engine sees an almost empty page.
 * It stays out of search (and out of the sitemap) until it is drawn on the server.
 */
export const metadata = {
  ...shareMetadata({
    path: "/gallery",
    title: "Gallery · A-OK",
    description: "Pictures from the A-OK self-replicating art experiment.",
  }),
  robots: { index: false, follow: true },
};

export default function GalleryLayout({ children }: { children: ReactNode }) {
  return children;
}
