'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ComponentProps, MouseEvent } from 'react';
import { productLinkHrefs } from '@/app/lib/product-link';

type ProductLinkProps = Omit<ComponentProps<typeof Link>, 'href' | 'color'> & {
  handle: string;
  /** The color the link shows, if any: a plain click opens the product page on it. */
  color?: string | null;
  /** The size the shopper picked beside the link, if any: a plain click opens the product page with it chosen. */
  size?: string | null;
};

/**
 * A link to a product page. The page writes the product's own address (app/lib/product-link.ts), so
 * search engines find one steady address per product, with no color, size or visit tag in it; a plain
 * click still opens the color the link shows, and the size picked beside it. A new tab or window (modifier keys, middle click) opens the address as written. The caller's
 * own onClick runs first, and can stop that step with preventDefault.
 */
export default function ProductLink({ handle, color, size, onClick, ...rest }: ProductLinkProps) {
  const router = useRouter();
  const { href, clickHref } = productLinkHrefs(handle, color, size);
  const openAsShown = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || clickHref === href) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    router.push(clickHref);
  };
  return <Link {...rest} href={href} onClick={openAsShown} />;
}
