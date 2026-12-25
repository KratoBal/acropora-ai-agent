import { hasTellingWord, saysAnyOf } from "./product-name-words.js";
import { classifyProductContext } from "./product-context.js";
import { isPackOf, isSameProduct, lineName, lineOf, sizesOf, withoutSizes } from "./product-pack.js";
import { searchProducts, type ProductSearchOutcome } from "./product-search.js";

/**
 * THE QUESTION THAT FOLLOWS A QUESTION (card c5c07674; acrobot 80108). "És kb. mennyi lehet az ára?" names no product, so its own search finds nothing, and
 * the model stood without data one turn after it had them: in all 21 follow-up questions of the measurement on 2026-12-24 it took back the right price it had
 * just given, or guessed one ("20 000-40 000 Ft").
 *
 * SO THE CUSTOMER'S EARLIER QUESTIONS ARE SEARCHED AGAIN, the newest first, until one finds a product. Three at most: two follow-ups in a row are common ("mennyi
 * az ára?", "és van raktáron?"), and what was said longer ago is seldom what is meant. Nothing is stored for it: the price is asked again, not remembered.
 *
 * WHEN THE QUESTION'S OWN SEARCH FOUND NOTHING, OR WHEN IT NAMES NO PRODUCT: then what it found is noise (measured the same day, #165 on the test service: "és mennyi az
 * ára?" found a sea salt, "és hogyan adagoljam?" a coral dip, and the customer got those products' data). A search that could not run stays an outage; asking the same service three more times would only make the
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
  adagolas adagolasa adagolasat adagoljam adagoljak adagoljuk adagolni adagolhatom adag adagja adagot hasznaljam hasznaljak hasznalni hasznalhatom naponta hetente
  adagok adagokat adagolja adagoljatok adagolod adj adjak adjam adjunk adni adhatok adhatom tegyek tegyem tegyunk tenni tehetek bele ontsek onteni cseppentsek csepp cseppet ml millilitert
  gyakran gyakrabban ritkabban surun hanyszor napi heti havi havonta nap naponkent hetenkent literenkent reggel este meddig ideig
  sziasztok hali halo napot estet reggelt szep kellemes kivanok erdeklodni erdeklodnek erdeklodom kerdezhetek valamit udvozlom tisztelt kerdes kerdesem kerdeznem kerdezni kerni kernek segitseg segitseget segitsegre szuksegem tanacs tanacsot
  mire valo mukodik mukodnek mukodese hasznalata hasznalhato hasznaljatok kerulnek erkezik erkezne garancia garanciaja`
    .split(/\s+/)
    .filter(Boolean)
);

/**
 * A counted thing or money is no size of another pack ("10 darab", "5000 Ft"), and neither is the water it goes into: litres only with the tank's or the water's
 * word. EACH OF THESE TAKES A NUMBER OR A WORD AWAY UNREAD, so each is as narrow as the thing it stands for (barracuda, #165): in "a 6105 2 db" and "a 6105 5000 Ft"
 * the first number is a model, in "1 literes balling rendszerhez" the word between is a product, and "vízteszthez", "medencefűtőhöz" are things to buy.
 */
