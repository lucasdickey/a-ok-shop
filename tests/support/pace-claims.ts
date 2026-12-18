/*
 * A promise of a pace for new Chaos Monkeys apes: "a daily series", "new apes every week", "fresh
 * posters twice a week", "we add new designs regularly". The series is dated ape by ape and new ones
 * come when they come, so what the shop serves to people and to AI agents states no pace
 * (tests/agent-docs-no-pace.test.ts, tests/press.test.ts).
 *
 * A time word alone is no such promise. Shirts say "Worn daily" and "Water weekly" and come in a
 * "regular fit", one ape's own caption reads "SAVE OFTEN.", and the monthly deals have a page of their
 * own. So a sentence counts only when it has both a pace phrase and a word about the apes, the series,
 * drops or new designs.
 */

const UNIT =
  "day|night|morning|evening|afternoon|week|weekday|weeknight|weekend|fortnight|month|hour|" +
  "monday|tuesday|wednesday|thursday|friday|saturday|sunday";

const PACE = new RegExp(
  [
    // daily, weekly, monthly...
    String.raw`\b(?:daily|nightly|weekly|biweekly|bi-weekly|fortnightly|monthly|hourly)\b`,
    String.raw`\bmost (?:days|nights|mornings|evenings|weeks)\b`,
    // every week, each morning, every other day, every few days, every Friday
    String.raw`\b(?:every|each)(?: (?:other|single|few|couple of|two|three|four|five|six|seven|eight|nine|ten|fourteen|\d+))? (?:${UNIT})s?\b`,
    // twice a week, three times a month, once per day
    String.raw`\b(?:once|twice|thrice|(?:two|three|four|five|several|a few|many|\d+) times) (?:a|an|per|each|every) (?:${UNIT})\b`,
    // three new apes a week, one ape per day (not "in a week" or "within a day", which are spans of time)
    String.raw`(?<!\b(?:in|within|for|over|about|under|than|of|after) )\b(?:a|per) (?:day|night|week|month)\b`,
    // new apes on Fridays, on weekends
    String.raw`\bon (?:mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays|weekends|weekdays)\b`,
    // regularly, often, all the time, on a schedule
    String.raw`\b(?:regularly|frequently|often|constantly|continually|continuously|nonstop|non-stop|routinely|ever-growing)\b`,
    String.raw`\b(?:all the time|around the clock|round the clock|like clockwork)\b`,
    String.raw`\bon a (?:\w+ )?(?:schedule|cadence|rhythm|basis)\b`,
    // the series keeps growing, a steady stream of new apes
    String.raw`\bkeeps? (?:coming|growing|dropping|landing|arriving|going)\b`,
    String.raw`\b(?:steady|constant|regular|endless|never-ending|nonstop|non-stop) (?:stream|flow|supply|drip|run|series|drops?|releases?)\b`,
  ].join("|"),
  "i",
);

/**
 * Words about the apes, the series, drops or new designs. Not "ape" or "monkey" alone: a shirt's copy
 * names its own ape ("our ape", "a high-intensity ape hybrid") beside garment words like "a daily word
 * quota", while a pace claim is about apes arriving: "new apes", "an ape a day", "the series".
 */
const ABOUT_NEW_APES =
  /\b(?:apes|monkeys|chaos monkeys?|(?:an|one) (?:ape|monkey)|series|collection|gallery|drops?|dropped|dropping|designs?|posters?|artworks?|batch(?:es)?|releases?|released|new|fresh|latest|next|added|adds?|publish(?:ed|es|ing)?|posted)\b/i;

/** The sentences of served text: cut at each line break, where markdown starts a new item, and at each sentence end. */
export function sentences(text: string): string[] {
  return text.split(/\n|(?<=[.!?]["'”’)*_]*)\s+/).filter((sentence) => sentence.trim() !== "");
}

/**
 * The sentences in page source, where a sentence of JSX can wrap over several lines, around a link, with
 * a `{" "}` for a space: drop the tags with their attributes, keeping the words between them, cut at
 * statements and string ends, then into sentences as served text.
 */
export function sourceSentences(source: string): string[] {
  return source
    .replace(/\{" "\}/g, " ")
    .replace(/<\/?[A-Za-z][^<>]*>/g, " ")
    .split(/[;"`]/)
    .flatMap((part) => sentences(part.replace(/\s+/g, " ")));
}

function firstClaim(parts: string[]): string | null {
  return parts.find((sentence) => PACE.test(sentence) && ABOUT_NEW_APES.test(sentence))?.trim() ?? null;
}

/** The first sentence of served text that promises a pace for new apes, or null when none does. */
export function paceClaim(text: string): string | null {
  return firstClaim(sentences(text));
}

/** The same for a page's source (.tsx or .ts), whose words to people are strings and JSX text in it. */
export function paceClaimInSource(source: string): string | null {
  return firstClaim(sourceSentences(source));
}
