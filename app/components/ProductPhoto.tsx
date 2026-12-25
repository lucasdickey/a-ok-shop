'use client';

import Image, { type ImageProps } from 'next/image';
import { photoCopyWidths, productPhotoLoader } from '@/app/lib/product-photo';

/*
 * next/image for a product photo. The shop's own photos with phone-sized copies (app/lib/product-photo.ts)
 * are sent at the size the screen needs; other photos of ours are sent as they are, as before, and
 * remote ones go through Next's resizer, as before. A client component, so server pages can use it too.
 */
export default function ProductPhoto(props: Omit<ImageProps, 'loader' | 'unoptimized' | 'src'> & { src: string }) {
  const { src, alt, ...given } = props;
  // Next.js no longer sets this for a priority picture by itself.
  const rest = { ...given, fetchPriority: given.priority ? ('high' as const) : undefined };
  if (photoCopyWidths(src).length > 0) return <Image src={src} alt={alt} {...rest} loader={productPhotoLoader} />;
  return <Image src={src} alt={alt} {...rest} unoptimized={!src.startsWith('http')} />;
}