const TANK = "(?:akvarium|medence|rendszer|viz)(?:[aeo]?m|[ue]?nk|[aeo]?k)?";
const WATER = /(?<![a-z0-9.,])\d+(?:[ .]000)*(?:[.,]\d+)?\s*(?:l|liter)(?:-?es(?:em|ed|unk)?)?-?(?:re|hez|enkent|be|ben|nel)(?![a-z])/;
/** "200 literes akváriumom van, mennyi AMIN-t adjak?", "Az akváriumom kb. 200 literes": their own tank, told before the question, is neither a size nor a product (2026-12-25). "Kell egy 200 literes akvárium" may be one. */
const MY_TANK = "(?:(?:akvarium|medence|rendszer)(?:[aeo]?m|[ue]?nk)(?:ban|ben)?|viz(?:em|unk))(?![a-z])(?:\\s+(?:van|merete|terfogata)(?![a-z]))?";
/** "Kétszáz", "százhúsz": from ten up. */
const COUNTED = "(?=[a-z])(?:(?:ket|harom|negy|ot)?ezer)?(?:(?:ket|harom|negy|ot|hat|het|nyolc|kilenc)?szaz)?(?:tiz|husz|harminc|negyven|otven|hatvan|hetven|nyolcvan|kilencven)?(?<=[a-z]{3})";
const HOW_MANY_LITRES = `(?<![a-z0-9.,])(?:\\d+(?:[ .]\\d{3})*(?:[.,]\\d+)?|${COUNTED})\\s*(?:l|liter|literes)(?:-?es)?(?![a-z])(?:\\s+viz(?:\\s+van)?(?![a-z]))?`;
const OWN_TANK = new RegExp(`${HOW_MANY_LITRES}\\s+(?:(?:az?|tengeri|korallos)\\s+)?${MY_TANK}|(?<![a-z])${MY_TANK}\\s+(?:(?:kb\\.?|korulbelul|netto|brutto)\\s+)?${HOW_MANY_LITRES}`);
const NO_SIZE = [
  new RegExp(OWN_TANK, "g"),
  /(?<![a-z0-9.,])\d{1,3}\s*(?:db|darab)(?:nak|nal|ot|ra|bol|ert|os)?(?![a-z])/g,
  // a space inside the number only before "000": "a 250 500 Ft" may be the 250 ml one for 500 Ft
  /(?<![a-z0-9.,])(?:\d{1,3}(?:\.\d{3})+|\d{1,3} 000|\d+)\s*(?:ft|huf|forint)(?:nak|nal|ot|ra|bol|ert|os)?(?![a-z])/g,
  new RegExp(
    `(?<![a-z0-9.,])\\d+(?:[.,]\\d+)?\\s*(?:l|liter|literes)\\s+(?:(?:nano|kis|kicsi|nagy|nagyobb|kisebb|tengeri|tengervizes|sosvizi|sosvizes|korallos|sajat|meglevo)\\s+)?${TANK}(?:hoz|hez|ba|be|ban|ben|nak|nek|nal|nel|ra|re)(?![a-z])`,
    "g"
  ),
  new RegExp(`(?<![a-z])${TANK}(?:hoz|hez|ba|be)(?![a-z])`, "g"),
  // "300 literre", "200 literhez", "100 l-enként": with this ending the litres are the water, no tank's word needed (barracuda, #167)
  new RegExp(WATER, "g")
];
const fold = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** "50ml" and "50 ml" are the same size; "6045-ös", "kg-os" and "ml-esből" are the word with an ending. */
const wordsOf = (text: string): string[] =>
  fold(text)
    .replace(/(?<=[a-z0-9])-(?:[aeou]?s(?:[aeou]?t|[br][eo]l|b[ae]n?|n[ae]k|h[eo]z|n[ae]l|r[ae])?|[aeou]?t|b[ao]l|b[eo]l|ban|ben|ba|be|nak|nek|hoz|hez|nal|nel|val|vel|ra|re|rol|ert)(?![a-z0-9])/g, "")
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
  const unknown = wordsOf(plainOf(question)).filter((word) => !QUESTION_WORDS.has(word));
  return unknown.length === 0 || names.some((name) => unknown.every((word) => isWordOf(wordsOf(name), word)));
}

/**
 * "És SPS korallokhoz mennyi kell?" names whom it is for, not another product, WHEN IT ASKS HOW MUCH OF THE EARLIER ONE. So every other word of it is on this list: "mit adjak SPS
 * korallokhoz?" asks for a product, and "az SPS koralloknak mennyi az ára?" is about the corals themselves (barracuda on #175: it got the AMIN's price).
 */
