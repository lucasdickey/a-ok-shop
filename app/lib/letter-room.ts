/**
 * Marks a page whose letters are enlarged but whose screen isn't.
 *
 * A phone enlarges a page in one of two ways. Page zoom enlarges everything, so the screen counts as smaller and
 * media queries see it. But many Android apps' own browsers enlarge only the letters: the screen keeps its size in
 * points, no media query notices, and the cart's pinned foot grew taller than the cart. A larger letter size chosen
 * in a browser's settings does much the same.
 *
 * So the letters are measured once, and <html data-room> says what they leave: "short", "snug" and "narrow", as many
 * as fit, or nothing. Tailwind's shallow:, snug: and narrow: (tailwind.config.js) read it beside their media query,
 * which draws the line at the same sizes; only shallow: starts a little sooner by page zoom, which leaves the cart
 * less room than larger letters do. At the usual letter size nothing is marked.
 *
 * It happens in a script at the top of the page's body (app/layout.tsx), before anything shows: marked only once the
 * page's code was at work, the header changed its height in front of the shopper. The script marks the page again when
 * the phone is turned, and whenever the page is shown, as Back can bring back one that slept through a turn. If React
 * ever has to draw the whole page afresh it clears <html>, so SiteChrome marks it once more as it starts. Plain ES5, as
 * it runs before any polyfill.
 *
 * An address with nothing behind it, such as a removed shirt's, comes from the server as an empty page that React fills
 * in the browser, and a browser never runs a script that React draws. There SiteChrome runs it, before anything shows.
 */
export const SHORT_BELOW = 481;
export const SNUG_BELOW = 320;
export const NARROW_BELOW = 270;
/** What counts as short when narrow: there the cart's lines stack, so the full cart needs a taller screen. */
export const NARROW_SHORT_BELOW = 641;

declare global {
  interface Window {
    /** Marks <html> with the room there is now; does nothing at the usual letter size. Missing until the script has run. */
    markLetterRoom?: () => void;
  }
}

// Phones and browsers round a little; less than 5% is not a choice anybody made.
export const LETTER_ROOM_SCRIPT = `(function () {
  var root = document.documentElement;
  var probe = document.createElement("span");
  probe.textContent = "A";
  probe.style.cssText = "position:absolute;top:0;visibility:hidden;font-size:10rem;line-height:1";
  document.body.appendChild(probe);
  var scale = probe.getBoundingClientRect().height / 160;
  document.body.removeChild(probe);
  window.markLetterRoom = function () {};
  if (!(scale >= 1.05)) return;
  function mark() {
    var width = root.clientWidth / scale;
    var height = root.clientHeight / scale;
    var room = [];
    if (height < (width < ${NARROW_BELOW} ? ${NARROW_SHORT_BELOW} : ${SHORT_BELOW})) room.push("short");
    if (width < ${SNUG_BELOW}) room.push("snug");
    if (width < ${NARROW_BELOW}) room.push("narrow");
    root.setAttribute("data-room", room.join(" "));
  }
  mark();
  window.addEventListener("resize", mark);
  window.addEventListener("pageshow", mark);
  window.markLetterRoom = mark;
})();`;

/** Marks the page again, or for the first time where the browser never ran the script above. */
export function markLetterRoom(): void {
  if (window.markLetterRoom) return window.markLetterRoom();
  const script = document.createElement("script");
  script.textContent = LETTER_ROOM_SCRIPT;
  document.head.append(script);
  script.remove();
}
