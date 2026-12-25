/**
 * Marks a page whose letters are enlarged but whose screen isn't.
 *
 * A phone enlarges a page in one of two ways. Page zoom enlarges everything, so the screen counts as smaller and
 * media queries see it. But many Android apps' own browsers enlarge only the letters: the screen keeps its size in
 * points, no media query notices, and the cart's pinned foot grew taller than the cart. A larger letter size chosen
 * in a browser's settings does much the same.
 *
 * So the letters are measured once, as the page starts to work, and <html data-room> says what they leave: "short",
 * "snug" and "narrow", as many as fit, or nothing. Tailwind's shallow:, snug: and narrow: (tailwind.config.js) read it
 * beside their media query, which draws the line at the same sizes; only shallow: starts a little sooner by page zoom,
 * which leaves the cart less room than larger letters do. At the usual letter size nothing is marked.
 */
export const SHORT_BELOW = 481;
export const SNUG_BELOW = 320;
export const NARROW_BELOW = 270;

/** How short of room a screen is, once its size is counted in letters `scale` times as large as usual. */
export function roomLeft(width: number, height: number, scale: number): string {
  // Phones and browsers round a little; less than 5% is not a choice anybody made.
  if (scale < 1.05) return "";
  const w = width / scale;
  return [height / scale < SHORT_BELOW && "short", w < SNUG_BELOW && "snug", w < NARROW_BELOW && "narrow"].filter(Boolean).join(" ");
}

/** How many times as large as usual this browser draws letters. */
function letterScale(): number {
  const probe = document.createElement("span");
  probe.textContent = "A";
  probe.style.cssText = "position:absolute;top:0;visibility:hidden;font-size:10rem;line-height:1";
  document.body.append(probe);
  const { height } = probe.getBoundingClientRect();
  probe.remove();
  return height / 160;
}

/** Marks the page, and again whenever the screen turns or changes size. Returns what stops that, for useEffect. */
export function markLetterRoom(): (() => void) | undefined {
  const scale = letterScale();
  const root = document.documentElement;
  if (!roomLeft(0, 0, scale)) return undefined;
  const mark = () => {
    root.dataset.room = roomLeft(root.clientWidth, root.clientHeight, scale);
  };
  mark();
  window.addEventListener("resize", mark);
  return () => window.removeEventListener("resize", mark);
}