const FOR_CORALS = /(?<![a-z])(?:(?:az?|sps|lps|lagy|kemeny|koves|puha)\s+(?:es\s+(?:sps|lps|lagy|kemeny|koves|puha)\s+)?)?korall(?:ok|jaim|jaink)?(?:hoz|nak|ra|ba)(?![a-z])/g;
const HOW_MUCH = /(?<![a-z])(?:mennyit?|hany (?:ml|csepp[a-z]*)|milyen gyakran|hanyszor)(?![a-z])/;
const OF_AN_AMOUNT = new Set(
  `a az es is de akkor hat ebbol belole ennek
  mennyi mennyit hany ml csepp cseppet milyen gyakran hanyszor naponta hetente napi heti
  kell kellene adjak adjam adjunk adhatok tegyek tegyem tegyunk ontsek cseppentsek adagoljak adagoljam adagoljunk hasznaljak hasznaljam adag adagja adagot bele hozza`
    .split(/\s+/)
    .filter(Boolean)
);
const isForCorals = (plain: string): boolean => {
  const rest = plain.replace(FOR_CORALS, " ");
  return rest !== plain && HOW_MUCH.test(rest) && (rest.match(/[a-z0-9]+/g) ?? []).every((word) => OF_AN_AMOUNT.has(word));
};
/** The question without its counts, its money and its tank: "200 literes akváriumhoz" is no pack. */
const plainOf = (question: string): string => {
  const plain = fold(question);
  return NO_SIZE.reduce((text, pattern) => text.replace(pattern, " "), isForCorals(plain) ? plain.replace(FOR_CORALS, " ") : plain);
};

/** A word that may stand beside "kiszerelés" without naming anything. */
const PACK_WORDS = new Set("nagy nagyobb legnagyobb kicsi kis kisebb legkisebb masik tobbi mas".split(" "));

/**
 * What the question names: a product (or anything we do not know, which may be one), only a pack ("az 1 literes?", "a nagyobb kiszerelés?"), or nothing.
 * Only a question that names something is answered from its own search (acrobot 80317).
 */
export function whatItNames(question: string): "product" | "pack" | "nothing" {
  const plain = plainOf(question);
  const words = wordsOf(withoutSizes(plain));
  const pack = words.some((word) => word.startsWith("kiszerel"));
  if (words.some((word) => !QUESTION_WORDS.has(word) && !(pack && (word.startsWith("kiszerel") || PACK_WORDS.has(word))))) return "product";
  return pack || sizesOf(plain).size > 0 ? "pack" : "nothing";
}

/**
 * Do they want something chosen for them: "Ajánlj egy másik aminosav tápot", "Milyen lehabzó jó 200 literhez?", "Van valami hasonló?". NOT when the packs are the question ("Melyik
 * jobb, a 250 vagy az 500 ml-es?", "Milyen kiszerelésben van?", "Milyen áron van?") or the dose: then every pack counts.
 */
export function wantsARecommendation(question: string): boolean {
  const plain = plainOf(question);
  return (
    /(?<![a-z])(?:ajanl|javasol|milyen|melyik|mit (?:vegy|valassz|hasznalj)|masik|hasonlo|helyett|valami jo|keresek (?:egy )?jo|recommend|suggest)/.test(plain) &&
    !/(?<![a-z])(?:kiszerel|meret|csomagol|nagyobb|kisebb|mennyi|kerul|ar(?:a|at|on|ban|ak|u)?(?![a-z]))/.test(plain) &&
    sizesOf(plain).size === 0 &&
    !mayAskADose(question)
  );
}

/**
 * IN A FOLLOW-UP, A WORD OF THE QUESTION HAS TO STAND IN A FOUND NAME (acrobot 80346). The list of question words will always miss one, and the search reads the
 * descriptions too: "gyakran" stands in 64 of them, "kell" in 298, in no name. NOT FOR A FIRST QUESTION: 13 of 95 usual words for a kind of product ("fehérjelehabzó",
 * "homok", "szelep") stand only in descriptions as well (UNAS export of 2026-11-14, 1919 products), and there nothing else could be meant. A small number alone names
 * nothing ("És 3 naponta elég?"; barracuda on #167).
 */
