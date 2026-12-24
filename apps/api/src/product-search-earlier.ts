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

/**
 * WHAT MAY STAND IN A FOLLOW-UP QUESTION (barracuda on #165; acrobot 80144): the words people ask a price, a stock, an order or a dosage with, and nothing
 * else but the found product's own name. A first version looked for the marks of ANOTHER name (a digit, a capital inside the sentence), and what it did not
 * see got the earlier product's price: "és a hydra?", "Vectra ára?", "És az 1 literes?". Turned round, an unknown word means no block, and the worst case is
 * that the customer is asked which product they mean. So a word goes on this list only if it can never name a product or its kind: "akvárium" as a thing to
 * buy, "nagyobb", "másik", "helyette" and "olcsóbb" are left out on purpose.
 */
const QUESTION_WORDS = new Set(
  `a az es is s de ha hogy vagy meg akkor most ma jelenleg mar csak esetleg talan ez ezt ezek ezeket ennek ebbol erre errol ehhez ezzel azt annak abbol arra arrol ahhoz
  mi mit milyen mennyi mennyit mennyibe mennyiert mennyire mennyien hany hanyat mikor hogyan hogy hol miert van vannak volt lesz lenne lehet lehetne nincs nincsenek nem igen ugye
  kell kellene kerul kerulne keruli tudok tudom tudod tudja tudna tudnatok tudtok tudni szeretnem szeretnek erdekel erdekelne mondd mondja mondjatok mondana megmondana irja segits segitsen
  koszi koszonom kosz kerem kerlek legyen szives jo rendben ok oke szia hello udv
  belole hozza alatt felett folott korul
  kb korulbelul nagyjabol hozzavetoleg hozzavetolegesen saccra tippre tipp egy eleg pontos pontosan becsles becslest becslesre becsuld becsulje becsulni saccold
  ar ara arat aron arak araval arabol arrol arra netto brutto afa afaval afas ft forint forintba forintban huf penz penzbe osszeg osszesen
  keszlet keszleten keszlete keszletet keszletrol raktar raktaron raktarban raktarrol elerheto kaphato kapok kaphatok nalatok nalunk onoknel tartotok tartjatok adjatok arultok aruljatok
  rendelheto rendelhetek rendelhetem rendelni rendeles rendelesre megrendelheto megrendelni rendelnem megrendelnem vehetek vehetem venni vennek vennem megvenni megveheto vasarolhato
  bolt boltban uzlet uzletben uzletetekben webshop webshopban weboldalon szallitas szallitasa szallitassal szallitjatok szallitani atveheto atvehetem atvetel
  darab darabja darabot darabbol darabonkent db akcio akcios akcioban kedvezmeny kedvezmenyes kedvezmennyel termek termeket termeknek termekbol
  adagolas adagolasa adagolasat adagoljam adagoljak adagoljuk adagolni adagolhatom adag adagja adagot hasznaljam hasznaljak hasznalni hasznalhatom naponta hetente`
    .split(/\s+/)
    .filter(Boolean)
);

/**
 * A counted thing or money is no size of another pack ("10 darab", "5000 Ft"), and neither is the water it goes into: litres only with the tank's or the water's
 * word. EACH OF THESE TAKES A NUMBER OR A WORD AWAY UNREAD, so each is as narrow as the thing it stands for (barracuda, #165): in "a 6105 2 db" and "a 6105 5000 Ft"
 * the first number is a model, in "1 literes balling rendszerhez" the word between is a product, and "vízteszthez", "medencefűtőhöz" are things to buy.
 */
