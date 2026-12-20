import { needsDrawnMockupBadge } from '@/app/lib/drawn-mockup';

const LOOK = 'bg-primary font-mono text-[10px] font-bold uppercase leading-tight tracking-wide text-white';

/**
 * A small red "Drawn mockup" badge on a picture that is a drawing with no stamp of its own (app/lib/drawn-mockup.ts).
 *
 * - `corner` (the default): at the photo's top right, for a card's photo. Top right stays clear of the card's item
 *   number (bottom left on phones, top left from sm) and of "Choose options" (bottom right from sm). Place it inside
 *   the photo's positioned box.
 * - `below`: under a thumbnail too small to hold it (the cart's 48-56px pictures), as wide as the thumbnail, its two
 *   words on two lines. Place it right after the thumbnail, in a column as wide as the thumbnail.
 */
export default function DrawnMockupBadge({
  photo,
  placement = 'corner',
}: {
  photo?: { url: string; altText?: string | null } | null;
  placement?: 'corner' | 'below';
}) {
  if (!photo || !needsDrawnMockupBadge(photo)) return null;
  if (placement === 'below') {
    return <span className={`mt-1 block px-0.5 py-0.5 text-center ${LOOK}`}>Drawn mockup</span>;
  }
  return (
    <span className={`pointer-events-none absolute right-2 top-2 z-[1] px-1.5 py-0.5 sm:right-3 sm:top-3 ${LOOK}`}>
      Drawn mockup
    </span>
  );
}