// "habot" and "hab", "koralltáp" and "koralltápok"; a number is itself or nothing
const alike = (one: string, other: string): boolean => one === other || (/^[a-z]{3,}$/.test(one) && other.startsWith(one) && other.length - one.length <= 4);
function isNamedIn(question: string, names: readonly string[]): boolean {
  const asked = wordsOf(withoutSizes(plainOf(question))).filter((word) => !QUESTION_WORDS.has(word) && !/^\d{1,2}$/.test(word));
  return names.some((name) => wordsOf(name).some((own) => asked.some((word) => alike(word, own) || alike(own, word))));
}

/** How many words of the question stand in the name: "tengeri sót" has two in "Aquaforest Sea Salt - Tengeri só 22kg". */
export function askedWordsIn(question: string, name: string): number {
  const asked = [...new Set(wordsOf(withoutSizes(plainOf(question))).filter((word) => !QUESTION_WORDS.has(word) && !/^\d+$/.test(word)))];
  const own = wordsOf(name);
  return asked.filter((word) => own.some((one) => alike(word, one) || alike(one, word) || (one.length === 2 && word === `${one}t`))).length;
}

const hitNames = (outcome: ProductSearchOutcome): string[] => {
  const hits = outcome.ok ? (outcome.result as { hits?: unknown })?.hits : null;
  return Array.isArray(hits) ? hits.map((hit) => String((hit as { name?: unknown })?.name ?? "")).filter((name) => name !== "") : [];
};

/**
 * WHAT THE DOSE GUARD MAY COMPARE WITH. A dose fact of an EARLIER question's product would let the same dose out for the product asked about now ("És hogyan
 * adagoljam a kalkwassert?" after the AMIN), so then the guard gets the products without their facts and every dose is refused. The names stay: they tell it
 * that the "50 ml" of a price sentence is the pack's size. THE ONE EXCEPTION is `dose`, and then it gets that one fact and no other, with the names it is for: a sentence that says it may not name anybody else.
 */
export function outcomeForDoseGuard({ outcome, fromEarlierQuestion, dose, withoutDoses, asked }: TurnSearch): ProductSearchOutcome {
  if (!outcome.ok) return outcome;
  if (!(fromEarlierQuestion || withoutDoses)) return asked ? { ok: true, result: { ...(outcome.result as object), askedFor: asked } } : outcome;
  const names = hitNames(outcome).map((name) => ({ name }));
  return { ok: true, result: { hits: dose === undefined ? names : [...names, { onlyFor: dose.names, knowledge: [{ field: "dosing", value: dose.value }] }] } };
}

/** The question speaks of dosing: by a word of it, or by the water it asks an amount for ("300 literre mennyi kell?"). */
const ASKS_A_DOSE = /(?<![a-z])(?:adag[a-z]*|mennyi[a-z]* (?:adj|tegy|onts|cseppents|hasznalj)[a-z]*|hany (?:ml|csepp[a-z]*)|(?:milyen gyakran|hanyszor|naponta|hetente|naponkent|hetenkent) (?:adj|tegy|onts|cseppents|hasznalj|kell)[a-z]*)(?![a-z])/;
const asksADose = (question: string): boolean =>
  ASKS_A_DOSE.test(fold(question)) || isForCorals(fold(question)) || (/(?<![a-z])mennyi/.test(fold(question)) && WATER.test(fold(question))) ||
  // "200 literes akváriumom van, mennyi kell belőle?"
  (/(?<![a-z])mennyit?(?![a-z])[^.?!]*(?<![a-z])(?:kell|adj|adagol|tegy|onts|cseppents|hasznalj)/.test(fold(question)) && OWN_TANK.test(fold(question)));

/** Wider, for what may be left out of an answer in silence: "AF Amino Mix dózis?", "Mennyi cseppet tegyek ...", "mennyit kell naponta?", "Hogyan használjam?" ask it too (barracuda on #187). */
export const mayAskADose = (question: string): boolean =>
  asksADose(question) || /(?<![a-z])(?:dozis|adagol|csepp|naponta|hetente|hogyan|hogy (?:kell|hasznal|adj)|dos(?:e|age|ing)|how (?:much|many|to|do)|mennyit(?![a-z])|mennyi (?:kell|csepp|ml))/.test(fold(question));

