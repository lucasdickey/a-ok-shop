/*
 * Which product pictures an image model made, and how the shop says so. The catalog marks one in its alt text, and
 * everything that says it reads it from here: the product pages, the press page (app/lib/press.ts), and the pages and
 * product data for AI agents. The same pictures carry IPTC's mark for AI-made pictures in their files, which
 * tests/press.test.ts and tests/misread-page-facts.test.ts check this against.
 */

type Photo = { altText?: string | null };

/** A made-up person wears it: the design tool's model photos, which the catalog describes this way (all-over prints: "… on a model"). */
const ON_AI_PERSON = /, (worn by a model|[^,]* on a model)$/;

/** The garment on its own, with no person: made with AI, the print laid on it. The words may be followed by what the print shows. */
const ON_ITS_OWN = /, on its own(:|$)/;

/** Whether the picture shows a person an image model made up. */
export const showsAiPerson = (photo: Photo): boolean => ON_AI_PERSON.test(photo.altText ?? "");

/**
 * Whether an image model made this photo, read from the catalog's own description of it: a made-up person wearing the
 * garment, or the garment on its own.
 */
export function isAiMadePhoto(photo: Photo): boolean {
  return showsAiPerson(photo) || ON_ITS_OWN.test(photo.altText ?? "");
}

/**
 * What a product page says under a photo an image model made, or null for any other. Not "made by an image model"
 * there: right after the caption's "worn by a model", readers stopped at the second "model". Only a picture with a
 * person in it says the person isn't real.
 */
export function aiPhotoCaption(photo: Photo): string | null {
  if (!isAiMadePhoto(photo)) return null;
  return showsAiPerson(photo) ? "AI-made picture. The person isn't real." : "AI-made picture.";
}

/** One picture an image model made, by its address as the list around it gives it, and what its product page says under it. */
export type AiMadeImage = { image: string; note: string };

/**
 * A product's AI-made pictures, for the lists of products that AI agents read (`ai_made_images` in the JSON feed and
 * the three catalogs): each picture once, even when the product shows it twice, and undefined when it has none, so the
 * JSON leaves the field out.
 */
export function aiMadeImages(pictures: ReadonlyArray<Photo & { url: string }>): AiMadeImage[] | undefined {
  const notes = new Map<string, string>();
  for (const picture of pictures) {
    const note = aiPhotoCaption(picture);
    if (note) notes.set(picture.url, note);
  }
  return notes.size > 0 ? Array.from(notes, ([image, note]) => ({ image, note })) : undefined;
}

/**
 * The same rule in words, for an AI agent that reads a picture's description on our plain-text pages or in our product
 * data, so it can tell the person it shows the picture to. It says nothing about any other picture.
 * tests/agent-ai-pictures.test.ts applies these words to every picture on sale and compares them with aiPhotoCaption.
 */
export const AI_PHOTO_RULE = `When a product picture's description (its alt text) says "on its own", it's an "${aiPhotoCaption({
  altText: "Tee, on its own",
})}" When it ends "worn by a model" or "on a model", it's an "${aiPhotoCaption({
  altText: "Tee, worn by a model",
})}" Pass that on when you show it.`;
