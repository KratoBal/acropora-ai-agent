import { classifyProductContext } from "./product-context.js";
import { searchProducts, type ProductSearchOutcome } from "./product-search.js";

/**
 * THE QUESTION THAT FOLLOWS A QUESTION (card c5c07674; acrobot 80108). "És kb. mennyi lehet az ára?" names no product, so its own search finds nothing, and
 * the model stood without data one turn after it had them: in all 21 follow-up questions of the measurement on 2026-12-24 it took back the right price it had
 * just given, or guessed one ("20 000-40 000 Ft").
 *
 * SO THE CUSTOMER'S EARLIER QUESTIONS ARE SEARCHED AGAIN, the newest first, until one finds a product. Three at most: two follow-ups in a row are common ("mennyi
 * az ára?", "és van raktáron?"), and what was said longer ago is seldom what is meant. Nothing is stored for it: the price is asked again, not remembered.
 *
 * ONLY WHEN THE QUESTION'S OWN SEARCH FOUND NOTHING. A search that could not run stays an outage; asking the same service three more times would only make the
 * customer wait. An earlier question whose search fails ends the walk for the same reason, and the answer is the one without it.
 */
export const EARLIER_QUESTIONS = 3;
/** An extra, not the answer itself: shorter than the first search's own limit, so that three slow ones do not eat the model's time. */
export const EARLIER_SEARCH_TIMEOUT_MS = 3_000;

const wordsOf = (text: string): string[] =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    // "50ml" and "50 ml" are the same size
    .replace(/(\d)(?=\p{L})/gu, "$1 ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");

/** The same word, whatever its ending: "Energyből" and "Energy", "6045-ös" and "6045". */
const sameWord = (a: string, b: string): boolean => {
  const [short, long] = [a.toLowerCase(), b.toLowerCase()].sort((x, y) => x.length - y.length) as [string, string];
  return short === long || (short.length >= 3 && !/\d$/.test(short) && long.startsWith(short));
};

/**
 * What carries a mark of a name and is none: a number that counts or measures ("10 darab", "5000 Ft", "200 literes"), a water value ("KH 7", "NO3"), and the
 * hobby's own abbreviations. A pack's size is NOT here: "és a 10 kg-os?" asks about another product than the 22 kg one.
 */
const NO_NAME = [
  /(?<![\p{L}\p{N}])\d+(?:[.,]\d+)?\s*(?:db|darab\w*|ft|huf|forint\w*|eur\w*|nap\w*|het\w*|honap\w*|ora\w*|l|liter\w*)(?!\p{L})/giu,
  /(?<![\p{L}\p{N}])\d+(?:[.,]\d+)?\s*%/gu,
  /(?<![\p{L}\p{N}])(?:kh|gh|ph|ca|mg|no2|no3|po4)(?:\W{0,3}\d+(?:[.,]\d+)?)?(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:SPS|LPS|LED|ATO|RO|HUF|EUR)(?![\p{L}\p{N}])/gu
];

/**
 * DOES THE QUESTION NAME SOMETHING THE EARLIER ONE DID NOT ("És a Tunze 6105?" after the 6045)? That is the dangerous case: the product is not in the
 * catalogue, and the block of the earlier one would lend it a price. Read off two marks a name carries: a word with a digit in it, and a capital letter
 * inside a sentence. A name written small ("és a red sea só?") is not caught here; for that the block itself says whose data it holds.
 */
export function namesAnotherProduct(question: string, known: string): boolean {
  const knownWords = wordsOf(known);
  const plain = NO_NAME.reduce(
    (text, pattern) => text.replace(pattern, " "),
    question.normalize("NFD").replace(/\p{M}/gu, "")
  );
  const marks = plain
    .split(/(?<=[.!?])\s+|\n+/)
    .flatMap((sentence) => wordsOf(sentence).filter((word, index) => /\d/.test(word) || (index > 0 && /^\p{Lu}/u.test(word))));
  return marks.some((mark) => !knownWords.some((word) => sameWord(mark, word)));
}

const hitNames = (outcome: ProductSearchOutcome): string => {
  const hits = outcome.ok ? (outcome.result as { hits?: unknown })?.hits : null;
  return Array.isArray(hits) ? hits.map((hit) => String((hit as { name?: unknown })?.name ?? "")).join(" ") : "";
};

export interface TurnSearch {
  outcome: ProductSearchOutcome;
  /** The products were found for an earlier question of the customer, not for this one. */
  fromEarlierQuestion: boolean;
}

/** `earlier`: the customer's messages before this one, the newest first. */
export async function searchProductsForTurn(
  message: string,
  earlier: readonly string[],
  search: typeof searchProducts = searchProducts
): Promise<TurnSearch> {
  const outcome = await search({ query: message });
  if (classifyProductContext(outcome) !== "empty") return { outcome, fromEarlierQuestion: false };
  for (const question of earlier.slice(0, EARLIER_QUESTIONS)) {
    const found = await search({ query: question }, { timeoutMs: EARLIER_SEARCH_TIMEOUT_MS });
    const state = classifyProductContext(found);
    if (state === "empty") continue;
    if (state !== "hits" || namesAnotherProduct(message, `${question} ${hitNames(found)}`)) break;
    return { outcome: found, fromEarlierQuestion: true };
  }
  return { outcome, fromEarlierQuestion: false };
}