const isWholeList = (result: unknown): boolean => {
  const { hits, totalMatched } = (result ?? {}) as { hits?: unknown; totalMatched?: unknown };
  return Array.isArray(hits) && typeof totalMatched === "number" && totalMatched <= hits.length;
};
/**
 * THE EARLIER PRODUCT'S DOSE, FOR A FOLLOW-UP THAT ASKS IT (acrobot 80353): "És hogyan adagoljam?" after the AMIN got the refusal, though its maker's dose is known.
 * Only when all three hold, else undefined and every dose is refused as before: the earlier question fits ONE product (its packs count as one), and so does
 * every question since; the dose is not said to be other than FIXED and stands on the maker's own source; and the question now is about dosing. Two different doses of one product are none.
 *
 * THE MAKER'S SOURCE MAY STAND ON ANOTHER PACK (acrobot 80555): the AMIN 1000 ml has its dose from our shop's page, the 250 and the 500 ml the very same one from the maker's,
 * and no follow-up of the measurement of 2026-12-24 could be answered. The OS has no link between packs (each is a product of its own), so they are paired by their
 * name without size and packing (`isSameProduct`: measured, no two different products) AND by the brand. A pack that says another dose, or another mode, on any source and of any
 * brand, takes the dose away; and the asked pack has to say this dose itself.
 *
 * THE OTHER PACKS ARE SEARCHED FOR, by the name without its size: "AMIN 1000ml" finds the 1000 ml one alone, so the first version, tested with all three in one list, released
 * nothing in nine of nine answers (2026-12-24, 57bbc0cc). A pack with another dose has to be seen, so there is no dose when that search does not run, when its list is cut (the OS
 * gives ten, and says in `totalMatched` how many there are), and when the asked pack itself is not on it (barracuda on #175). In a shop's chat the packs the shop does not
 * show are on it too: one of them with another dose takes the dose away as well (`everyPack`, barracuda on #186).
 *
 * NO MODE AT ALL IS NO OTHER MODE (acrobot 81474): the Coral Snow Plus has the maker's dose and no `dosingMode`, and its first question was answered while the follow-up was not. A mode that is
 * there has to be FIXED and the maker's, as before.
 */
async function doseOfOneProduct(
  found: ProductSearchOutcome,
  question: string,
  since: readonly string[],
  message: string,
  search: typeof searchProducts
): Promise<TurnSearch["dose"]> {
  if (!found.ok || !asksADose(message)) return undefined;
  const names = productMeant(question, hitNames(found));
  if (names === null || ![...since, message].every((asked) => names.every((name) => asksOnlyAbout(asked, [name])))) return undefined;
  const packs = await search({ query: lineName(names[0]!) }, { timeoutMs: EARLIER_SEARCH_TIMEOUT_MS, everyPack: true });
  if (!packs.ok || !isWholeList(packs.result) || !names.every((name) => hitNames(packs).includes(name))) return undefined;
  const hits = [found, packs].flatMap(({ result }) => (result as { hits?: { name?: unknown; brand?: unknown; knowledge?: unknown }[] }).hits ?? []);
  const isMeant = (hit: { name?: unknown }) => names.includes(String(hit?.name ?? ""));
  const brands = new Set(hits.filter(isMeant).map((hit) => hit.brand));
  const doses = new Set<unknown>();
  let [said, byTheMaker] = [false, false];
  for (const hit of hits) {
    if (!isSameProduct(names[0]!, String(hit?.name ?? "")) || !Array.isArray(hit.knowledge)) continue;
    const facts = hit.knowledge as { field?: unknown; value?: unknown; source?: unknown }[];
    const [dosing, mode] = [facts.filter((fact) => fact?.field === "dosing"), facts.filter((fact) => fact?.field === "dosingMode")];
    if (dosing.length > 1 || mode.length > 1 || mode.some((fact) => fact.value !== "FIXED")) return undefined;
    if (dosing.length === 0) continue;
    doses.add(dosing[0]!.value);
    said ||= isMeant(hit);
    const sameBrand = isMeant(hit) || (typeof hit.brand === "string" && brands.size === 1 && brands.has(hit.brand));
    byTheMaker ||= sameBrand && [...mode, dosing[0]!].every((fact) => MAKER_SOURCES.has(String(fact.source)));
  }
  const [value] = doses;
  return doses.size === 1 && said && byTheMaker && typeof value === "string" && value !== "" ? { value, names } : undefined;
}
/** The maker's own page or document, as the OS names the kinds of evidence; a supplier's page is not one. */
const MAKER_SOURCES = new Set(["MANUFACTURER_PAGE", "MANUFACTURER_DOCUMENT"]);

