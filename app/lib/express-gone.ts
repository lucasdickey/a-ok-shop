import { expressFor } from "@/app/lib/delivery-time";
import { EUROPE, type EuropeCountry } from "@/app/lib/europe";
import { MONTHLY_DEAL_HANDLE } from "@/app/lib/monthly-deal";
import { isDownloadHandle } from "@/app/lib/shipping";
import { bareLineTitle, inWords } from "@/app/lib/us-only";

/**
 * Why a cart can't have Express: "No Express with the A-OK Cap, so this ships standard." Said beside the cart's
 * total to a shopper who had ticked it, and to anyone else where the choice would stand. It names each line that
 * expressFor turns down, the monthly deal as the deal, since a hoodie of the same name can go express; past two,
 * the first and how many more. An order to Europe can't go express whatever it holds. "" for a cart that can.
 */
export function expressGoneNote(
  lines: readonly { title: string; handle?: string | null; color?: string | null; size?: string | null }[],
  destination: EuropeCountry | null = null
): string {
  if (destination) return `No Express to ${EUROPE[destination].name}. Express goes to US addresses only.`;
  const stopping = lines.filter((line) => !isDownloadHandle(line.handle) && !expressFor([line.handle]));
  const names = Array.from(
    new Set(stopping.map((line) => (line.handle === MONTHLY_DEAL_HANDLE ? "monthly deal" : bareLineTitle(line.title, line.color, line.size))))
  ).map((name) => `the ${name}`);
  if (names.length === 0) return "";
  const named = names.length > 2 ? `${names[0]} and ${names.length - 1} more items` : inWords(names);
  return `No Express with ${named}, so this ships standard.`;
}
