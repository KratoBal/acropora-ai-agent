import { hasTellingWord, saysAnyOf } from "./product-name-words.js";
import { isSameProduct, lineName, lineOf } from "./product-pack.js";
import { askedWordsIn } from "./product-search-earlier.js";
import type { ProductSearchOutcome } from "./product-search.js";
import { IN_SHOP } from "./shop-offers.js";

/**
 * WHAT A RECOMMENDATION IS CHOSEN FROM (card 99a83bee; Balázs, 2026-12-24: "egyébként csak a Min S-t ajánlja?"). Every pack is a hit of its own, so the ten hits of "Ajánlj egy
 * másik aminosav tápot korallokhoz." were six products, and the Fauna Marin AMIN stood thirteenth behind the second sizes of others. So more are asked for, and the model gets ten
 * PRODUCTS: only what can be ordered (or what the question names), one pack of each (the cheapest), those first whose NAME says what was asked (the search ranks by the descriptions too: "tengeri sót" had a
 * puffer fish before the salts), and among equals not a third of one maker before the others.
 */
export const HITS_TO_CHOOSE_FROM = 30;
const PRODUCTS_FOR_THE_MODEL = 10;
const OF_ONE_MAKER_FIRST = 2;
/** More than any question has words. */
const NAMED_FIRST = 1_000;

type Hit = { name?: unknown; brand?: unknown; inShop?: unknown; price?: { gross?: unknown } | null };
const nameOf = (hit: Hit): string => String(hit?.name ?? "");
/** The brand as the OS has it, or the name's first word. */
const makerOf = (hit: Hit): string => (typeof hit.brand === "string" && hit.brand.trim() !== "" ? hit.brand : (nameOf(hit).split(/\s+/)[0] ?? "")).trim().toLowerCase();
/**
 * WHAT THE QUESTION NAMES IS NEVER LEFT OUT (barracuda on #189): "Milyen a Tunze Nanostream 6045?" asks for no choice, and with the 6045 out of stock the model answered from the data of
 * the 6025. Named by every word (two at least) of its name before the dash, and then it stands first; or by a word that tells it, which "Nanostream" does for the 6025 too.
 */
const howNamed = (question: string, name: string): 0 | 1 | 2 => {
  const [asked, own] = [lineOf(question), [...lineOf(lineName(name.split(/\s+[-–]\s*/)[0]!))]];
  if (own.length >= 2 && own.every((word) => asked.has(word))) return 2;
  return hasTellingWord(name) && saysAnyOf(question, [name]) ? 1 : 0;
};
/** At a lower price because it expires soon: not what we recommend while there is another. */
const expiresSoon = (hit: Hit): boolean => /k[oö]zeli lej[aá]rat/i.test(nameOf(hit));
const canBeOrdered = (hit: Hit): boolean => hit?.inShop !== IN_SHOP.unavailable;
/** The one that can be ordered, then the one that does not expire, then the cheaper: a named product keeps its sold-out packs, and the cheapest of them hid the one we can sell (barracuda on #189). */
const isBetterPack = (one: Hit, other: Hit): boolean =>
  canBeOrdered(one) !== canBeOrdered(other) ? canBeOrdered(one) : (expiresSoon(one) === expiresSoon(other) ? costOf(one) < costOf(other) : expiresSoon(other));
const costOf = (hit: Hit): number => (typeof hit.price?.gross === "number" ? hit.price.gross : Infinity);

export function varied(outcome: ProductSearchOutcome, question: string): ProductSearchOutcome {
  if (!outcome.ok) return outcome;
  const { hits } = outcome.result as { hits?: unknown };
  if (!Array.isArray(hits)) return outcome;
  const sold = (hits as Hit[]).filter((hit) => canBeOrdered(hit) || howNamed(question, nameOf(hit)) > 0);
  const products: Hit[] = [];
  // when nothing can be ordered, that is what the customer has to hear
  for (const hit of sold.length > 0 ? sold : (hits as Hit[])) {
    const at = products.findIndex((other) => isSameProduct(nameOf(other), nameOf(hit)));
    if (at < 0) products.push(hit);
    else if (isBetterPack(hit, products[at]!)) products[at] = hit;
  }
  const seen = new Map<string, number>();
  const placed = products.map((hit, index) => ({ hit, index, says: askedWordsIn(question, nameOf(hit)) + howNamed(question, nameOf(hit)) * NAMED_FIRST })).sort((a, b) => b.says - a.says || a.index - b.index);
  const inTurn = placed.map(({ hit, says }, index) => {
    const key = `${says} ${makerOf(hit)}`;
    const already = seen.get(key) ?? 0;
    seen.set(key, already + 1);
    return { hit, says, index, waits: already >= OF_ONE_MAKER_FIRST ? 1 : 0 };
  });
  inTurn.sort((a, b) => b.says - a.says || a.waits - b.waits || a.index - b.index);
  return { ok: true, result: { ...(outcome.result as object), hits: inTurn.slice(0, PRODUCTS_FOR_THE_MODEL).map(({ hit }) => hit) } };
}