export interface TurnSearch {
  outcome: ProductSearchOutcome;
  /** The products were found for an earlier question of the customer, not for this one. */
  fromEarlierQuestion: boolean;
  /** They ask for another pack of the product asked about before: the catalogue has none like that, or that question fits several products. */
  noPack?: "missing" | "unclear";
  /** The earlier product's fixed dose, when this question may be answered with it (`doseOfOneProduct`). */
  dose?: { value: string; names: string[] };
  /** A follow-up whose own hits share only a part of its words ("És SPS korallokhoz mennyi kell?" finds a coral food after the AMIN): their doses are not its answer. */
  withoutDoses?: true;
  /** The one product the customer named, by the packs found: its dose may be told without repeating the name. A kind of product ("aminosav") or a maker names none. */
  asked?: string[];
  /** The earlier question fits several products, and only this one has the asked pack: the answer has to say which it is. */
  packOfOne?: true;
}

/** The hits without what we know of their dosing: no dose may be told, so the model does not get one it would have to leave out. */
const withoutKnowledge = (outcome: ProductSearchOutcome): ProductSearchOutcome => {
  if (!outcome.ok) return outcome;
  const { hits } = outcome.result as { hits: object[] };
  return { ok: true, result: { ...(outcome.result as object), hits: hits.map((hit) => Object.fromEntries(Object.entries(hit).filter(([key]) => key !== "knowledge"))) } };
};
const onlyHits = (outcome: ProductSearchOutcome, keep: (name: string) => boolean): ProductSearchOutcome => {
  if (!outcome.ok) return outcome;
  const { hits } = outcome.result as { hits?: unknown };
  return { ok: true, result: { ...(outcome.result as object), hits: Array.isArray(hits) ? hits.filter((hit) => keep(String((hit as { name?: unknown })?.name ?? ""))) : [] } };
};

const askedIn = (question: string, outcome: ProductSearchOutcome): Pick<TurnSearch, "asked"> => {
  const names = productMeant(question, hitNames(outcome));
  return names?.some((name) => (hasTellingWord(name) ? saysAnyOf(question, [name]) : saysWholeName(question, name))) ? { asked: names } : {};
};

/** Nothing was named before it: a greeting does not make the first question a follow-up ("Szia!", then "Van homok?"; barracuda on #167). */
const isFirst = (before: readonly string[]): boolean => before.every((question) => whatItNames(question) !== "product");

