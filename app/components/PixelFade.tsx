/*
 * A faint 8-bit halftone behind a box, fading in toward the bottom right (app/lib/pixel-fade.ts).
 * One shared image file, stretched to the box, so a page of cards fetches it once.
 *
 * Place it as the first child of a `relative isolate` box; it sits behind the content
 * and never takes clicks.
 */
export default function PixelFade() {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 -z-10 bg-[url('/images/pixel-fade.svg')] bg-[length:100%_100%] bg-no-repeat opacity-20"
    />
  );
}
