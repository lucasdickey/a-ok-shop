'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ComponentProps, MouseEvent } from 'react';
import { productLinkHrefs } from '@/app/lib/product-link';

type ProductLinkProps = Omit<ComponentProps<typeof Link>, 'href' | 'color'> & {
  handle: string;
  /** The color the link shows, if any: a plain click opens the product page on it. */
  color?: string | null;
  /** A page's visit tag (?src=, app/lib/source-tag.ts), kept on both addresses. */
  sourceTag?: string;
};

/**
 * A link to a product page. The page writes the product's own address (app/lib/product-link.ts), so
 * search engines find one steady address per product; a plain click still opens the color the link
 * shows. A new tab or window (modifier keys, middle click) opens the address as written. The caller's
 * own onClick runs first, and can stop the color step with preventDefault.
 */
export default function ProductLink({ handle, color, sourceTag, onClick, ...rest }: ProductLinkProps) {
  const router = useRouter();
  const { href, clickHref } = productLinkHrefs(handle, color, sourceTag);
  const openShownColor = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || clickHref === href) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    router.push(clickHref);
  };
  return <Link {...rest} href={href} onClick={openShownColor} />;
}