/** `earlier`: the customer's messages before this one, the newest first. */
export async function searchProductsForTurn(
  message: string,
  earlier: readonly string[],
  search: typeof searchProducts = searchProducts
): Promise<TurnSearch> {
  const asks = whatItNames(message);
  const outcome = await search({ query: message });
  const own = classifyProductContext(outcome);
  // the outage of its own search is said, not searched away
  if (own !== "empty" && own !== "hits") return { outcome, fromEarlierQuestion: false };
  // with nothing asked before it, "SPS korallokhoz mennyi kell?" can only be about what it finds itself
  if (own === "hits" && (asks === "product" || (isFirst(earlier) && isForCorals(fold(message))))) {
    const found: TurnSearch = { outcome, fromEarlierQuestion: false, ...askedIn(message, outcome) };
    if (isFirst(earlier) || hitNames(outcome).some((name) => asksOnlyAbout(message, [name]))) return found;
    if (isNamedIn(message, hitNames(outcome))) return { ...found, withoutDoses: true };
  }
  const nothing: TurnSearch = { outcome: onlyHits(outcome, () => false), fromEarlierQuestion: false };
  // this question and every one passed over on the way back: a product named between the two is the one they ask about now
  const after = asks === "product" ? [message] : [];
  let packAsked = asks === "pack" ? message : null;
  for (const [index, question] of earlier.slice(0, EARLIER_QUESTIONS).entries()) {
    const names = whatItNames(question);
    if (names === "pack") packAsked ??= question;
    // its own search was noise then too, so it is not asked again
    if (names !== "product") continue;
    const found = await search({ query: question }, { timeoutMs: EARLIER_SEARCH_TIMEOUT_MS });
    const state = classifyProductContext(found);
    if (state === "empty" || (state === "hits" && !isFirst(earlier.slice(index + 1)) && !isNamedIn(question, hitNames(found)))) {
      after.push(question);
      continue;
    }
    if (state !== "hits" || !after.every((asked) => asksOnlyAbout(asked, hitNames(found)))) break;
    if (packAsked === null) {
      const dose = await doseOfOneProduct(found, question, after, message, search);
      return { outcome: found, fromEarlierQuestion: true, ...(dose === undefined ? {} : { dose }) };
    }
    const packs = await otherPacks(found, question, packAsked, search);
    if (packs === null) return { ...nothing, noPack: "unclear" };
    const { outcome: pack, oneOf } = packs;
    if (classifyProductContext(pack) === "empty") return { ...nothing, noPack: "missing" };
    return { outcome: pack, fromEarlierQuestion: asks !== "pack" && pack.ok, ...(oneOf ? { withoutDoses: true, packOfOne: true } : askedIn(question, pack)) };
  }
  return nothing;
}

/**
 * What a food or an additive may be called without its name saying it. A test, a set, a lamp or a pump is not here: "Kalium teszt" is another article than the Kalium, and had its
 * price and dose, and a "jódadalék" is not any additive (barracuda on #174).
 */
const KIND_OF_PRODUCT = /^(?:(?:korall|hal|garnela|rak|plankton)?(?:tap|taplalek|eleseg)|aminosav|vitamin|adalek|kiegeszito|keszitmeny)$/;
/**
 * The letter of "Ion-X A" and "Component A", which is a capital right after a word of the product's name. Any other "A" is the article: "Szia! A Modern Reef Ion-X ioncserélő
 * gyanta" says neither the A nor the B (barracuda on #174).
 */
const saysLetterA = (question: string, line: ReadonlySet<string>): boolean => [...question.matchAll(/([\p{L}\d]+)[ \t-]+A(?![\p{L}\d])/gu)].some(([, before]) => line.has(fold(before!)));
/** "ion-x a gyanta" may say the A, and "az ion-x a boltban" does not: with a small letter it is not decided for them. */
const mayName = (question: string, name: string): boolean =>
  lineOf(name).has("a") && [...fold(question).matchAll(/([a-z0-9]+)[ \t-]+a(?![a-z0-9])/g)].some(([, before]) => lineOf(name).has(before!));
/** Does the question say the whole name of the product? "Bio S" does it for the Bio S, and not for the Pro Bio S. */
const saysWholeName = (question: string, name: string): boolean =>
  [...lineOf(name)].every((word, _index, line) =>
    word === "a" ? saysLetterA(question, new Set(line)) : word === "plus" ? /\p{L}\+|\bplus/iu.test(question) : wordsOf(question).some((asked) => isWordOf([word], asked))
  );

/**
 * The hits the question can mean, one list for each product (its packs count as one). The names that hold every word of it, and of those the one whose whole name it says; only these can be several. When no
 * name holds them all, the hits count only if they are one product and the word they lack is a KIND of product ("Aquaforest Energy koralltáp"): the search reads the descriptions
 * too, and after "Trace 1" and "Cink" it had found the Trace 2 and the ONE4REEF alone, so the other pack's price was theirs (measured 2026-12-24 with the shop's catalogue).
 */
