import { chatGptPhoto } from "@/app/lib/chatgpt-feed";
import { buildGoogleFeedXml, googleFeedItems, googlePhotoLink, type GoogleFeedItem } from "@/app/lib/google-feed";

/*
 * The product feed for Microsoft Merchant Center (free listings in Bing's shopping results), served at
 * /api/feed/microsoft.xml. Linked from no page: the owner points a Microsoft Merchant Center store at it.
 *
 * It is Google's feed (app/lib/google-feed.ts), same items and same XML, with two differences Microsoft's
 * catalog file spec asks for (learn.microsoft.com, "About the Microsoft Merchant Center catalog file"):
 * - Photos: Microsoft takes bmp, gif, jpg, png or tiff, not WebP. Each WebP product photo is sent as its JPEG
 *   copy, the one the ChatGPT feed sends (chatGptPhoto); a PNG is sent as it is.
 * - identifier_exists: Microsoft's spec gives "TRUE or FALSE", so FALSE where Google's feed sends "no".
 * Availability stays "in_stock", Google's spelling, which Microsoft says it reads in Google-format feeds.
 */

export const MICROSOFT_FEED_PATH = "/api/feed/microsoft.xml";

/**
 * The address Microsoft's feed gives a photo: its JPEG copy where it is a WebP product photo, carrying the same
 * "?v=" Google's feed adds to a photo replaced under the same name (googlePhotoLink), so Microsoft fetches it anew too.
 */
export function microsoftPhotoLink(url: string): string {
  const version = googlePhotoLink(url).slice(url.length);
  return chatGptPhoto(url) + version;
}

/** Google's items with Microsoft's spelling of identifier_exists. */
export function microsoftFeedItems(items: readonly GoogleFeedItem[] = googleFeedItems()): GoogleFeedItem[] {
  return items.map((item) => ({ ...item, identifierExists: "FALSE" }));
}

/** The whole Microsoft feed: Google's RSS 2.0, with JPEG or PNG photos. */
export function buildMicrosoftFeedXml(items: readonly GoogleFeedItem[] = googleFeedItems()): string {
  return buildGoogleFeedXml(microsoftFeedItems(items), microsoftPhotoLink);
}