const TANK = "(?:akvarium|medence|rendszer|viz)(?:[aeo]?m|[ue]?nk|[aeo]?k)?";
const NO_SIZE = [
  /(?<![a-z0-9.,])\d{1,3}\s*(?:db|darab)(?:nak|nal|ot|ra|bol|ert|os)?(?![a-z])/g,
  // a space inside the number only before "000": "a 250 500 Ft" may be the 250 ml one for 500 Ft
  /(?<![a-z0-9.,])(?:\d{1,3}(?:\.\d{3})+|\d{1,3} 000|\d+)\s*(?:ft|huf|forint)(?:nak|nal|ot|ra|bol|ert|os)?(?![a-z])/g,
  new RegExp(
    `(?<![a-z0-9.,])\\d+(?:[.,]\\d+)?\\s*(?:l|liter|literes)\\s+(?:(?:nano|kis|kicsi|nagy|nagyobb|kisebb|tengeri|tengervizes|sosvizi|sosvizes|korallos|sajat|meglevo)\\s+)?${TANK}(?:hoz|hez|ba|be|ban|ben|nak|nek|nal|nel|ra|re)(?![a-z])`,
    "g"
  ),
  new RegExp(`(?<![a-z])${TANK}(?:hoz|hez|ba|be)(?![a-z])`, "g")
];
const fold = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** "50ml" and "50 ml" are the same size; "6045-ös" and "kg-os" are the word with an ending. */
const wordsOf = (text: string): string[] =>
  fold(text)
    .replace(/(?<=[a-z0-9])-(?:[aeou]?s|[aeou]?t|b[ao]l|b[eo]l|ban|ben|ba|be|nak|nek|hoz|hez|nal|nel|val|vel|ra|re|rol|ert)(?![a-z0-9])/g, "")
    .replace(/(\d)(?=[a-z])/g, "$1 ")
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "");
const ENDING = /^(?:[aeou]?[tsk]|[ae]|b[ao]l|b[eo]l|ban|ben|ba|be|nak|nek|hoz|hez|nal|nel|val|vel|ra|re|rol|tol|ert|ja|je|[aeou]?nk|[aeou]?m)$/;
/** The name's own word, or with an ending: "Energyből", "Energyt". A longer word that only begins like it ("Reefer" after "Reef") is another one, and so are three letters with an ending ("próba" after "Pro"). */
const isWordOf = (name: readonly string[], word: string): boolean =>
  name.some((own) => {
    if (word === own) return true;
    if (!/^[a-z]{4,}$/.test(own) || !word.startsWith(own)) return false;
    const ending = word.slice(own.length);
    // "Reeffel" doubles the name's last letter; "Aquael" does not, and is another brand
    return ENDING.test(ending) || ending === `${own.at(-1)}al` || ending === `${own.at(-1)}el`;
  });

/** Can the question only be about the found product? `names`: the hits; the name's words it uses all have to stand in ONE of them. */
export function asksOnlyAbout(question: string, names: readonly string[]): boolean {
  const plain = NO_SIZE.reduce((text, pattern) => text.replace(pattern, " "), fold(question));
  const unknown = wordsOf(plain).filter((word) => !QUESTION_WORDS.has(word));
  return unknown.length === 0 || names.some((name) => unknown.every((word) => isWordOf(wordsOf(name), word)));
}

const hitNames = (outcome: ProductSearchOutcome): string[] => {
  const hits = outcome.ok ? (outcome.result as { hits?: unknown })?.hits : null;
  return Array.isArray(hits) ? hits.map((hit) => String((hit as { name?: unknown })?.name ?? "")).filter((name) => name !== "") : [];
};

/**
 * WHAT THE DOSE GUARD MAY COMPARE WITH. A dose fact of an EARLIER question's product would let the same dose out for the product asked about now ("És hogyan
 * adagoljam a kalkwassert?" after the AMIN), so then the guard gets the products without their facts and every dose is refused. The names stay: they tell it
 * that the "50 ml" of a price sentence is the pack's size.
 */
export function outcomeForDoseGuard({ outcome, fromEarlierQuestion }: TurnSearch): ProductSearchOutcome {
  if (!fromEarlierQuestion || !outcome.ok) return outcome;
  return { ok: true, result: { hits: hitNames(outcome).map((name) => ({ name })) } };
}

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
  // this question and every one passed over on the way back: a product named between the two is the one they ask about now
  const after = [message];
  for (const question of earlier.slice(0, EARLIER_QUESTIONS)) {
    const found = await search({ query: question }, { timeoutMs: EARLIER_SEARCH_TIMEOUT_MS });
    const state = classifyProductContext(found);
    if (state === "empty") {
      after.push(question);
      continue;
    }
    const names = hitNames(found);
    if (state !== "hits" || !after.every((asked) => asksOnlyAbout(asked, names))) break;
    return { outcome: found, fromEarlierQuestion: true };
  }
  return { outcome, fromEarlierQuestion: false };
}