function productsMeant(question: string, names: readonly string[]): string[][] {
  // "Reef Salt" may mean "Reef Salt+" too, but not the other way round
  const plus = /\p{L}\+/u;
  const fitting = names.filter((name) => asksOnlyAbout(question, [name]) && (!plus.test(question) || plus.test(name)));
  const whole = fitting.filter((name) => saysWholeName(question, name));
  const meant = whole.length > 0 ? whole : fitting;
  const products: string[][] = [];
  for (const name of meant.length > 0 ? meant : names) {
    const same = products.find(([first]) => isSameProduct(first!, name));
    if (same) same.push(name);
    else products.push([name]);
  }
  if (meant.length > 0) return products;
  const lacks = wordsOf(withoutSizes(plainOf(question))).filter((word) => !QUESTION_WORDS.has(word) && !word.startsWith("kiszerel") && !PACK_WORDS.has(word) && !names.some((name) => isWordOf(wordsOf(name), word)));
  return products.length === 1 && lacks.every((word) => KIND_OF_PRODUCT.test(word)) ? products : [];
}
/** The hits the question can mean, when they are all packs of one product; null when they are not. */
function productMeant(question: string, names: readonly string[]): string[] | null {
  const products = productsMeant(question, names);
  return products.length === 1 ? products[0]! : null;
}

const sameSizes = (one: ReadonlySet<string>, other: ReadonlySet<string>): boolean => one.size === other.size && [...one].every((size) => other.has(size));
/** So many products are searched for the asked pack when the earlier question fits several. */
const PRODUCTS_TRIED = 3;
/**
 * The asked pack of the product the earlier question was about: among what that question found, or by the product's name without its size. NULL WHEN IT FITS SEVERAL
 * PRODUCTS (barracuda, #167): the first hit was taken then, so after "Milyen koralltápot ajánlasz?" the litre pack of whichever stood first came, with its dose.
 *
 * UNLESS ONLY ONE OF THEM HAS THAT SIZE (card 2ff265ed): "Aquaforest Reef Salt 22kg" is the Reef Salt and the Reef Salt+ too, and "És a 25 kg-os?" found nothing in nine of nine
 * answers, though only one of the two has a 25 kg pack. `oneOf` says that it was chosen so. A plus the customer did not say is not chosen for them.
 */
async function otherPacks(
  found: ProductSearchOutcome,
  question: string,
  packAsked: string,
  search: typeof searchProducts
): Promise<{ outcome: ProductSearchOutcome; oneOf?: true } | null> {
  const products = productsMeant(question, hitNames(found));
  const sizes = sizesOf(plainOf(packAsked));
  const ofProduct = (base: string) => (name: string) => isPackOf(base, name, sizes);
  const bySearch = async (base: string) => onlyHits(await search({ query: lineName(base) }, { timeoutMs: EARLIER_SEARCH_TIMEOUT_MS }), ofProduct(base));
  if (products.length === 1) {
    const base = products[0]![0]!;
    const here = onlyHits(found, ofProduct(base));
    // without a size every pack is asked for, and the earlier question may have found only some of them
    return { outcome: sizes.size > 0 && classifyProductContext(here) === "hits" ? here : await bySearch(base) };
  }
  if (products.length === 0 || products.length > PRODUCTS_TRIED || sizes.size === 0 || products.some(([name]) => mayName(question, name!))) return null;
  // "22kg" after "Mennyibe kerül az Aquaforest Reef Salt 22 kg?" is the same question again: what it found then is the answer now too (murena, 2026-12-24)
  if (sameSizes(sizes, sizesOf(plainOf(question)))) {
    const again = onlyHits(found, (name) => products.some(([base]) => ofProduct(base!)(name)));
    if (classifyProductContext(again) === "hits") return { outcome: withoutKnowledge(again) };
  }
  const packs = await Promise.all(products.map(([base]) => bySearch(base!)));
  const failed = packs.find((pack) => !pack.ok);
  if (failed) return { outcome: failed };
  const having = packs.filter((pack) => classifyProductContext(pack) === "hits");
  if (having.length === 0) return { outcome: packs[0]! };
  const plus = /\p{L}\+/u;
  return having.length === 1 && (plus.test(question) || !hitNames(having[0]!).some((name) => plus.test(name))) ? { outcome: withoutKnowledge(having[0]!), oneOf: true } : null;
}
