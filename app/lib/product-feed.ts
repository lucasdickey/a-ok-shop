/**
 * Product Feed Generator for OpenAI Commerce
 *
 * Transforms local JSON catalog into OpenAI Product Feed Spec compliant format
 * See: https://developers.openai.com/commerce/specs/feed
 *
 * Lists only fair-made products (listedForAgents in app/lib/fair-made.ts): the owner's rule is no
 * merchandise from sweatshops. The others stay on sale with their own pages.
 */

import { aiMadeImages, type AiMadeImage } from './ai-photo';
import { getAllProducts } from './catalog';
import { listedForAgents } from './fair-made';
import { absoluteUrl, SITE_URL } from './site';

export interface ProductFeedItem {
  // Required: Basic Product Data
  id: string;
  title: string;
  description: string;
  link: string;
  image_link: string;

  // Required: Pricing
  price: string;
  availability: 'in_stock' | 'out_of_stock' | 'preorder';

  // Required: Merchant Info
  brand: string;
  seller_name: string;
  seller_url: string;
  seller_privacy_policy: string;
  seller_tos: string;

  // Required: Returns
  return_policy: string;
  return_window: number;

  // Required: Control Flags
  enable_search: boolean;
  enable_checkout: boolean;

  // Optional
  additional_image_link?: string;
  /** Which of the item's pictures an image model made, each with what its product page says under it. Not a field of OpenAI's. */
  ai_made_images?: AiMadeImage[];
  item_group_id?: string;
  color?: string;
  size?: string;
  popularity_score?: number;
  product_review_count?: number;
  product_review_rating?: number;
}

/**
 * Generate OpenAI-compliant product feed from local JSON catalog
 */
export async function generateProductFeed(): Promise<ProductFeedItem[]> {
  const products = listedForAgents(getAllProducts());
  const baseUrl = SITE_URL;

  const feed: ProductFeedItem[] = [];

  for (const product of products) {
    // Get the first variant for pricing
    const firstVariant = product.variants.edges[0]?.node;
    if (!firstVariant) continue;

    const price = parseFloat(firstVariant.price.amount);

    // Get product image URL
    const imageUrl = product.images.edges[0]?.node.url || '';
    const fullImageUrl = imageUrl.startsWith('http')
      ? imageUrl
      : `${baseUrl}${imageUrl}`;

    // Get additional images
    const additionalImages = product.images.edges
      .slice(1, 10) // Max 10 additional images
      // A photo the product shows twice (whole, then a close-up of the same file) is one link here.
      .filter(({ node }, i) => product.images.edges.findIndex((other) => other.node.url === node.url) === i + 1)
      .map((edge) => {
        const url = edge.node.url;
        return url.startsWith('http') ? url : `${baseUrl}${url}`;
      })
      .join(',');

    // This feed gives no picture's description, so it says itself which of those above are AI-made.
    const aiMade = aiMadeImages(product.images.edges.slice(0, 10).map(({ node }) => ({ ...node, url: absoluteUrl(node.url) })));

    feed.push({
      id: product.handle, // Use handle as the product ID for the feed
      title: product.title,
      description: stripHtml(product.descriptionHtml || product.description || ''),
      link: `${baseUrl}/products/${product.handle}`,
      image_link: fullImageUrl,
      additional_image_link: additionalImages || undefined,
      ai_made_images: aiMade,
      price: `${price.toFixed(2)} USD`,
      availability: product.availableForSale ? 'in_stock' : 'out_of_stock',
      brand: 'A-OK Shop',
      seller_name: 'A-OK Shop',
      seller_url: baseUrl,
      seller_privacy_policy: `${baseUrl}/privacy`,
      seller_tos: `${baseUrl}/terms`,
      return_policy: `${baseUrl}/returns`,
      return_window: 0, // No returns: each item is printed to order (a damaged, misprinted or wrong item is refunded on a photo)
      enable_search: true,
      enable_checkout: false, // Shoppers buy on the product page; there is no in-chat checkout.
      item_group_id: product.id, // Group variants under their product id
    });
  }

  return feed;
}

/**
 * Strip HTML tags from product description
 */
function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, '').trim();
}
