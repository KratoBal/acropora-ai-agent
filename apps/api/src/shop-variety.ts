import { isSameProduct } from "./product-pack.js";
import { askedWordsIn } from "./product-search-earlier.js";
import type { ProductSearchOutcome } from "./product-search.js";
import { IN_SHOP } from "./shop-offers.js";

/**
 * WHAT A RECOMMENDATION IS CHOSEN FROM (card 99a83bee; Balázs, 2026-12-24: "egyébként csak a Min S-t ajánlja?"). Every pack is a hit of its own, so the ten hits of "Ajánlj egy
 * másik aminosav tápot korallokhoz." were six products, and the Fauna Marin AMIN stood thirteenth behind the second sizes of others. So more are asked for, and the model gets ten
 * PRODUCTS: only what can be ordered, one pack of each (the cheapest), those first whose NAME says what was asked (the search ranks by the descriptions too: "tengeri sót" had a
 * puffer fish before the salts), and among equals not a third of one maker before the others.
 */
export const HITS_TO_CHOOSE_FROM = 30;
const PRODUCTS_FOR_THE_MODEL = 10;
const OF_ONE_MAKER_FIRST = 2;

type Hit = { name?: unknown; brand?: unknown; inShop?: unknown; price?: { gross?: unknown } | null };
const nameOf = (hit: Hit): string => String(hit?.name ?? "");
/** The brand as the OS has it, or the name's first word. */
const makerOf = (hit: Hit): string => (typeof hit.brand === "string" && hit.brand.trim() !== "" ? hit.brand : (nameOf(hit).split(/\s+/)[0] ?? "")).trim().toLowerCase();
const costOf = (hit: Hit): number => (typeof hit.price?.gross === "number" ? hit.price.gross : Infinity);

export function varied(outcome: ProductSearchOutcome, question: string): ProductSearchOutcome {
  if (!outcome.ok) return outcome;
  const { hits } = outcome.result as { hits?: unknown };
  if (!Array.isArray(hits)) return outcome;
  const sold = (hits as Hit[]).filter((hit) => hit?.inShop !== IN_SHOP.unavailable);
  const products: Hit[] = [];
  // when nothing can be ordered, that is what the customer has to hear
  for (const hit of sold.length > 0 ? sold : (hits as Hit[])) {
    const at = products.findIndex((other) => isSameProduct(nameOf(other), nameOf(hit)));
    if (at < 0) products.push(hit);
    else if (costOf(hit) < costOf(products[at]!)) products[at] = hit;
  }
  const seen = new Map<string, number>();
  const placed = products.map((hit, index) => ({ hit, index, says: askedWordsIn(question, nameOf(hit)) })).sort((a, b) => b.says - a.says || a.index - b.index);
  const inTurn = placed.map(({ hit, says }, index) => {
    const key = `${says} ${makerOf(hit)}`;
    const already = seen.get(key) ?? 0;
    seen.set(key, already + 1);
    return { hit, says, index, waits: already >= OF_ONE_MAKER_FIRST ? 1 : 0 };
  });
  inTurn.sort((a, b) => b.says - a.says || a.waits - b.waits || a.index - b.index);
  return { ok: true, result: { ...(outcome.result as object), hits: inTurn.slice(0, PRODUCTS_FOR_THE_MODEL).map(({ hit }) => hit) } };
}
