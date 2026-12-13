/*
 * Most product descriptions end their opening copy with a bold sign-off ("Deterministic output.
 * Same ape. A-OK.") right above the bullet list of print, garment and colour details. With no heading
 * between them, Google's AI answers quoted that list as a passage starting at "A-OK." and titled the
 * source card "A". A heading that names the product, placed just before the list, gives that passage a
 * proper title. It is for screen readers and crawlers only (sr-only), so the page looks the same.
 */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Puts a heading naming the product before the first bullet list of its description, if it has one. */
export function withDetailsHeading(html: string, productTitle: string): string {
  const title = productTitle.trim();
  if (!title) return html;
  const list = html.search(/<ul[\s>]/i);
  if (list === -1) return html;
  const heading = `<h4 class="sr-only">${escapeHtml(title)}: the details</h4>`;
  return html.slice(0, list) + heading + html.slice(list);
}
