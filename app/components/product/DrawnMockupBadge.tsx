import { needsDrawnMockupBadge } from '@/app/lib/drawn-mockup';

/**
 * A small red "Drawn mockup" badge at the photo's top right, on a card whose picture is a drawing with no stamp of its
 * own (app/lib/drawn-mockup.ts). Top right stays clear of the card's item number (bottom left on phones, top left from
 * sm) and of "Choose options" (bottom right from sm). Place it inside the photo's positioned box.
 */
export default function DrawnMockupBadge({ photo }: { photo?: { url: string; altText?: string | null } | null }) {
  if (!photo || !needsDrawnMockupBadge(photo)) return null;
  return (
    <span className="pointer-events-none absolute right-2 top-2 z-[1] bg-primary px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase leading-tight tracking-wide text-white sm:right-3 sm:top-3">
      Drawn mockup
    </span>
  );
}
