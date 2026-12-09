/*
 * The faint 8-bit halftone behind a product card's label (app/components/PixelFade.tsx): tiny 1.5px
 * dots on a 2px grid whose number grows steadily from none (the top-left third is clear) to every grid
 * spot at the bottom right, where they nearly merge. The dots are placed by ordered dithering: a 4×4
 * pattern decides which spots fill in first, so each step of the fade adds dots evenly instead of
 * making them darker.
 *
 * It is one static file, public/images/pixel-fade.svg, drawn at the size of the box it fills (it has
 * no size of its own), so the browser fetches it once for every card. Drawn inline it was about 9 KB
 * of markup per card, 180 KB on the gift guide. This builds the file; a test checks it matches.
 */

// 4×4 Bayer matrix: the order in which the 16 spots of each 8px tile fill in.
const ORDER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];
const LEVELS = 16;
const CELL = 2; // px between dot centers
const DOT = 1.5; // px dot size: at the dense end the dots nearly merge
const INK = "#22221E"; // the shop's ink (tailwind `dark`); the card dims it to 20%

export const PIXEL_FADE_PATH = "/images/pixel-fade.svg";

export function pixelFadeSvg(): string {
  let defs = "";
  let layers = "";
  for (let level = 0; level < LEVELS; level++) {
    const [row, col] = ORDER.flatMap((cells, r) => cells.map((value, c) => [value, r, c] as const))
      .filter(([value]) => value === level)
      .map(([, r, c]) => [r, c])[0];
    // Where along the top-left → bottom-right diagonal this level's dots start appearing. The first
    // third stays clear, so the dots gather in the bottom-right corner, away from the text top left.
    const start = 0.33 + (0.67 * (level + 0.5)) / LEVELS;
    defs +=
      `<pattern id="p${level}" width="${CELL * 4}" height="${CELL * 4}" patternUnits="userSpaceOnUse">` +
      `<rect x="${col * CELL}" y="${row * CELL}" width="${DOT}" height="${DOT}" fill="${INK}"/></pattern>` +
      `<linearGradient id="g${level}" x1="0" y1="0" x2="1" y2="1">` +
      `<stop offset="${start}" stop-color="#000"/><stop offset="${start}" stop-color="#fff"/></linearGradient>` +
      `<mask id="m${level}"><rect width="100%" height="100%" fill="url(#g${level})"/></mask>`;
    layers += `<rect width="100%" height="100%" fill="url(#p${level})" mask="url(#m${level})"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges"><defs>${defs}</defs>${layers}</svg>\n`;
}
