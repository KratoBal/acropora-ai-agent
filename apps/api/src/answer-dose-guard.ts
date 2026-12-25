import { isAsOften, readFrequency, saysAnotherFrequency, withoutDenial, type DoseFrequency, type DosePeriod } from "./dose-frequency.js";
import {
  hasAnUnknownName, hasNoSubjectOfItsOwn, mayTellOfAnother, namesProduct, saysAnyOf, saysInFull, saysItForAnUnknown, saysOneOfTheOthers, saysOnlyADoseOf, saysOnlyWhatAnotherIs, speaksOnlyOf
} from "./product-name-words.js";
import { isSameProduct } from "./product-pack.js";
import type { ProductSearchOutcome } from "./product-search.js";

/**
 * NO DOSE LEAVES THAT THE MANUFACTURER DID NOT GIVE (Acropora OS card 85c38ab1;
 * barracuda on #42: the prompt is not a protection). The answer the customer
 * gets is read here, and every dose statement in it - an amount (ml or drops),
 * a water volume and a period, in one sentence - must be a FIXED dose of a hit:
 * the same amount, unit, volume, period and recorded frequency (`dose-frequency.ts`), as the OS sent it in `knowledge`.
 * A recalculated, rounded or invented dose fails, and so does a dose when the
 * catalogue gave none. The answer is then replaced by a sentence that sends the
 * customer to the label or a colleague; the reason is logged, not shown.
 *
 * WIDE, because it is an outgoing guard (barracuda, #43): every sentence with an
 * amount is a dose statement, and it passes only with its amount, unit, volume
 * AND period all in it, matching. A sentence about the pack ("az 500 ml-es
 * flakon 10 000 literhez elegendő", with no period) is not a dose; an
 * interpretable unit (capful, spoon, gram, "adag") or a number with no unit,
 * next to a volume or a period, never leaves. Every exception is a way out, so
 * each is one a dose sentence cannot meet.
 */

export const DOSE_GUARD_FALLBACK =
  "Erre a termékre a pontos adagolást most nem tudom biztonsággal megadni. Kérlek, nézd meg a termék címkéjét, vagy kérdezd a kollégánkat, szívesen segít.";
/** The dose was right for a product nobody named: the question may have meant another one. */
export const DOSE_WHICH_PRODUCT =
  "Melyik termék adagolására vagy kíváncsi? Írd meg a nevét, és megnézem. A termék címkéjén is megtalálod, és a kollégánk is szívesen segít.";

interface Dose extends DoseFrequency {
  amount: string;
  unit: "ml" | "drop";
  volume: string;
}

const fold = (value: string) =>
  value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const num = (value: string) => String(Number(value.replace(",", ".")));

/** The OS's dose form: `1 drop/100 L/day`, `2 ml/100 L, 2-3/week`. */
const FACT_DOSE =
  /^(\d+(?:\.\d+)?) (ml|drop)\/(\d+(?:\.\d+)?) L(?:\/(day|week)|, (\d+(?:-\d+)?)\/(day|week))$/;

/** The FIXED doses the hits carry. */
export function fixedDosesOf(outcome: ProductSearchOutcome): Dose[] {
  if (!outcome.ok) return [];
  const hits = (outcome.result as { hits?: unknown })?.hits;
  if (!Array.isArray(hits)) return [];
  const doses: Dose[] = [];
  for (const hit of hits) {
    const knowledge = (hit as { knowledge?: unknown })?.knowledge;
    if (!Array.isArray(knowledge)) continue;
    for (const fact of knowledge as { field?: unknown; value?: unknown }[]) {
      if (fact?.field !== "dosing" || typeof fact.value !== "string") continue;
      const m = FACT_DOSE.exec(fact.value);
      if (!m) continue;
      doses.push({
        amount: num(m[1]!),
        unit: m[2] as Dose["unit"],
        volume: num(m[3]!),
        period: (m[4] ?? m[6]) as DosePeriod,
        ...(m[5] === undefined ? {} : { often: m[5] })
      });
    }
  }
  return doses;
}

const NUM = "(?<![\\d.,])(\\d+(?:[.,]\\d+)?)";
// only the adjective suffix is no amount ("500 ml-es flakon"): a case ending
// ("5 ml-t", "2 ml-rel") is the most common Hungarian dose (barracuda, #43)
const AMOUNT = new RegExp(
  `${NUM}\\s*(ml|milliliter\\w*|millilitre\\w*|drops?|csepp\\w*|tropfen)(?![a-z])(?!-(?:e|o|a)s\\b)`,
  "g"
);
// a gallon counts as a volume, and never matches a fact: the OS doses are in litres
const VOLUME = new RegExp(`${NUM}\\s*(l|ltr|liter\\w*|litre\\w*|gallon\\w*|gal)(?![a-z])`, "g");
const PERIOD: Record<Dose["period"], RegExp> = {
  day: /\b(?:daily|a day|per day|every day|taglich|pro tag|naponta|naponkent|napi|minden nap)\b|\/\s*(?:day|nap|tag)\b/,
  week: /\b(?:weekly|a week|per week|every week|wochentlich|pro woche|hetente|hetenkent|heti|minden heten)\b|\/\s*(?:week|het|woche)\b/
};

/** A unit a person has to interpret, next to a number: never a dose that may leave. */
const OTHER_UNIT =
  /\d\s*(?:capful|caps?\b|scoops?|spoons?|teaspoons?|tablespoons?|tsp\b|g\b|gramm?\w*|grams?\b|kupak\w*|merokanal\w*|kanal\w*|messloffel|loffel|adag\w*|doses?\b|portions?\b|pumps?\b|pumpa\w*|tablet\w*|kapszul\w*)/;

/**
 * A number with no unit: bare, or with an accusative ending ("adjon 3-at
 * naponta"). Next to a period word it is a dose the guard cannot check, but
 * only as a THING GIVEN: with a dosing verb, or in the accusative (see
 * `isGivenCount`).
 *
 * THE FREQUENCY SUFFIX IS NO BARE COUNT ("naponta 2-3-szor pótolja", "5-ször", "2-szori"): it says how many TIMES,
 * not how much is given. The MULTIPLIER adjective ("2-szeres", "1,5-szoros adag") multiplies an amount and stays a count
 * (barracuda, #101 v2). The third question-set run lost the ATO answer to exactly this: "-szor" passed as a
 * bare count, and "pótolja" (the evaporated water) as a dosing verb. ONLY this suffix: "-ra/-re" (a target, "napi
 * 3-ra") and "-val/-vel/-mal/-mel" (a difference, "2-vel többet") carry an amount and stay counts (barracuda, #101).
 * After `fold` the suffix reads "-szor" or "-szer". THE TIMES SIGN "×" ("naponta 1-2× pótolsz") is the same frequency written as a symbol: "2x"
 * and "2-szor" were never a bare count, "2×" was, and the question-set run of 2026-11-17 18:00 UTC lost an answer to it (card 15e38019).
 * A DIGIT THAT STANDS AFTER A LETTER IS PART OF A NAME, NOT A COUNT: "NO3-PO4", "CO2", "PO4" (the lookbehind `(?<![a-z])`, after `fold`). The 21:15 UTC run
 * lost an answer to "NO3-PO4" next to "heti" and "szénforrás-adagolás": the formula's "3" was a bare count and "adagolás" a dosing verb (card 89a6ba86).
 */
const BARE_COUNT = new RegExp(`(?<![a-z])${NUM}(?!\\d|[.,]\\d)(?:-(?:a|e|o)?t\\b|(?!\\s*[a-z%\u00b0\u00d7]|-sz[eo]r(?![eo]s)))`);

/**
 * THE KIND OF THE SENTENCE, NOT THE PRODUCT IN IT (t-20261116-adagolasi-or-szukites; barracuda 53718, acrobot 53719).
 * The first question-set run on the test AI lost six of fourteen general answers to this branch (ATO, nitrate testing,
 * lighting, a skimmer's sizing: "napi 8-10 órás megvilágítás", "hetente 1-2 alkalommal mérd"). A dose without a product
 * name is still a dose, so the guard is NOT narrowed to a product context; a bare number next to a period is a dose only
 * when something is GIVEN: a dosing verb in the sentence, or the number in the accusative ("adjon 3-at"), OR a water
 * volume in the same sentence ("Az adag 100 literenként napi 2.", "Hetente 1 jut 100 literre": an amount per volume is
 * one of the strongest dose marks, with or without a verb; barracuda, #99). A bare volume, a measured value and how
 * often to measure are not.
 */
const DOSING_VERB =
  /\b(?:adagol\w*|adj(?:on|al|alok|atok|anak|a)?|add|tegy\w*|tegyen|csepegtes\w*|cseppents\w*|onts\w*|ontsd|potol\w*|potold|dose|dosing|give|gib|geben|dosier\w*)\b/;
/**
 * A DOSE IN LITRES (acrobot 58977): "Napi 2 liter kalkwasser-oldatot adagolj" carries no ml or drop and no bare count, and main let it through. A litre
 * amount is never a catalogue dose (the OS doses are ml or drops per litres), so a water volume with a period and a STRONG dosing verb (adagol-,
 * csepegtet-, cseppent-, dose, dosier-) is a dose that does not match. The weak verbs stay out: "pótol" is how the evaporated water is replaced
 * ("ha napi 3 litert pótolsz"), and "add"/"tegyél" name the top-off and the water change. THE WATER ITSELF IS NO DOSE: a volume whose noun, right
 * after it (or after one or two words: "2 liters of RO water"), is water or evaporation ("napi 2 liter vizet adagol az ATO", "2 liter RO-vizet", "párolgást") stays out. "water" and "wasser" only as a
 * whole word: "Kalkwasser" or "Seewasser-Konzentrat" is the dose, not the water. THE SIZE OF A TANK IS NO AMOUNT: the adjective "3000 literes rendszer" is not read as a litre
 * amount here, and "adagoló" (the device, "automata adagolók") is no verb; the first version stopped one stored answer on exactly these two. NOR IS
 * THE VOLUME A DOSE IS FOR: "100 literre", "100 literhez", "100 literenként" is a rate's water volume, read by `PER_VOLUME`, not a litre amount. Measured before the change on
 * the 254 stored question-set answers (12 274 sentences): one sentence met volume, period and a strong verb, and its volume was water.
 * THE WATER IS ONLY PLAIN WATER, AND A NAMED ADDITIVE OPENS THE RULE (barracuda on #134): the first water noun was "[a-z-]*viz", so "mészvizet" (the
 * Hungarian name of Kalkwasser) passed as water, and the two-word window read a target as the volume's noun ("2 liter kalkwassert a vízbe adagolj").
 * The water noun is now "víz" at the word's start or after a plain-water prefix (RO, ozmózis, desztillált, csap, édes, tiszta, feltöltő), and NOT a
 * target ("vízbe", "vízhez", "vízben", "vízre"). And a sentence that names an ADDITIVE (kalk-, but not "kalkul-"; mészvíz; -oldat-; adalék) is a dose with
 * a weak verb too ("Adj naponta 2 liter kalkwassert", "Pótolj naponta 2 liter mészvizet"), and no water noun takes it out ("2 liter kalkwasseres vizet").
 */
const STRONG_DOSING_VERB = /\b(?:adagol(?!o)\w*|csepegtet\w*|cseppents?\w*|dose[sd]?|dosing|dosier\w*)\b/;
/**
 * ONLY THE NOMINATIVE OR THE ACCUSATIVE IS AN AMOUNT GIVEN ("2 liter", "2 litert", "2 liters", "2 l"): every other case names the volume something
 * happens IN or ON, the system's size ("3000 literen a kézi napi adagolás gyorsan vállalhatatlan", the cron guard's run of 2026-11-20 22:15 UTC on
 * e91336c5, acrobot 59045), and so do the adjective ("3000 literes") and the rate ("100 literre", "literhez", "literenként"). A list of the forms that
 * ARE an amount, not of the ones that are not: a case ending nobody listed stays out instead of becoming a dose. THE "-NYI" FORM IS AN AMOUNT TOO
 * ("2 liternyi mészvizet", barracuda on #135), and so is the instrumental of a difference ("adagolj 2 literrel több kalkwassert"); the water
 * exception still takes a water noun after it out ("töltsd fel 2 literrel vizet").
 */
const LITRE_AMOUNT = new RegExp(`${NUM}\\s*(?:l(?:-?t|-nyi)?|ltr|liter(?:[ts]|e?nyi|rel)?|litres?)(?![a-z])`);
const WATER_VOLUME = new RegExp(
  `${NUM}\\s*(?:l|ltr|liter\\w*|litre\\w*)\\s+(?:[a-z-]+\\s+){0,2}` +
    `(?:(?:ro-?|ozmozis-?|desztillalt-?|csap|edes|tiszta|feltolto-?)?viz(?!(?:be|hez|ben|re|ra)\\b)[a-z]*|parolg\\w*|evapora\\w*|(?:ro-?)?(?:water|wasser)\\b)`
);
const ADDITIVE = /\b(?:kalk(?!ul)\w*|\w*meszviz\w*|\w*oldat\w*|adalek\w*)/;
const ACCUSATIVE_COUNT = new RegExp(`${NUM}-(?:a|e|o)?t\\b`);
const isGivenCount = (s: string) => DOSING_VERB.test(s) || ACCUSATIVE_COUNT.test(s);

/**
 * AN AMOUNT PER VOLUME ("100 literenként", "100 literre", "100 literhez"): with a period in the sentence, ANY other number
 * is a dose, even one followed by a word ("Hetente 1 jut 100 literre": the bare-count pattern sees no bare number
 * there, and main let it through before this change too; barracuda, #99). The adjective ("200 literes akvárium") is no
 * rate and stays out.
 */
const PER_VOLUME = new RegExp(`${NUM}\\s*(?:l|ltr|liter|litre)-?(?:enkent|re|ra|hez)\\b`);

/**
 * AN AMOUNT WITH NO UNIT THAT THE RULES ABOVE DO NOT SEE (barracuda, #183): written out ("Naponta ötöt adj.", "100 literre öt elég."), a digit that is only called enough ("Naponta 3
 * elég."), or a measure of the hand ("Naponta kortynyit"). Next to a period or an amount per volume it is a dose when it is the thing given: in the accusative, or where the
 * sentence, or its half, ends on it or says that it is enough. "Két alkalommal", "háromszor", "öt fok" are none of these. "Hét" is the week, and it counts only in a longer number;
 * "hat" is a verb and "fel" is "up" too ("hogyan hat", "jegyezd fel"), and they count right after the period or the volume.
 */
const TENS = "(?:tizen|huszon|(?:harminc|negyven|otven|hatvan|hetven|nyolcvan|kilencven)-?)";
const ENOUGH = "(?:is |a |mar )?(?:(?:eleg|elegendo|kell|jut|jar|javasolt|ajanlott|szukseges)\\b|jo\\s*(?:[.,;!?)]|$))";
const GIVEN_COUNT = new RegExp(
  `\\b(?:${TENS}?(?:egyet|kettot|harmat|negyet|otot|hatot|nyolcat|kilencet)|${TENS}hetet|tizet|huszat|harmincat|(?:negyven|otven|hetven|kilencven)et|(?:hatvan|nyolcvan)at|szazat|ezret|(?:mas)?felet|negyedet|(?:dupla|tripla)jat)\\b|` +
    // "28 °C-ot," is an ending, not a five
    `(?<!(?:\\b[a-z]{1,2}|\\d)-)\\b(?:${TENS}?(?:egy|ketto|harom|negy|ot|nyolc|kilenc)|${TENS}(?:hat|het)|tiz|husz|harminc|(?:negy|ot|het|kilenc)ven|(?:hat|nyolc)van|szaz|ezer|masfel|(?<=\\b(?:napi|naponta|heti|hetente|literre) )(?:fel|hat)|(?:dupla|tripla)ja)(?=\\s*(?:[.,;!?)]|$|${ENOUGH}))|` +
    `(?:(?<![a-z])${NUM}|[\u00bc-\u00be])\\s+${ENOUGH}|\\beleg(?:endo)?\\s+${NUM}\\s*(?:[.,;!?)]|$)|\\b(?:korty|csipet|loccs|lottyint|marek|marok|pipettanyi|(?:dupla|tripla)zd\\b)`
);
/**
 * "Adj bele bőven": the vague word right beside the verb that puts it in. Anywhere else in the sentence it says something else ("pótold az elpárolgott vizet, ez sokat segít",
 * "kicsit ingadozik"), and "pótol" and "tölt" are not these verbs: they are the evaporated water's (barracuda, #184).
 */
const PUTS_IN = "(?:adagol(?!as|o)[a-z]*|ad[jd][a-z]*|teg[yd][a-z]*|onts[a-z]*|csepegtes[a-z]*|cseppents[a-z]*)";
const VAGUE_WORD = "(?:boven|bosegesen|keveset|kicsit|sokat|amennyi)";
const INTO_IT = "(?:(?:bele|belole|hozza)\\s*,?\\s*)?";
const VAGUE_GIVEN = new RegExp(`\\b${VAGUE_WORD}\\s+${INTO_IT}${PUTS_IN}\\b|\\b${PUTS_IN}\\s*,?\\s*${INTO_IT}${VAGUE_WORD}\\b`);
/** "Hetente a víz negyedét cseréld le", "két teszt közül válassz egyet": a part of the water, or one of several. Where a dosing verb is there too, the number may be the dose. */
const NO_GIVING = /\b(?:cserel[a-z]*|(?:viz|reszviz)csere[a-z]*|kozul)\b/;
const PART_OR_ONE = /\b(?:egyet|felet|negyedet)\b/g;
const givenWithoutUnit = (s: string) => VAGUE_GIVEN.test(s) || GIVEN_COUNT.test(NO_GIVING.test(s) && !DOSING_VERB.test(s) ? s.replace(PART_OR_ONE, " ") : s);

/**
 * THE OPERANDS OF A SUM OF PURE NUMBERS ARE ARITHMETIC, NOT A DOSE ("2,5 × 7 = 17,5 liter", "2,5 x 7 = 17,5"): two numbers and a multiplication sign that
 * an equals sign and a number follow. ONLY THE LEFT SIDE IS TAKEN OUT, the result stays (barracuda on #122): "2 × 5 = 10-et" is still a dose, its "10-et" is a
 * counted thing given, and a first version that took the result too let it through. A result with a unit ("= 10 csepp") keeps its unit word and amount;
 * a result followed by a volume ("= 17,5 liter") is a volume and no count. A number with a UNIT on the left has no equals sign after it and is untouched
 * ("3 × 2 ml", "2 × 5 ml") (card 89a6ba86). THE APPROXIMATE SIGN "≈" IS AN EQUALS SIGN TOO ("3 × 7 ≈ 21 liter körüli tartállyal", acrobot 59095): the result
 * is still kept, so "2 × 5 ≈ 10-et" stays a counted thing given.
 */
const EQUATION = /(?<![\d.,])\d+(?:[.,]\d+)?\s*[\u00d7x*]\s*\d+(?:[.,]\d+)?(?=\s*[=\u2248]\s*\d)/g;

/**
 * A NUMBER MULTIPLYING A WORD IS AN OPERAND, NOT A COUNT ("Napi párolgás × 7 = a minimális heti tartálytérfogat, és ehhez adj még +20–30% tartalékot",
 * the run of 2026-11-20 22:19 UTC, acrobot 59046: the "7" read as a bare count next to "napi", "heti" and "adj"). A number right after or right before
 * a times sign ("×" or "*", not the letter x) with an equals sign following is taken out; what comes after the "=" stays, so "kupak × 2 = 6-ot" is
 * still a counted thing given.
 */
const WORD_PRODUCT =
  /[\u00d7*]\s*\d+(?:[.,]\d+)?(?=\s*=)|(?<![\d.,])\d+(?:[.,]\d+)?\s*[\u00d7*](?=\s*[a-z][^=]*=)/g;

/**
 * "SZOROZD MEG N-TEL" IS ARITHMETIC TOO, WHEN IT LEADS TO THE SIZE OF A TANK (card 9ae2a149; the question-set run of 2026-11-26 17:45 UTC on e224a1e8): "Szorozd meg
 * 7-tel: napi 3 liter -> egy hétre kb. 21 literes tartály lenne célszerű" sizes an ATO tank (3 litres a day, times 7 days, a 21 litre tank) and
 * lost the answer to `per-volume-count`: the "7-tel" read as a bare count next to "napi" and a volume. The same multiplier written with a
 * times sign ("napi 3 liter × 7 = 21 liter") already passes (`EQUATION`, `VOLUME_SUM`); this is the multiplier written as a verb phrase.
 * IT IS TAKEN OUT ONLY WHEN (barracuda on #151): (1) the same sentence carries a result marker (an arrow, "=" or "≈") and, after it, a number in
 * litres that belongs to a TANK noun ("21 literes tartály", "21 liter térfogatú tartályt", with the case endings): the result is the size of a
 * vessel, not an amount given. The top-off dispenses litres too, when it runs Kalkwasser, and "szorozd meg 7-tel: napi 3 liter Kalkwasser -> 21
 * liter" is a daily calcium hydroxide dose, so the litre number alone is no exemption; AND (2) the sentence has no LIME word (`LIME`: kalk-,
 * mészvíz, kalcium-hidroxid, with endings, whatever the case). A closed word list is a weak exemption, which is why it only comes IN ADDITION
 * to the tank noun, never instead of it. A recalculated dose has no tank result, so its count stays. The hyphen is any of the hyphens (the
 * answer used U+2011), the verb any form of "szoroz-". The characters are built from code points, not typed: an invisible or look-alike
 * character in the source is unreadable.
 */
const HYPHENS = "-" + String.fromCodePoint(0x2010) + String.fromCodePoint(0x2011);
const RESULT_MARKERS = "=" + String.fromCodePoint(0x2248) + String.fromCodePoint(0x2192);
const WORD_MULTIPLY = new RegExp(
  `\\bszoroz\\w*\\s+(?:meg\\s+)?\\d+(?:[.,]\\d+)?[${HYPHENS}](?:tel|val|vel|szel|szal)\\b` +
    `(?=[^${RESULT_MARKERS}]*[${RESULT_MARKERS}]>?[^0-9]*\\d+(?:[.,]\\d+)?\\s*(?:l|ltr|liter\\w*|litre\\w*)\\s+(?:[a-z-]+\\s+){0,2}tartaly\\w*)`,
  "g"
);
/** A LIME WORD (barracuda on #151): what the top-off dispenses in litres when it runs Kalkwasser; folded text, so the case and the accents are gone. */
const LIME = /kalk(?!ul)\w*|meszviz\w*|kalcium-?\s?hidroxid\w*|calcium-?\s?hydroxid\w*/;

/**
 * THE OPERANDS OF A SUM THAT COMES OUT IN LITRES ARE WATER VOLUMES, NOT A COUNT ("kb. 14 + tartalék = 18–20 liter lenne a kényelmes heti méret"): the cron
 * guard's run of 2026-11-20 21:45 UTC lost an answer on the size of a top-off reservoir to it, the "14" read as a bare count next to "napi 2 liter" and "heti"
 * (acrobot 58977). A number followed by one or more "+ <number or word>" or "× <number>" terms and then "= <number or range> liter" is taken out; the
 * RESULT stays, and it is a volume. A sum that comes out in anything else ("2 + 1 = 3 csepp", "= 10-et") is untouched, and so is a counted thing given
 * elsewhere in the sentence ("adj 3-at").
 */
const VOLUME_SUM =
  /(?<![\d.,])\d+(?:[.,]\d+)?(?:\s*(?:\+\s*(?:\d+(?:[.,]\d+)?|[a-z]+)|[\u00d7x*]\s*\d+(?:[.,]\d+)?))+(?=\s*=\s*\d+(?:[.,]\d+)?(?:\s*[-\u2013\u2014]\s*\d+(?:[.,]\d+)?)?\s*(?:l|ltr|liter\w*|litre\w*)(?![a-z]))/g;

/**
 * A NUMBER RANGE IS ONE NUMBER: "8-10 órás", "1-2 alkalommal", "5–10 ppm". Read as it stands, the range's first number
 * has no unit after it and looks like a bare count; the range carries its unit on its upper bound, which is what is
 * kept. A hyphen before a letter ("3-at") is no range and stays.
 */
const RANGE = /(?<![\d.,])\d+(?:[.,]\d+)?\s*[-\u2013\u2014]\s*(?=\d)/g;

/**
 * THE MARK OF A DOSE SENTENCE IS THE UNIT'S WORD, NOT THE NUMBER (barracuda,
 * #43 v3): "egy csepp", "három cseppet", "pár ml-t" carry no digit. A unit
 * word next to a volume or a period makes the sentence a dose statement, and
 * one without a digit amount can never match. "adag" only as a count
 * ("adagot"), not "adagolás"; "dose" is a verb too, so it needs a number.
 * THE PLURAL NOMINATIVE "pumpák" IS THE EQUIPMENT NOUN ("hordók, pumpák, keverőtartály"), not a dose: nothing is dosed in the plural nominative, and
 * the question-set run of 2026-11-17 17:45 UTC lost an answer to it (card 15e38019). "pumpa", "pumpát", "pumpával" and the plural
 * accusative stay unit words; with a digit the unit is `OTHER_UNIT`'s and is not touched.
 */
const UNIT_WORD =
  /\b(?:ml|milliliter\w*|millilitre\w*|drops?|csepp\w*|tropfen|capful\w*|caps?|scoops?|spoons?|teaspoons?|tablespoons?|tsp|g|gramm?\w*|grams?|kupak\w*|merokanal\w*|kanal\w*|messloffel|loffel|adag(?:ot|ok|okat|ban|nyi)?|portions?|pumps?|pumpa(?!k\b)\w*|tablet\w*|kapszul\w*)\b/;

/**
 * WHAT A PORTION OF WATER DOES TO THE SALT IS NO DOSE: "hiba esetén egy teljes heti adag édesvíz jelentősen csökkentheti a sótartalmat" cost an answer about the size of a top-up
 * tank (the question-set run of 2026-12-24 18:37 UTC). The word "adag" goes only when the sentence says just that and ENDS there: "Naponta egy adag víz, benne feloldott aminosav
 * kell" and "egy adag RO víz kalkwasserrel telítve" give a product with the water (barracuda on #188). Every number in the sentence stays.
 */
const WATER_PORTION =
  /\badag(?=\s+(?:(?:tiszta|tisztitott|friss|ro)[\s-]+)?(?:edesviz|ozmozisviz|ozmoviz|csapviz|viz)\s+(?:(?:jelentosen|erosen|gyorsan|hirtelen|veszelyesen)\s+)?(?:csokkent|higit|felhigit|kihigit|levisz|levihet|lehuz)[a-z]*\s+(?:a|az akvarium)\s+(?:sotartalm|sokoncentracio|sossag)[a-z]*\s*$)/g;

/**
 * THE PUMP AS EQUIPMENT IS NO UNIT WORD (card 89a6ba86; acrobot 58779, the question-set run of 2026-11-20 20:15 UTC). "Ha automatizálsz (ATO, adagoló pumpa,
 * vezérlő, ...), a napi manuális munka nem feltétlen sok" lost a 5467-character answer: "pumpa" (the singular NOMINATIVE, the device) stood next to "napi" and was
 * read as a dosing-pump unit. The singular nominative is the unit of a dose only after a QUANTITY: "egy pumpa", "két kis pumpa" ("Egy pumpa naponta elég 100
 * literre"). With none of the quantity words (egy, két, három ... fél, pár, több, néhány) ANYWHERE EARLIER IN THE SENTENCE it is the device, and a sentence that
 * names a device next to a period ("az ATO pumpa naponta kétszer indul") is no dose. THE BOUNDARY IS THE START OF THE SENTENCE, NOT A WINDOW (barracuda, #125): a window of
 * a few words let "Naponta egy jó nagy kézi pumpa 100 literre" through, three adjectives between the quantity and the pump, and a tolerance on the pass side opens to a leaking dose.
 * The price is on the stop side: a sentence with a quantity word before a device-pump ("Több eszköz van, az ATO pumpa naponta kétszer indul") still stops. ONLY the bare nominative `pumpa`: "pumpát", "pumpával", "pumpákat" and the
 * plural accusative stay unit words (something given), and a number with "pumpa" is `OTHER_UNIT`'s and is not touched. A dose sentence cannot meet this exception:
 * it needs a quantity before the pump, and then the exception does not apply.
 */
const QUANTITY_WORD = "(?:egy|ket|ketto|harom|negy|ot|hat|het|nyolc|kilenc|tiz|fel|par|tobb|nehany)";
const EQUIPMENT_PUMP = new RegExp(`(?<!\\b${QUANTITY_WORD}\\b.*)\\bpumpa\\b`, "g");

/**
 * A CAPITAL "G-" WITH A WORD AFTER IT IS A NAME, NOT A GRAM ("Reefer XXL / Peninsula / G-széria", acrobot 59095): two of the seven false replacements on the
 * 327 stored answers read the series name as the gram unit next to a litre volume or "napi". The mark of the name is the LETTER ITSELF: the gram is
 * always a small "g", so this is read on the raw sentence, before `fold` lowercases it, and a small "g-" stays the unit whatever follows. Two versions
 * that read the context instead leaked (barracuda on #136): a closed list of case endings ("g-ig" missing) and then a quantity word before it
 * ("másfél", "húsz", "tizenöt" are no `QUANTITY_WORD`). After a digit or a quantity word earlier in the sentence the capital G is the unit
 * too ("Napi 5 G-ot" stays `OTHER_UNIT`'s; barracuda on #136 v3); that only widens the stop side. The name's "G" becomes "§", which no pattern reads.
 */
const SERIES_G = /\bG-(?=\p{L})/gu;
const QUANTITY_BEFORE = new RegExp(`\\d|\\b${QUANTITY_WORD}\\b`);
const markSeriesNames = (raw: string) =>
  raw.replace(SERIES_G, (match, offset: number) =>
    QUANTITY_BEFORE.test(fold(raw.slice(0, offset))) ? match : "\u00a7-"
  );

/**
 * The pack's reach or content, not a dose: a PACK NOUN only. "elég", "enough",
 * "reicht" are measure words a dose sentence uses too ("3 csepp elég";
 * barracuda, #43 v4), so they let nothing through.
 */
const REACH =
  /\b(?:bottles?|flasche|flakon\w*|uveg\w*|kiszereles\w*|tartalom|inhalt|contents?)\b/;
/**
 * THE PACK'S NOUN DOES NOT EXCUSE AN AMOUNT THAT IS GIVEN (found on 2026-12-24 while measuring t-20261224-ai-adagor-hamis): "Adj 5 ml-t 100 literre, a flakont rázd
 * fel" and "Tegyél 5 ml-t az akváriumba a flakonból" left, because the sentence has no period and names the bottle. An amount beside a dosing verb, the aquarium as
 * its target, or a rate ("5 ml 100 literre", "5 ml / 100 l") is a dose whatever else the sentence names. "Az 500 ml-es flakon 10 000 literhez elegendő" stays a reach.
 * "Az árát nem látom a rendszerben" is the shop's system, not the aquarium, and "adagolókupak" is a device.
 */
const RATE = new RegExp(`${NUM}\\s*(?:ml|csepp\\w*|drops?)(?:-?t)?\\s*(?:\\/\\s*\\d|(?:[a-z]+\\s+)?${NUM}\\s*(?:l|liter)-?(?:re|enkent)\\b)`);
/**
 * HALF A BOTTLE IS AN AMOUNT TOO (acrobot 80353): "Fél üveg 100 literre" left, because "üveg" made it a pack's reach. A part of a pack beside the water, the aquarium,
 * a dosing verb or how often is a dose; a whole one only beside a rate or the aquarium, and not where it says how long or how far it lasts ("Egy üveg 2000 literre elég").
 */
const PACK = "(?:kis |nagy |teljes |egesz )?(?:uveg|flakon|flaska|palack|tubus|doboz|zacsko|kupak|ampulla)(?:nyi(?:t|val)?|[gnbzk](?:al|el)|val|et|ot|t)?";
const PART_OF_A_PACK = new RegExp(`\\b(?:fel|negyed|harmad|haromnegyed|ketharmad|masfel|1/[2-4])[ -]?${PACK}\\b|\\b(?:uveg|flakon|flaska|palack|tubus|doboz|zacsko|kupak|ampulla) (?:fel|negyed|harmad|haromnegyed|ketharmad)(?:et|at)\\b`);
const WHOLE_PACK = new RegExp(`\\b(?:${QUANTITY_WORD}|\\d+)\\s+${PACK}\\b(?! (?:kozott|koze|mogott|moge|mellett|elott)\\b)(?! (?:medence|akvarium)\\b)`);
const PER_WATER = new RegExp(`${NUM}\\s*(?:l|liter)-?(?:re|hez|enkent)\\b`);
/**
 * A PORTION OF FOOD is no dose: "A felnőtteknek általában napi 1–2 kis adag elég: annyit adj, amennyit rövid idő alatt maradéktalanul megesznek" (clownfish, 2026-12-24). It says what they
 * eat up, or it tells to feed or names the food ("Naponta kétszer etess kis adagot.", "Napi 1–2 kis adag eleség elég a halaknak.": acrobot 80897), and every word of it is on this
 * list: a product, a coral, a unit or a water volume is not. "Napi 2 kis adag elég a halaknak." says none of these, and a medicine's dose would read the same.
 */
const FEEDING =
  /^(?:az?|es|de|is|vagy|hogy|halak(?:nak|at)?|halnak|(?:felnott|kifejlett)(?:eknek|ek)?|fiatal(?:oknak|ok|abbaknak)?|oket|nekik|altalaban|napi|naponta|naponkent|egyszer|ketszer|haromszor|egy|ket|harom|kis|kisebb|adag(?:ot|ban|okban|okat)?|eleg|elegendo|annyi(?:t|val)?|csak|adj|adjal|adni|etesd|etess|etetni|amennyit|amit|rovid|ido|par|nehany|perc|percen|belul|alatt|maradektalanul|teljesen|gyorsan|egyszerre|inkabb|tobbszor|apro|ne|maradjon|(?:eleseg|eledel|haltap)(?:[eo]?t|b[eo]l)?|aljzat(?:on|ra)|aljan|vizben|(?:akvarium|medence)(?:ban|ben))$/;
/** "megesznek", "elfogyasztanak" (stopped on 2026-12-24 with gpt-6.2-sol), "felfalnak". */
const EATS_UP = /^(?:(?:meg|fel)esz(?:ik|nek|i)|(?:el)?fogyaszt(?:anak|jak|ja)|felfal(?:nak|jak|ja)?)$/;
const FEEDS = /\b(?:etes[sd]|etetni|(?:eleseg|eledel|haltap)[a-z]*)\b/;
const FISH = /\bhal(?:ak|aknak|nak|at|akat)?\b/;
/** `answer`: corals eat too, so a portion that does not say it is the fish's is one only where no coral and no found product is spoken of (barracuda on #175). */
function isFeeding(s: string, after: string, answer: string, names: readonly string[]): boolean {
  if (!FISH.test(s) && (/korall|polip|\b[sl]ps\b/.test(fold(answer)) || saysAnyOf(answer, names))) return false;
  const ofFood = (text: string) => (text.match(/[a-z]+/g) ?? []).every((word) => FEEDING.test(word) || EATS_UP.test(word)) && !/\d{2}/.test(text);
  const eatsUp = (text: string) => (text.match(/[a-z]+/g) ?? []).some((word) => EATS_UP.test(word));
  // "Kifejlett halaknak általában napi 1–2 kis adag elég; egyszerre csak annyit adj, amennyit ... elfogyasztanak": a semicolon parts them (acrobot 80716)
  // but feeding said in the next sentence is no word on this one: "A Cupramine gyógyszer. A halaknak napi 2 adag elég. Naponta kétszer etess." (barracuda on #185)
  return ofFood(s) && (FEEDS.test(s) || eatsUp(s) || (FISH.test(s) && eatsUp(after) && ofFood(after)));
}
/**
 * ADVICE ABOUT DOSING WITH NO AMOUNT IN IT tells no dose: "más adag kell egy alacsony szint korrigálásához, mint a napi fogyás pótlásához" cost two of three good answers on calcium
 * (acrobot 80686, 2026-12-24). EVERY WORD IS ON THIS LIST, and none of them is a number, a part, a comparison, a unit, a vessel or a time of the day. The other way round, a list
 * of the amounts written in words, let 13 of 73 out when it was tried: "a napi adag egyharmada", "hatoda", "az egész tasak". A word we do not know is a refusal too many.
 *
 * AND IT MAY NOT POINT AT AN AMOUNT BESIDE IT: "Napi adag:" over "- egy kupak", and "Az Energyből öt cseppet adj a vízhez. Ez a napi adag." went out, because the guard reads each
 * sentence alone (barracuda on #178). So it says what the dose depends on, and points at nothing; or it stands after a dose that was just confirmed, with nothing but such words
 * between ("A termék címkéje az irányadó. Ne lépd túl a napi adagot."), and opens no list.
 */
const ADVICE = new RegExp(
  `^(?:az?|es|vagy|de|hogy|ha|mert|is|mint|nem|ne|csak|pedig|majd|igy|ez|ezt|azt|ehhez|mas|mindig|soha|elobb|eloszor|altalaban|altalanos|nelkul|ki|be|meg|fix|napi|heti
  |adag(?:ot|ja|jat|od|odat|okat?|olas[a-z]*)?|kell|szukseges|fugg|fuggoen|hatarozza|szabja|adja|allits|allitsd|hagyd|igazitsd|szamold|kerdezd|kerdezz|figyeld|latsz|tudjuk|tudom|megadni
  |mer(?:es|ese|esi|esek|esed|essel|t|heto|j|d|ve|juk|ni)|alapjan|szerint|alatt|elott|utan|kozben|potold|potlas[a-z]*|fogyas[a-z]*|korrekcio[a-z]*|korrigal[a-z]*|csokkenest?|valtozast?|tartas[a-z]*
  |alacsony|magas|megfelelo|stabil|tenyleges|aktualis|kivant|mert|fenntarto|pontos|gyartoi?|gyarto[a-z]*|forgalmazo[a-z]*|cimke[a-z]*|cimken|utmutato[a-z]*|ajanlas[a-z]*|keszitmeny[a-z]*|termek[a-z]*|tomenyseg[a-z]*
  |(?:viz)?terfogat[a-z]*|akvarium(?:ban|od|odban|hoz|odhoz|tol|a)?|tengeri|korallos|korallok?|rendszer(?:ben|ed|edben)?|(?:kalcium|magnezium|jod|nitrat|foszfat|kh|nyomelem|karbonatkemenyseg)(?:ot|t|nak|szint[a-z]*)?|szint(?:et|je|tol|hez)?
  |fokozatosan|ovatosan|lassan|kollega[a-z]*|kollegank|segit|ismerete|iranyado)$`.replace(/\s+/g, "")
);
/** "egy alacsony szint", "az egyszeri korrekciót": no count of the dose. "Lépd túl" is advice only with its "ne". */
const NO_COUNT = /\bne lepd tul\b|\begy (?=(?:alacsony|magas|adott|konkret|megfelelo) szint)|\begyszeri (?=korrekcio)/g;
const DEPENDS = /\b(?:fugg|fuggoen|hatarozza|szabja|mer(?:es|ese|esi|esek|esed|essel|heto|j|d|ve)|fogyas[a-z]*|mert (?:[a-z]+ )?(?:fogyas|szint|(?:kalcium|magnezium|jod|nitrat|foszfat|kh)szint)[a-z]*)\b/;
const POINTS = /\b(?:ez|ezt|igy|ehhez)\b|:[\s*_]*$/;
// "½" is no letter and no digit: nothing but letters and the marks of a sentence
const isAdvice = (s: string): boolean => /^[a-z\s.,;:!?()"'„”–—-]*$/.test(s) && (s.replace(NO_COUNT, " ").match(/[a-z]+/g) ?? []).every((word) => ADVICE.test(word));
/**
 * "NINCS MINDEN TENGERI AKVÁRIUMRA ÉRVÉNYES HETI ADAG" says that there is no dose, and stopped three answers of 60 (card c5c07674, 2026-12-24). Every word of it is told here, and
 * after its colon only what a dose depends on: "...: egy kupak" is none of these words. And as the guard reads each sentence alone, no other sentence may give something it would let
 * go by itself (`givesUnread`): "Nincs mindenkire érvényes heti adag. Öt cseppet adj." stopped for this sentence only.
 */
const NO_COMMON_DOSE =
  /^\s*(?:(?:az? )?(?:jod|aminosav|kalcium|magnezium|nyomelem|vitamin)[a-z]*,? (?:eseten |eseteben )?)?(?:nincs|nem letezik) (?:olyan )?(?:mindenkire|(?:minden|barmely) (?:(?:tengeri|korallos) )?(?:akvariumra|rendszerre|termekre|(?:[a-z]+[ -])?keszitmenyre)) ervenyes (?:napi|heti) adag\s*(?:$|:\s*([a-z][a-z\s,-]*)$)/;
const WHY_NOT = /^(?:koncentracio[a-z]*|gyakorisag[a-z]*|termekenkent|rendszerenkent|akvariumonkent|elter(?:o|nek|het)?|jodszint[a-z]*)$/;
const saysThereIsNone = (s: string): boolean => {
  const told = NO_COMMON_DOSE.exec(s);
  return told !== null && (told[1]?.match(/[a-z]+/g) ?? []).every((word) => (ADVICE.test(word) && !/^(?:ez|ezt|igy)$/.test(word)) || WHY_NOT.test(word));
};
const INTO_THE_WATER = /\b(?:akvarium(?:od)?ba|medencebe|rendszerbe|sz?umpba|tartalyba|vizbe)\b/;
const givesAPack = (s: string) =>
  (PART_OF_A_PACK.test(s) && (PER_WATER.test(s) || AQUARIUM_TARGET.test(s) || DOSING_VERB.test(s) || HOW_MUCH.test(s) || timedOrPerVolume(s))) ||
  (WHOLE_PACK.test(s) && (PER_WATER.test(s) || AQUARIUM_TARGET.test(s)) && !/\b(?:eleg\w*|kitart\w*|futja|jo|valo)\b/.test(s) &&
    // "Önts két flakont az akváriumba, két hétig tart" gives it all the same, and so does "Két flakon kell az akváriumba, és két hétig tart"
    (DOSING_VERB.test(s) || INTO_THE_WATER.test(s) || !/\b(?:szol|ad ki|tart)\b/.test(s)));
/** Any word that begins like a number, a fraction sign, or a share. Wide on purpose ("hatóanyag" is one): it only takes the way out of `saysThereIsNone` away. */
const NUMBER_LIKE =
  /[\u00bc-\u00be\u2150-\u215e]|\b(?:egy(?!utt)|ket|har[mo]|negy|ot|hat|het(?!i\b|ente\b|enkent\b)|nyolc|kilenc|tiz|husz|szaz|ezer|ezr|fel|par|tobb|nehany|tucat|masfel|dupla|tripla|teljes|egesz)/;
const PACK_LIKE = /\b(?:uveg|flakon|flaska|palack|tubus|doboz|zacsko|kupak|ampulla|pipetta|fecskendo|csipet|marek|csepp)/;
/** Telling somebody to put it in, whatever the amount is called ("Naponta adj bele bőven"). "Ne kezdd el találomra adagolni" and the noun "adagolás" tell nobody to. */
const GIVES = /\b(?:adagol(?!as|o)|ad[jd]|adni|adhat|teg[yd]|tenni|tehet|tolt|ont|rak[dj]|csepeg|cseppent|potold|potolj|hasznal[dj]|keverj|keverd|novel|emel)/;
const DO_NOT = /\bne (?:(?:kezd[a-z]* (?:el|bele)|talalomra) ){0,2}adagol[a-z]*/g;
/**
 * A sentence that may give something the guard does not read as a dose by itself: "Öt cseppet adj", "- öt", "A legtöbb akváriumban ez három", and with a period or a water volume
 * too, when the number is written out: "Naponta ötöt adj", "100 literre öt elég", "Naponta a dupláját add" (barracuda, #183). What stays: a sentence that gives nothing, and a
 * period or a volume with digits, which the guard checks.
 */
const givesUnread = (s: string): boolean => {
  if (saysThereIsNone(s)) return false;
  if (NUMBER_LIKE.test(s) || PACK_LIKE.test(s)) return true;
  const digits = /\d/.test(s);
  return !(digits && timedOrPerVolume(s)) && (digits || GIVES.test(s.replace(DO_NOT, " ")) || UNIT_WORD.test(s.replace(/\badag[a-z]*/g, " ")));
};
const givesAnAmount = (s: string, amounts: number) => amounts > 0 && (DOSING_VERB.test(s.replace(/\badagolo\w*/g, " ")) || AQUARIUM_TARGET.test(s.replace(/\brendszerben\b/g, " ")) || RATE.test(s));

/**
 * MARKDOWN EMPHASIS IS NO TEXT (ai-doseguard-negyedik-kor-20261123; acrobot 59095): "egy hétre: 2 × 7 = **14 liter**" kept its "2" as a bare count
 * next to "napi 2 liter", because the equation reads "= <digit>" and found "= **". Measured on the 327 stored question-set answers: the bold mark
 * stood between the equals sign and the result in two of the seven false replacements. The doubled marks ("**", "__") are taken out before any
 * reading; a single "*" stays, it is also a times sign.
 */
const EMPHASIS = /\*\*|__/g;

/**
 * A LIST NUMBER AT A LINE'S START IS NO AMOUNT ("1. Egy hétig kézzel pótold ...", "2) Hetente ..."): a number of one or two digits, a point or
 * a bracket, a space and then a LETTER (or the bold mark), after the bullet if there is one. A decimal point has no space after it ("1.5 ml"),
 * and a number followed by another digit or a unit is no marker, so an amount or a given count stays what it was. Measured on the main: the
 * marker counted as the bare count of the sentence and, next to "naponta" and "pótol-", made a given-count (card 15e38019).
 */
const LIST_MARKER = /^\s*(?:[-*\u2022]\s*)*\d{1,2}[.)]\s+(?=[a-z*_])/;

/**
 * The answer's sentences; a decimal point is no end, and neither is the point of a common abbreviation ("pl.", "kb.",
 * "stb.", "ill.", "vö.", "ún.", "max.", "min.", "e.g.", "approx."). The cron guard's run of 2026-11-20 21:30 UTC lost a 4065-character nitrate
 * answer to the split at "pl.": "Vegyél ki ... a teszt fiolájába (pl. 5 vagy 10 ml, amit a teszt ír)" reached the guard as "5 vagy 10 ml, amit a teszt
 * ír)", the vial it is measured into cut away (acrobot 58933). A longer sentence only gives the guard more to read: a period or a volume earlier in it
 * still counts.
 */
const ABBREVIATION_POINT = /(?<![\p{L}])(?:pl|kb|stb|ill|v\u00f6|\u00fan|max|min|approx|ca|e\.g|i\.e)\.(?=\s)/giu;
/** The mark inside a product's name ends no sentence: "Xepta NP-Out! nitrát", "Coral Wow! adagja", "Dr. Bassleer". Only a capitalised word of the name proper (before " - "), written
 * as the name writes it, and only where a small letter or the name's own next word follows: "Használd az NP-Out! Naponta ..." is two sentences. */
function keepNameMarks(text: string, names: readonly string[]): string {
  for (const name of names)
    for (const [, word, mark, next] of name.split(" - ")[0]!.matchAll(/(?<![\p{L}\d-])(\p{Lu}[\p{L}-]+)([.!])(?:\s+(\p{L}+))?/gu))
      text = text.replace(new RegExp(`(?<![\\p{L}\\d-])${word}[${mark}](?=[*_]*[ \\t]+(?:\\p{Ll}${next === undefined ? "" : `|${next}(?!\\p{L})`}))`, "gu"), word! + (mark === "!" ? "\uFE57" : "\u2024"));
  return text;
}
function sentences(text: string, names: readonly string[] = []): string[] {
  return keepNameMarks(text, names)
    .replace(ABBREVIATION_POINT, (m) => m.slice(0, -1) + "\u2024")
    .split(/(?<!\d)[.!?;](?!\d)|\n/)
    .map((s) => s.replace(/\u2024/g, ".").replace(/\uFE57/g, "!"))
    .filter((s) => s.trim() !== "");
}

/**
 * A TEST STEP'S AMOUNT IS NO DOSE (acrobot 58933): "Vegyél ki 5 vagy 10 ml akváriumvizet a teszt fiolájába", "Cseppents 5 cseppet a mintához", "Töltsd a
 * küvettát 10 ml-ig". THE SYRINGE IS NO TEST VESSEL: it is the usual tool to dose a supplement ("Mérj ki fecskendővel 10 ml-t, és csepegtesd az
 * áramlásba"; barracuda on #132), so it is not on the list. A sentence that names a TEST VESSEL or the SAMPLE (fiola, küvetta, kémcső, minta, mintavétel) and has NO period, NO water
 * volume and NO aquarium as the target (akváriumba, medencébe, rendszerbe, sumpba/szumpba, tartályba, vízbe, áramlásba, technikába; barracuda on #132 for
 * the last four) is the measurement, not something the aquarium gets. A dose
 * sentence cannot meet it: it says when (a period) or how much water (a volume) or where (the aquarium); "Tegyél 5 ml-t a mintavétel után az akváriumba"
 * names the aquarium and stays a dose. The words are read after `fold` (no accents).
 * THE VESSEL IS OFTEN THE SECOND HALF OF A COMPOUND: "Mérőfiolába pontosan kimérsz egy adott mennyiségű akváriumvizet (pl. 5 vagy 10 ml)" lost an answer in
 * the cron guard's run of 2026-11-20 21:45 UTC (acrobot 58977), the word boundary before "fiol" missing inside "merofiolaba". The vessel words (fiola, küvetta,
 * kémcső, and "tesztcső": "akváriumvizet a tesztcsőbe (pl. 5 vagy 10 ml)", acrobot 59095) match INSIDE a word too; the sample words stay whole words, and the syringe and the measuring cup stay off the list (they dose).
 */
const TEST_VESSEL =
  /\b(?:[a-z]*(?:fiol|kuvett|kemcso|tesztcso)\w*|(?:[a-z]*viz)?mint(?:a|aba|ahoz|abol|at|aval|avetel\w*|aviz\w*)|vial\w*|cuvette\w*|test tube\w*|sample\w*|probe\w*)\b/;
/**
 * THE SAMPLE EXCUSES ITS OWN AMOUNT ONLY (barracuda on #168): "A minta alapján adj 5 ml-t", "Vízmintavétel után adj 10 csepp Energyt" named it as the reason or the time,
 * and an invented dose left. So the amount is the sample's ("5 ml vízmintát"), alone in its sentence, or it goes INTO it ("a mintához cseppents 5 cseppet"). A vessel
 * is not a reason: it stays as it was.
 * "INTO THE SAMPLE" HAS TO BE FOLLOWED BY THE GIVING OR BY A STOP (barracuda on #168, second round): "a vízmintához képest adj 5 ml-t", "a mintához igazodva" compare. And no
 * second amount beside it, written out or not: "a mintához cseppents 5 cseppet, majd adj 10 ml AMIN-t", "végy 5 ml vízmintát, majd adj tíz csepp AMIN-t".
 */
const VESSEL = /\b(?:[a-z]*(?:fiol|kuvett|kemcso|tesztcso)\w*|vial\w*|cuvette\w*|test tube\w*)\b/;
const INTO_SAMPLE =
  /\b(?:[a-z]*viz)?minta(?:viz)?(?:ba|hoz|be|hez)\b(?=\s*(?:$|[,:()\d\u2013-]|(?:es|vagy|majd|eloszor|ezutan|egyenkent|pontosan|ovatosan|lassan|meg|most|szamolj|adagolj|kell|kerul|megy|cseppents|cseppentesz|csepegtess|csepegtetsz|csepegtesd|adj|adsz|adunk|tegyel|teszel|tolts|toltesz|onts|ontesz|keverj|keversz)\b))|\b(?:add|put|drip|pour|give|mix)\b[^,;]*\b(?:into|to) (?:the |your |a )?(?:water )?(?:sample|probe)\b/;
const SAMPLE_AMOUNT = new RegExp(`${NUM}\\s*(?:ml|csepp\\w*|drops?)\\s+(?:of (?:the |your )?)?(?:[a-z]*viz ?|water |akvariumi |tiszta )?(?:minta(?:t|viz(?:et)?)?|samples?|probe)\\b`);
const SAMPLE_OWN = new RegExp(SAMPLE_AMOUNT.source, "g");
/** "cseppents" is the verb, not the unit. */
const ONE_AMOUNT = (s: string) => {
  const amounts = [...s.matchAll(AMOUNT)].length;
  const unitLeft = UNIT_WORD.test(s.replace(SAMPLE_OWN, " ").replace(AMOUNT, " ").replace(/\bcsepp(?:ents|entesz)\b/g, " "));
  return amounts === 1 && !unitLeft;
};
const measuresTheSample = (s: string) => VESSEL.test(s) || ((INTO_SAMPLE.test(s) || SAMPLE_AMOUNT.test(s)) && ONE_AMOUNT(s));
/**
 * A TEST STEP THAT NAMES A PRODUCT WE FOUND GIVES THAT PRODUCT (barracuda on #168): "a vízmintához cseppents 5 csepp AMIN-t". A test kit is the exception, its steps are about
 * itself. Which of the name's words count: `product-name-words.ts`.
 */
const TEST_KIT = /\b(?:teszt\w*|\w*teszt|test\w*|reagens\w*|reagent\w*|kemcso\w*|kuvett\w*|fiola\w*|refrakto\w*|foto\w*|checker|profi)\b/;
const namesAHit = (raw: string, names: readonly string[]): boolean => names.some((name) => !TEST_KIT.test(fold(name)) && namesProduct(raw, name));
const AQUARIUM_TARGET =
  /\b(?:akvarium(?:ba|odba|ban|hoz|ra)|medence(?:be|ben|hez|re)|rendszer(?:be|ben|hez)|sz?ump(?:ba|ban|hoz)|tartaly(?:ba|ban)|tank(?:ba|ban)|viz(?:be|hez)|aramlas\w*ba|technik\w*(?:ba|ban)|(?:into|to|in) (?:the |your )?(?:tank|aquarium|system|sump|water|flow))\b/;
/**
 * THE TEST NAMES THE SAMPLE WITHOUT A VESSEL WORD TOO (acrobot 59046, the run of 2026-11-20 22:19 UTC): "Felveszel pontosan annyi vizet, amennyit a
 * teszt előír (pl. 5 vagy 10 ml)". The water TAKEN ("vizet", "akváriumvizet") with the test as the one that says how much ("a teszt előír / ír /
 * kér") is the sample, but only with NO dosing verb and NO named additive in the sentence ("Ha a teszt alacsonyat ír, 200 ml mészvizet" is an elliptic
 * dose; barracuda on #135), and the water is plain or the aquarium's ("akváriumvizet"), never "mészvizet": "Adagolj 5 ml-t, ha a teszt kéri, és cserélj vizet" names a test and water
 * too, and its verb gives something.
 */
const TEST_SAYS = /\bteszt\w*\s+(?:[a-z]+\s+)?(?:eloir|ir|ker)\w*/;
// plain water or the aquarium's water only, as in WATER_VOLUME: "mészvizet" is Kalkwasser (barracuda on #135)
const WATER_TAKEN = /\b(?:ro-?|ozmozis-?|desztillalt-?|csap|edes|tiszta|feltolto-?|akvarium|tenger|minta)?vizet\b/;
/**
 * AND THE LEAFLET SAYS IT AS WELL AS THE TEST (acrobot 80348): "Vegyél pontosan annyi vizet, amennyit az útmutató ír (pl. 5 vagy 10 ml)" cost a 3700-character answer
 * on measuring nitrate. The leaflet may be an additive's, so the sentence has to say that it is the WATER's amount, in the bracket right after it, and end there:
 * "... és keverj el benne 10 ml AMIN-t", "... (pl. 5 ml), és locsold a korallok fölé" say another thing (barracuda on #168).
 */
const LEAFLET_SAYS_WATER =
  /^(.*)\bannyi (?:akvarium|tenger|minta)?vizet,? amennyit (?:az? )?(?:[a-z]+ )?(?:utmutato|leiras|utasitas|tajekoztato)\w* (?:ir|eloir|ker|megad|mond) ?\((?:pl\.?|peldaul|kb\.?)? ?\d+(?:[.,]\d+)?(?: ?ml)?(?: ?(?:vagy|-|\u2013) ?\d+(?:[.,]\d+)?)? ?ml\)[\s:]*$/;
const waterTheLeafletSays = (s: string): boolean => {
  const before = LEAFLET_SAYS_WATER.exec(s)?.[1];
  return before !== undefined && !/\d/.test(before) && !UNIT_WORD.test(before);
};
/**
 * ANY TARGET THAT IS NOT A VESSEL MAKES THE AMOUNT A DOSE (ai-doseguard-tesztlepes-celpont-20261123; barracuda on #136, acrobot 59240): the target
 * list above is closed, and every place missing from it leaked through the test-step exception ("Tegyél 5 ml-t a fiolából a refugiumba /
 * kalkreaktorba / karanténba / sumpba", "a küvetta tartalmát, 10 ml-t, a vízcserélő hordóba" all passed on main 8ded915; "sump" never matched,
 * the pattern read "s[uz]ump"). So the rule is turned round: a word with a target ending (-ba/-be, -ban/-ben, -hoz/-hez, -ra/-re) or an English
 * "into/to the <word>" must be a test vessel or the sample, or the sentence is no test step. A new place is a target without being listed. THE
 * ENDING AFTER A HYPHEN TOO: an abbreviation or a foreign word takes its case with a hyphen ("az ATO-ba", "a DSB-be", "sump-ba"), and kalkwasser
 * through the ATO is a real dosing route (barracuda on #137). Measured
 * before the change on the 327 stored answers: six sentences pass as a test step, and none of them has another target word.
 * ONLY THE ENDINGS THAT SAY WHERE TO (ai-doseguard-celpont-iranyrag-20261123): the question-set run of 2026-11-23 10:15Z lost an answer to
 * "a tesztfiolába (pl. 5 vagy 10 ml - a teszt leírásában benne van)": "leírásában" (-ban: in, not into) read as a target. The locative
 * endings say where, not where to ("általában", "összhangban", "fényben"), so they no longer count; the into, onto and to endings do
 * (-ba/-be, -ra/-re, -hoz/-hez), on a stem of three letters or more ("hiba" is a word, not a case; "erre", "arra" fall out). Onto stays
 * because it names where a dose goes ("csepegtesd a korallra", barracuda on #144). The aquarium's own places in the locative stay on the
 * closed list above ("medencében", "sumpban").
 */
const TARGET_WORD = /\b(?:[a-z]{3,}|[a-z0-9]+-)(?:ba|be|ra|re|hoz|hez)\b|\b(?:into|to)\s+(?:(?:the|your|a)\s+)?[a-z]+/g;
const namesOtherTarget = (s: string) => [...s.matchAll(TARGET_WORD)].some((m) => !TEST_VESSEL.test(m[0]));
const isTestStep = (s: string, volumes: number, periods: number, raw: string, names: readonly string[]) =>
  !namesAHit(raw, names) &&
  (measuresTheSample(s) ||
    (((TEST_SAYS.test(s) && WATER_TAKEN.test(s)) || waterTheLeafletSays(s)) && !DOSING_VERB.test(s) && !ADDITIVE.test(s))) &&
  volumes === 0 &&
  periods === 0 &&
  !AQUARIUM_TARGET.test(s) &&
  !namesOtherTarget(s);

/**
 * THE PACK SIZE IN THE PRODUCT'S OWN NAME IS NO DOSE (card c5c07674; acrobot 80074, 80090). "Az Aquaforest Energy 50ml közeli lejáratú árát most nem látom"
 * was replaced by the dosage refusal in 11 of 12 answers to a price or stock question: the "50ml" of the name read as an amount. Measured on the 1983
 * active products of the test OS: the full name in a plain price sentence set the guard off for 508 of them.
 *
 * WHAT IS TAKEN OUT: the full name of a hit as it stands, and a size the hit's name carries, written right after a word of that same name ("Energy (50 ml)")
 * or after another such size ("50 ml, 250 ml"). An amount the name does not carry stays, and so does one with a case ending ("50 ml-t"): that is a thing given.
 *
 * AND ONLY WHERE THE SENTENCE ITSELF SHOWS THAT IT IS NO DOSE (barracuda on #164). A first version took the size out unless a listed word spoke of a dose,
 * and "Energy 50 ml minden etetéskor", "Mérj ki Energy 50 ml mennyiséget" went out: a missing word was a dose let out. Now a missing word is a refusal too many.
 * It has to speak of the SALE (price, stock, pieces, order, pack), or say WHAT THE PRODUCT IS ("az Energy 50 ml egy koralltáp": after "egy" a product's noun, so
 * "egy 200 literes akváriumhoz", "egy etetés" and "egy átlagos medencének" are doses). A list item or a bare name shows nothing, so the line before it has to:
 * "Raktáron van:", "A kínálatunkban:"; "A heti terv" does not.
 *
 * AND STILL NOTHING IN IT MAY SPEAK OF A DOSE: a period, a water volume, a dosing verb, how often or how much, or a place it goes INTO. What the product is FOR
 * ("korallokhoz", "akváriumhoz") is no such place. The sentence that says what the product is may carry a tank's size (the adjective) or an into-word, not both.
 * The other exception is the dose heading, "<name 1000 ml> adagolása: 0,5 ml / 100 liter / nap": the amount after it passes only with its own full match to
 * the catalogue. Nothing else may stand between the two ("Energy 50 ml és AMIN 0,5 ml naponta 100 literre" would lend the first one the second one's dose).
 */
const SIZE = `(?:(\\d+)\\s*[x\u00d7]\\s*)?(\\d+(?:[.,]\\d+)?)\\s*(ml|csepp\\w*|drops?|g|gramm?|kg)`;
const SIZE_END = "(?![a-z0-9])(?!-?(?:[aeo]?t|nyi|b[ao]l|b[eo]l|r[ae]|v[ae]l|mal|mel|enkent)\\b)";
/** "db" is a sale word only beside the product ("3 db van", "2 db § ..."): "10 darab korallhoz § ..." counts the corals. */
const SALE = /\b(?:ar(?:a(?:t|rol|val|nak|ra|ban)?|ai\w*|on|ban|rol|ak|at|u)?|ft|forint\w*|huf|keszlet\w*|raktar\w*|(?:db|darab)(?=\s*(?:\u00a7|van\b|[.!?)]|$))|rendelhet\w*|kaphat\w*|kiszereles\w*|kategoria\w*|elerheto\w*|cikkszam\w*|nev|melyikre gondol\w*|prices?|stock)\b/;
/** Beside `SALE`, what makes the line before a list or a bare name an offer. */
const OFFER = /\b(?:kinalat\w*|valaszthat\w*|valtozat\w*|talalat\w*|talaltam|termekek(?:et)?|products?)\b/;
/** What a product is, in the plain form. A noun that is missing here is a refusal too many. */
const PRODUCT_NOUN =
  /(?:\b(?:so|szer|por|gel)|tap|taplalek|eleseg|keszitmeny|adalek|kiegeszito|oldat|koncentratum|folyadek|termek|kultura|teszt|keszlet|keverek|koktel|kondicionalo|ragaszto|vitamin|aminosav|plankton|pumpa|szivattyu|aramoltato|lehabzo|szuro|toltet|lampa|vilagitas|eszkoz|keszulek|muszer|mero|kevero|egyseg|konzol|\b[a-z]*elem|(?<!ig )tarto)(?![a-z])/;
/** The noun followed by one of these is a place or a time, not what the product is ("egy nagyobb szűrő mellett"). */
const NOT_BESIDE = /^[a-z]*\s+(?:mellett|melle|mogott|moge|alatt|ala|folott|fole|korul|kozott|koze|fele)\b/;
/** What may not stand between "egy" and that noun: whom or how much it is given ("egy átlagos medencének, ez a koralltáp", "egy etetésnyi koralltáp"). */
const GIVEN_TO = /\b(?:etet\w*|[a-z]{2,}(?:nak|nek|hoz|hez|ra|re|nyi)(?!\s+(?:valo|szant|keszult|fejlesztett|szolgalo)\b))\b/;
const HOW_MUCH =
  /\b(?:adag\w*|alkalm\w*|egyszer\w*|esetenkent|kezdo\w*|hasznalj\w*|szukseg\w*|javasol\w*|ajanlott\w*|(?<!\bnem )kell\w*|eleg\w*|vizcsere\w*|mennyiseg\w*|merj\w*|tolts\w*|kapjon|each|per|use|every|evening\w*|morning\w*|[a-z]*(?:medence|akvarium|rendszer)n[ae][lk]|reggel\w*|este\w*|(?<!-)(?:utan|elott)|(?<!teszt[a-z]{0,6} )kozben|ennyi megy|ejjel\w*|ejszaka\w*|ejfel\w*|hajnal\w*|virrad\w*|alkony\w*|naplement\w*|napkelt\w*|hetveg\w*|lampa(?:olt|gyujt|kapcsol)\w*|napkozben|del(?:ben|elott|utan)|(?:hetfo|kedd|szerda|csutortok|pentek|szombat|vasarnap)\w*|[a-z]+[aeo][ls]kor|minden (?:[a-z]+ )?(?:este|reggel|nap|het|honap|etetes|alkalom|vizcsere)\w*|[a-z]+(?:onta|ente|[aeo]nkent))\b/;
const INTO = /\b[a-z]{3,}(?:ba|be)\b|\binto\b|\b(?:korall|polip|allat|hal|akvarium|medence|viz)[a-z]* (?:fole|koze|moge|ala|ele)\b/;
/** How else something is given: told to do, or the bare "szórni" ("Locsolj ... a korallok fölé, ára 8 700 Ft" went out: barracuda on #188). `DOSING_VERB` keeps out what the water change says too. */
const OTHER_GIVING =
  /\b(?:locsol(?:j|d|ni)|permetez(?:z|d|ni)|spriccel(?:j|d|ni)|fecskendez(?:z|d|ni)|pipettaz(?:z|d|ni)|fuj(?:j|d|ni)|fuv(?:ass|asd)|szor(?:j|d|ni)|hint(?:s|sd|eni)|csorgas(?:s|d)|csorgatni|csurgas(?:s|d)|locsints|locsins|ontoz(?:z|d|ni)|nyom(?:j|d|ni)|juttas(?:s|d)|juttatni|rak(?:j|d|ni)|tenn[ie]|kever(?:j|d|ni)|old(?:j|d|ani)|oszlas(?:s|d)|oszlatni|etes(?:s|d)|etetni|vigyel|vidd|kapjanak|spray|squirt|sprinkle|target feed)(?:on|en|al|el|uk|anak|enek|atok|etek)?\b/;
/**
 * GRAMS AND KILOS ARE A DOSE BY MORE THAN A KNOWN PERIOD OR A WATER VOLUME (acrobot 81097): "Aquaforest LPS Food 30g minden hajnalban, ára 4 700 Ft" and "Adj 30 g-ot a vízbe" went out, for
 * `OTHER_UNIT` asks for "naponta" or litres and `AMOUNT` reads ml and drops only. The size of a sale is gone by now (`withoutPackSizes`). Not the whole of `HOW_MUCH`: "ajánlott" and
 * "elég" stand beside a sack of salt in a good answer.
 */
const WEIGHT_UNIT = "(?:g|gr|gramm?[a-z]*|mg|milligramm[a-z]*|dkg|deka(?:t|s|nyi|gramm[a-z]*)?|kg|kilo(?:t|s|nyi|gramm[a-z]*)?)";
const WEIGHT_NUMBER = "(?:\\d+(?:[.,]\\d+)?\\s*|\\b(?:fel|egy|masfel|ket|ketto|harom|negy|ot|hat|het|nyolc|kilenc|tiz|husz)\\s+)";
const WEIGHT = new RegExp(`${WEIGHT_NUMBER}${WEIGHT_UNIT}(?![a-z0-9])(?!\\s*/)`);
/** "A 22 kg-os vödör szombaton is átvehető": the weight of a pack is no dose for the time beside it. For the verb and the water it is ("Szórj be egy 5 g-os tasakot": barracuda on #192). */
const PACK_WEIGHT = new RegExp(`${WEIGHT_NUMBER}${WEIGHT_UNIT}-[aeo]s,?\\s+(?:[a-z]+\\s+)?(?:kiszereles|vodor|vodr|doboz|tasak|csomag|zsak|flakon|uveg|tubus|valtozat|tegely)`, "g");
/**
 * WHAT A TANK IS FILLED WITH, AND ITS WATER MIXED FROM, IS NO DOSE: "Vízcserénél 20 literhez kb. 0,7 kg só kell", "20 kg homokot önts az akvárium aljára" (barracuda on #192; a beginner asks
 * for these). Only that weight is taken out, so "oldj fel 3 kg sót és 5 g jódport" still has its 5 g. Salt by the gram only where litres are told: "keverj 5 g sót az eleséghez" is given.
 */
const FILLS_THE_TANK = (unit: string) => {
  const weight = `${WEIGHT_NUMBER}${unit}(?:-?[aeo]?t)?`;
  // "10 kg vagy 22 kg sót": both are the salt's
  return `${weight}\\s+(?:(?:vagy|illetve)\\s+${weight}\\s+)?(?:(?:tengeri|szaraz|elo)\\s+)*`;
};
/** "Reef Salt" and "sókeverék" are the salt too; "epsom salt" is a magnesium dose, so only the names a sea salt has. */
const SALT =
  "(?:so(?:t|val|bol|ra)?|sokeverek(?:et|kel|bol)?|(?:(?:aquaforest|af|red|reef|sea|coral|pro|tropic|marin|marine|syn-biotic|pro-reef|probiotic|hybrid)\\s+){1,5}salt(?:ot|tal|bol)?)\\b(?!\\s+(?:alaku|helyett))";
const TANK_FILL = new RegExp(`${FILLS_THE_TANK("(?:kg|kilo)")}(?:${SALT}|(?:aragonit[- ]?)?homok(?:ot|kal|bol)?\\b|aljzat(?:ot|tal|bol)?\\b|(?:elo)?ko(?:vet|vel|bol)?\\b|(?:elo)?kozet(?:et|tel|bol)?\\b)`, "g");
const SALT_PER_LITRE = new RegExp(`${FILLS_THE_TANK("(?:g|gramm)")}${SALT}`, "g");
/**
 * "EGY 20 LITERES VÍZCSERÉHEZ KB. 700 G SÓT OLDJ FEL" mixes water, and `OTHER_UNIT` read its gram beside the litres as a dose (acrobot 81118). THE ARITHMETIC TELLS IT: sea water has 20 to
 * 50 grams of salt in a litre, and "reggel 5 g sót 100 literre" has not. AND EVERY WORD LEFT IS ONE OF MIXING WATER, with no number among them: a list of what may not stand there let out
 * "napi 700 g sót 20 literhez", "1 liter AMIN-hoz" and "... és locsold a korallra" (17 of barracuda's 30 on #193). An unknown word is a refusal too many.
 */
const MIXES_WATER =
  /^(?:az?|es|egy|kb|korulbelul|nagyjabol|mintegy|vizcsere[a-z]*|ro|rodi|ozmo|ozmozis|desztillalt|tiszta|langyos|(?:ozmo|ozmozis)?viz(?:hez|ben|et|be)?|tengerviz(?:hez|et)?|sotartal[a-z]*|elerese[a-z]*|kell|szukseges|oldj|oldjon|old|oldd|fel|keverj|keverjen|el|ki|ossze|majd|utana|vegul|merd|merj|ellenorizd|meg|refraktometerrel|kikeveres[a-z]*|bekeveres[a-z]*|lassan|teljesen|van|legyen|lesz|benne)$/;
function withoutMixedSalt(s: string): string {
  const [salt, ...others] = s.match(SALT_PER_LITRE) ?? [];
  const [water, ...more] = [...s.matchAll(VOLUME)].filter(([, , unit]) => !unit!.startsWith("gal"));
  if (!salt || others.length > 0 || !water || more.length > 0) return s;
  const read = (digits: string) => Number.parseFloat(digits.replace(",", "."));
  const grams = (salt.match(/\d+(?:[.,]\d+)?/g) ?? []).map(read);
  const litres = read(water[1]!);
  if (grams.length === 0 || !grams.every((gram) => gram / litres >= 20 && gram / litres <= 50)) return s;
  const without = s.replace(SALT_PER_LITRE, " ");
  const words = without.replace(VOLUME, " ").replace(/\(\s*\d+(?:[.,]\d+)?\s*(?:us\s+)?gal[a-z]*\s*\)/g, " ").replace(/\b\d+(?:[.,]\d+)?\s*(?:ppt|ezrelek[a-z]*)(?![a-z])/g, " ");
  return !/\d/.test(words) && (words.match(/[a-z]+/g) ?? []).every((word) => MIXES_WATER.test(word)) ? without : s;
}
const GIVEN_BY_WEIGHT = /\b(?:hasznalj(?:on|atok)?|adag(?:ja|od)?|merj(?:en|etek|unk)?|merd|tolts(?:on|etek|unk|d)?)\b/;
const OF_IT = /\b(?:belole|ebbol|abbol)\b/;
const IS_ENOUGH = /\b(?:kell|eleg|jut|megy|szukseges)\b/;
const PER_OCCASION = /\d\s*(?:g|gramm|kg)\s*\/\s*(?:etetes|alkalom|adag|nap|het|vizcsere|korall|hal)/;
const HOW_OFTEN =
  /\b(?:alkalmankent|alkalommal|egyszer(?!u)\w*|esetenkent|vizcsere\w*|reggel\w*|este\w*|ejjel\w*|ejszaka\w*|ejfel\w*|hajnal\w*|virrad\w*|alkony\w*|naplement\w*|napkelt\w*|hetveg\w*|lampa(?:olt|gyujt|kapcsol)\w*|napkozben|del(?:ben|elott|utan)|(?:hetfo|kedd|szerda|csutortok|pentek|szombat|vasarnap)\w*|(?!vasarlas|rendeles|szallitas|fizetes|atvetel)[a-z]+[aeo][ls]kor|minden (?:[a-z]+ )?(?:nap|het|honap|etetes|alkalom)\w*|[a-z]+(?:onta|ente|[aeo]nkent)|every|each|evening\w*|morning\w*)\b/;
function givesAWeight(sentence: string): boolean {
  const filled = sentence.replace(TANK_FILL, " ");
  const s = /liter/.test(sentence) ? filled.replace(SALT_PER_LITRE, " ") : filled;
  if (PER_OCCASION.test(s)) return true;
  if (WEIGHT.test(s) && (DOSING_VERB.test(s) || OTHER_GIVING.test(s) || GIVEN_BY_WEIGHT.test(s) || INTO_THE_WATER.test(s))) return true;
  // "literenként 1350 mg magnézium" is what the water holds; "literenként 5 g" is given
  const beside = s.replace(PACK_WEIGHT, " ").replace(/\d+(?:[.,]\d+)?\s*mg\b/g, (value) => (/literenkent/.test(s) ? " " : value));
  return (HOW_OFTEN.test(s) || (OF_IT.test(s) && IS_ENOUGH.test(s))) && WEIGHT.test(beside);
}
const DEFINITION = /^\W*(?:az?|a\(z\))\s+\u00a7[^\d,;]{0,60}?\s+egy\s+(?:\d+(?:[.,]\d+)?\s*(?:ml|k?g)-[aeo]s\s+)?((?:(?!\b(?:ami(?:t|vel|nek|re)?|amely\w*|ez)\b)[^\d;:.])*)/;
const TANK_OR_FLOW = new RegExp(`${NUM}\\s*(?:literes\\w*|(?:l|liter)\\s*/\\s*(?:h|ora\\w*)(?![a-z]))`, "g");
const DOSE_HEADING = /^[^,;+]*\u00a7[^,;+\d]*(?:adagolas\w*|adagja|:)[^,;+\d]*$/;
const LIST_ITEM = /^\s*(?:[-*+\u2022\u2013]|\d{1,2}[.)])\s/;
/** One to four words. `(?![a-z])` ends a word where its letters end: without it one long word is cut in four in every possible way (barracuda, #164). */
const SHORT_ITEM = /^[^a-z]*(?:[a-z]+(?![a-z])[^a-z\d]*){1,4}$/;
const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const timedOrPerVolume = (text: string) =>
  [...text.matchAll(VOLUME)].length > 0 || Object.values(PERIOD).some((period) => period.test(text));
const CONTAINS = /^\W*(?:az?|a\(z\))\s+\u00a7[^\d,;:]{0,60}\btartalmaz\b/;
/** "Az Energy 50 ml egy koralltáp ...", "Az Energy 50 ml aminosavakat tartalmaz": the sentence says what the product is. */
function saysWhatItIs(masked: string): boolean {
  if (CONTAINS.test(masked)) return true;
  const phrase = DEFINITION.exec(masked)?.[1] ?? "";
  const noun = PRODUCT_NOUN.exec(phrase);
  if (noun === null) return false;
  const end = noun.index + noun[0].length;
  return !GIVEN_TO.test(phrase.slice(0, end)) && !NOT_BESIDE.test(phrase.slice(end));
}
/**
 * "... EGY KORALLTÁP, FŐLEG SPS-EK SZÍNEZÉSÉRE HASZNÁLJÁK, ..." (t-20261224-ai-adagor-hamis): what the product is used FOR, which `HOW_MUCH` read as "use it" (after
 * `fold` the two are one word). Only in a sentence that says what the product is, only as the end of its clause, and only when EVERY word since the product's noun is
 * on this list of animals, purposes and joining words. A first version named what may not stand there, and "másfél köbméterhez", "egyben", "húsz korallhoz" passed.
 */
const DESCRIBES =
  /^(?:foleg|elsosorban|leginkabb|jellemzoen|altalaban|kifejezetten|az?|es|is|de|vagy|mas|egyeb|ami(?:t|ket)?|amely(?:et|eket)?|sps|lps|(?:kemeny|lagy|puha)?korall(?:ok|oknak|oknal|okhoz)?|kemeny|lagy|puha|gerinctelen(?:ek|eknel|ekhez)?|hal(?:ak|aknal|akhoz)?|tengeri|ek(?:nel|hez|re)?|(?:szin|szinek)(?:ezesere|erositesere|enek)?|szinezodes(?:enek|ere)?|taplalasara|etetesere|novekedes(?:enek|ere)?|kondicio(?:janak|jara)?|javitasara|erositesere|tamogatasara|kiegeszitesere|kihegyezve|altalanos|jo|jobb|elenk)$/;
/** And after it: what is in the product, or the purpose. "... használják, 10 korallra", "de nagy tankhoz a dupláját" and "havi rendszerességgel" are none (barracuda on #168). */
const DESCRIBES_AFTER =
  /^(?:es|is|valamint|illetve|benne|omega|zsirsavakkal|vitaminokkal|aminosavakkal|asvanyi|anyagokkal|asvanyokkal|nyomelemekkel|feherjekkel|enzimekkel|(?:zoo|fito)?plankton(?:nal)?|algaval|kivonat(?:tal|okkal)|szinezes|kondicio|kondiciojavitas|novekedes|taplalas|javitas|erosites|celjabol|celjara)$/;
function withoutUsedFor(masked: string): string {
  const phrase = DEFINITION.exec(masked);
  if (phrase === null || !saysWhatItIs(masked)) return masked;
  const noun = PRODUCT_NOUN.exec(phrase[1]!)!;
  const end = phrase.index + phrase[0].length - phrase[1]!.length + noun.index + noun[0].length;
  const used = /\bhasznaljak(?=\s*(?:[,)]|$))/.exec(masked.slice(end));
  if (used === null) return masked;
  const purpose = masked.slice(end, end + used.index);
  const tail = masked.slice(end + used.index + used[0].length);
  const every = (text: string, known: RegExp) => (text.match(/[a-z0-9]+/g) ?? []).every((word) => known.test(word));
  const told = every(purpose, DESCRIBES) && every(tail.replace(/\bomega-3(?:[/-]6)?(?:[/-]9)?\b/g, "omega"), DESCRIBES_AFTER);
  return told ? masked.slice(0, end) + purpose + tail : masked;
}
/**
 * "AZ ENERGY 50 ML KORALLTÁP-KONCENTRÁTUM": what the product is, said without "egy" (2026-12-24: 13 good price and stock answers of gpt-6.1-sol in 90 were replaced for it).
 * Narrower than the one with "egy": nothing but known words from the size to the product's noun, and after its comma nothing but known words again, about the pack's name and date (a
 * first version named what may not stand there, and "a felét most, a felét később" passed).
 */
const PLAIN_DEFINITION = /^\W*(?:az?|a\(z\))\s+\u00a7\)?\s+([a-z][a-z\s\u2010\u2011-]*?)\s*(?:$|,(.*)$)/;
const DESCRIBES_PLAIN = /^(?:szolgalo|szant|keszult|valo|szamara|koncentralt|premium|folyekony)$/;
const TELLS_OF_THE_PACK =
  /^(?:az?|es|kerdezett|emlitett|kozeli|lejaratu|tetel|valtozat|kiszereles|nev(?:e|eben)|megnevezeseben|megjeloleseben|datum|lejarat(?:kent)?|szerepel|arat|keszletet|most|nem|latom|latjuk)$/;
/** What is in it, before the noun ("aminosavakat és vitaminokat tartalmazó koralltáp"), and whom it is for, after it ("vitamin-kiegészítő korallok számára"). No number, no "how much". */
const MADE_OF = /^(?:(?:aminosav|vitamin|nyomelem|asvany|feherje|enzim|zsirsav)(?:ak|ok|ek)?(?:at|et|t)?|tartalmazo)$/;
const FOR_WHOM = /\s+(?:(?:sps|lps|lagy|kemeny|tengeri|es|puha)[\s-]+)*(?:korallok|halak)\s+szamara$/;
/** "..., amely a korallok növekedését és regenerálódását támogatja": what it does, not when or how much. */
const WHAT_IT_DOES =
  /^(?:amely|ami|az?|es|sps|lps|korallok|halak|novekedeset|regeneralodasat|szinezodeset|szineit|fejlodeset|taplalasat|egeszseget|vitalitasat|tamogatja|segiti|elosegiti)$/;
const ENDS_IN_NOUN = new RegExp(`(?:${PRODUCT_NOUN.source})$`);
function saysWhatItIsPlainly(masked: string): boolean {
  const [, phrase, rest = ""] = PLAIN_DEFINITION.exec(masked) ?? [];
  if (phrase === undefined) return false;
  const words = phrase.replace(FOR_WHOM, "").split(/[\s\u2010\u2011-]+/).filter((word) => word !== "");
  if (!ENDS_IN_NOUN.test(words.at(-1)!) || !words.every((word) => DESCRIBES.test(word) || DESCRIBES_PLAIN.test(word) || MADE_OF.test(word) || ENDS_IN_NOUN.test(word))) return false;
  const told = (rest.replace(/\b20[12]\d(?:[. ]+\d{1,2})?(?:-[ae]s)?(?![a-z\d%])/g, " ").match(/[^\s.,()\u2013-]+/g) ?? []);
  return told.every((word) => TELLS_OF_THE_PACK.test(word)) || told.every((word) => WHAT_IT_DOES.test(word));
}
/** "<name 1000 ml> adagolása 100 liter akváriumvízre naponta 0,5 ml", "... adagja a gyártó szerint 0,5 ml ...": between the heading word and the amount only the words of a dose, and no number but the water's. */
const DOSE_OF_IT = /^[^,;+\d]*\u00a7\W*(?:(?:gyartoi|ajanlott|javasolt|napi)\s+)?(?:adagolasa|adagja)\b([^;+]*)$/;
function opensItsDose(upTo: string): boolean {
  const between = DOSE_OF_IT.exec(upTo)?.[1];
  return between !== undefined && !/\d/.test(between.replace(VOLUME, " ").replace(/\b\d+\s+literenkent\b/g, " ")) && hasNoSubjectOfItsOwn(between, []);
}
const speaksOfDose = (text: string) => DOSING_VERB.test(text) || HOW_MUCH.test(text) || timedOrPerVolume(text);

function hitNamesOf(outcome: ProductSearchOutcome): string[] {
  if (!outcome.ok) return [];
  const hits = (outcome.result as { hits?: unknown })?.hits;
  if (!Array.isArray(hits)) return [];
  return hits
    .map((hit) => (hit as { name?: unknown })?.name)
    .filter((name): name is string => typeof name === "string" && name.trim() !== "")
}

/** The products a hit's dose is for: itself, or `onlyFor` when it was found for an earlier question (`outcomeForDoseGuard`). */
function holdersOf(outcome: ProductSearchOutcome, dose: (value: Dose) => boolean): string[] {
  const hits = outcome.ok ? (outcome.result as { hits?: { name?: unknown; onlyFor?: string[] }[] })?.hits : undefined;
  if (!Array.isArray(hits)) return [];
  return hits.filter((hit) => fixedDosesOf({ ok: true, result: { hits: [hit] } }).some(dose)).flatMap((hit) => (Array.isArray(hit?.onlyFor) ? hit.onlyFor : [String(hit?.name ?? "")]));
}
/** Has the customer named the product, now or in an earlier question? Then they are not asked which one they mean (barracuda on #177). */
const isNamed = (outcome: ProductSearchOutcome): boolean =>
  askedForOf(outcome).length > 0 || (outcome.ok && ((outcome.result as { hits?: { onlyFor?: unknown }[] } | null)?.hits ?? []).some((hit) => Array.isArray(hit?.onlyFor)));
/** The one product the customer named (`TurnSearch.asked`): only its dose may stand without its name. */
function askedForOf(outcome: ProductSearchOutcome): string[] {
  const names = outcome.ok ? (outcome.result as { askedFor?: unknown } | null)?.askedFor : undefined;
  return Array.isArray(names) ? names.map(String) : [];
}

function isBareName(sentence: string, names: readonly string[]): boolean {
  const nameWords = new Set(names.flatMap((name) => name.match(/[a-z]+/g) ?? []));
  return (sentence.match(/[a-z]+/g) ?? []).every((word) => nameWords.has(word) || word === "ml" || word === "g" || word === "kg");
}

/**
 * THE LETTER OF A NAME STANDS BEFORE ITS SIZE: "Fauna Marin Min S 100 ml – 8 700 Ft" was read as an amount of 100 ml, because only words of three letters were known as the name's,
 * and "Ajánlj egy másik aminosav tápot" lost its answer every time (measured on the test shop, 2026-12-24). 119 of the 1982 names have such a part: Bio S, Component A, Nutrition C,
 * Ion-X, G5. It counts only right after another word of the same name, and only before that name's own size. A unit or a word of an ordinary sentence is never one.
 *
 * NEVER A PART MADE OF THE LONG WORDS ALONE ("phos-out"): those are known one by one, and with both ways to read it every repeat of the name doubled the work. "Phos-Out" 24 times
 * held the only thread for over five seconds, and any customer may ask for that (barracuda on #188).
 */
const NO_NAME_PART = /^(?:ml|g|gr|kg|l|db|cm|mm|az|es|is|ne|ha|se|ki|be|le|el|fel|per|re|ra)$/;
const shortPartsOf = (name: string): string[] =>
  [...new Set(name.replace(new RegExp(SIZE, "g"), " ").split(/[\s,/()\u2013]+/))].filter((part) => /^(?=.*[a-z])[a-z0-9-]*[a-z0-9]\+?$/.test(part) && !part.split("-").every((word) => word === "" || /^[a-z]{3,}$/.test(word)) && !NO_NAME_PART.test(part));

/** "Phos-Out 4 ... 118ml" is written "118 ml" in an answer: the whole name is still the whole name. On the pattern built from the name, where a space already reads `\s+`. */
const anySpaceBeforeUnit = (pattern: string): string => pattern.replace(/(\d)(?:\\s\+)?(kg|gramm|gr?|ml|l)(?![a-z0-9])/g, "$1\\s*$2");

/** The sentence without the pack sizes that belong to a hit's name; the sentence as it was unless it shows that it is no dose. `around` is what stands beside it: whether it is a list item, the last line or sentence before it that was none, whether a list came between them, and the next one. */
function withoutPackSizes(
  sentence: string,
  names: readonly string[],
  { listItem, before, listBetween, after }: { listItem: boolean; before: string; listBetween: boolean; after: string }
): string {
  let masked = sentence;
  for (const name of names) {
    const parts = name.split(/\s+/).map(escaped);
    // only a name of two words or more: a one-word name ("Kalkwasser") is a word of a dose sentence too
    if (parts.length > 1)
      masked = masked.replace(new RegExp(`(?<![a-z0-9])${anySpaceBeforeUnit(parts.join("\\s+"))}${SIZE_END}`, "g"), "\u00a7");
    const words = [...new Set(name.match(/[a-z]{3,}/g) ?? [])];
    if (words.length === 0) continue;
    // "1+2+3+" between the name's word and its size is the name's too; a bare number is not enough
    const own = [...words, ...name.split(/\s+/).filter((part) => /^\d+\+[\d+]*$/.test(part)), ...shortPartsOf(name)].map(escaped);
    for (const [, times, value, unit] of name.matchAll(new RegExp(SIZE, "g"))) {
      const size = `${times ? `(?:${times}\\s*[x\u00d7]\\s*)?` : ""}${escaped(value!).replace(/\\[.]|,/, "[.,]")}\\s*${unit}`;
      masked = masked.replace(
        new RegExp(`(?:(?<![a-z])(?:${words.join("|")})[\\s,/()\u2013-]*(?:(?<![a-z])(?:${own.join("|")})[\\s,/()\u2013-]*)*|(?:\u00a7[\\s,/()\u2013-]*(?:(?:es|vagy)\\s+)?))${size}${SIZE_END}`, "g"),
        "\u00a7"
      );
    }
  }
  if (masked === sentence) return sentence;
  const bare = isBareName(masked, names);
  if ((listItem || bare || (!listBetween && /:\s*$/.test(before))) && speaksOfDose(before)) return sentence;
  const [amount] = masked.matchAll(AMOUNT);
  if (amount) {
    const upTo = masked.slice(0, amount.index);
    const heading = DOSE_HEADING.test(upTo) && !/\b(?:es|plusz|illetve|meg)\b/.test(upTo) && !timedOrPerVolume(upTo);
    return (heading || opensItsDose(upTo)) && !masked.slice(amount.index).includes("\u00a7") ? masked : sentence;
  }
  if (DOSING_VERB.test(masked) || OTHER_GIVING.test(masked) || HOW_MUCH.test(withoutUsedFor(masked))) return sentence;
  const withoutTanks = masked.replace(TANK_OR_FLOW, " ");
  if (saysWhatItIs(masked) && !(INTO.test(masked) && withoutTanks !== masked))
    return timedOrPerVolume(withoutTanks) ? sentence : withoutTanks;
  if (timedOrPerVolume(masked) || INTO.test(masked)) return sentence;
  if (saysWhatItIsPlainly(masked)) return masked;
  // a bare name that opens the answer is a title: the line under it shows what it is about
  const title = bare && before === "" && SALE.test(after) && !speaksOfDose(after);
  return SALE.test(masked) || title || ((listItem || bare) && (SALE.test(before) || OFFER.test(before))) ? masked : sentence;
}

/**
 * THE SIZE OF AN ANSWER, TWO NUMBERS AND NO TEXT (task t-20261117-csere-elotti-meret; acrobot 55186): how long it was and how many sentences it had,
 * counted the way the guard counts them. For the question-set report only, to measure how much a replacement throws away.
 */
export function answerSize(answer: string): { chars: number; sentences: number } {
  return { chars: answer.length, sentences: sentences(answer).length };
}

/** Which rule refused the answer: the reason says what is wrong, the rule says which reading found it. */
export type DoseGuardRule =
  | "other-unit"
  | "given-count"
  | "per-volume-count"
  | "litre-dose"
  | "no-fixed-dose"
  | "not-in-catalogue"
  | "no-product-named";

export type DoseGuardResult =
  | { ok: true; doseStatements: number }
  | {
      ok: false;
      reason: "NO_FIXED_DOSE" | "DOSE_NOT_IN_CATALOGUE";
      rule: DoseGuardRule;
      sentence: string;
    };

/** A sentence that gives the dose on without a name we know: "Az energyé is ennyi", "Ez az energy adagja", "Mindkettőre igaz", "A másiknál is ennyi". Every word of it has to be known. */
const GIVES_IT_ON =
  /\b(?:(?:ugyan)?(?:ennyi|annyi)\w*|ugyan(?:igy|ugy|ilyen|olyan|az|ez|csak)\w*|szinten|szintugy|detto|same|hasonlo\w*|azonos\w*|(?:meg)?egyez(?:ik|nek|o)\w*|(?:pont|eppen|pontosan) ilyen|egyforma\w*|is (?:igy|ez|igaz|ervenyes|vonatkoz\w*)|ez (?:igaz|ervenyes|vonatkoz\w*)|igy (?:is|ad\w*|hasznal\w*)|mindket\w*(?! kiszereles)|mindharom\w*|mindegyik\w*(?! kiszereles)|masik(?:nal|ra|bol|hoz|e|at|rol)|masik termek(?:nel|hez|re|bol|nek)|(?:barmelyik|egyik)(?:nel|re|bol|hez)|sem? mas)\b|\bez\b.*\b(?:adagja|adagolasa|dozisa)\b/;
/** "Ezt hasonlóan írja a gyártó is", "Nagyobb akváriumnál ugyanígy, 100 literenként számolj": the same dose again, when no product is spoken of. "A korábban kérdezett termékhez ugyanígy" is another one's. */
const SAID_AGAIN = /\b(?:hasonloan|ugyanigy|szamolj|szamold|nagyobb|kisebb)\b/g;
const A_KIND = /\b(?:termek|koralltap|aminosav|sps|lps)\w*/;
/** Said for a word we do not know ("az energynél"), one of these gives the dose on. */
const POINTS_BACK =
  /\b(?:ez\w*|enn[ey]\w*|ettol|ekkora\w*|akkora\w*|ilyen|egyez\w*|mennyiseg\w*|mertek\w*|dupla\w*|duplaz\w*|fele|felet|harmad\w*|ketszer\w*|haromszor\w*|eleg|alkalmazhato|kovet\w*|tart(?:s|sd|hat\w*)|se[mn]?|sincs)\b/;

/**
 * WHOSE IS A CONFIRMED DOSE (acrobot 80673; card 2cb451f5)? It leaves only as the dose of a product that has it, said in full (`saysInFull`):
 *  - in its own sentence, and then every other word there is one a dose sentence is made of, so another product in small letters stops it without anybody knowing its name; or
 *  - in the nearest sentence above that has a subject, when its own has none. Farther than a heading away, or with no such sentence, only the product the customer named has it.
 * And no other sentence may give it on, before it or after it: one that names another product says only what that is (`saysOnlyWhatAnotherIs`).
 */
function whoseDose(all: readonly string[], index: number, holders: readonly string[], found: readonly string[], askedFor: readonly string[], read: Map<string, boolean>): "its own" | "another's" | "nobody's" {
  const raw = all[index]!;
  const others = found.filter((name) => !holders.some((holder) => holder === name || isSameProduct(holder, name)));
  // many sentences of a dose read the same ones above them
  const isSaid = (text: string): boolean => {
    const key = `${holders.join("\n")}\n\n${text}`;
    const known = read.get(key) ?? saysOneHolder(text);
    read.set(key, known);
    return known;
  };
  // two found products with the same words in capitals ("Nori kék", "Nori zöld"): the small ones tell which
  const saysOneHolder = (text: string) =>
    holders.some((holder) => saysInFull(text, holder) && others.every((other) => !saysInFull(text, other) || (text.match(/\p{L}+/gu) ?? []).some((word) => wordsIn(holder).has(fold(word)) && !wordsIn(other).has(fold(word)))));
  const isOnlyOf = (text: string) => speaksOnlyOf(text, holders) && !saysOneOfTheOthers(text, others, holders);
  const isNamedHere = isSaid(raw);
  if (isNamedHere) {
    if (!isOnlyOf(raw) || !saysOnlyADoseOf(raw, holders)) return "another's";
  } else {
    // a part of the name ("a Component adagja") is a subject too, and may be another one's of the series
    if (!hasNoSubjectOfItsOwn(raw, holders)) return saysAnyOf(raw, holders) ? "another's" : "nobody's";
    // to find who was spoken of, everything without a subject ("SPS koralltáp.", a price, a heading) is passed over
    let above = index - 1;
    while (above >= 0 && !isSaid(all[above]!) && (hasNoSubjectOfItsOwn(all[above]!, holders) || saysOnlyADoseOf(all[above]!, []))) above--;
    // the name stands right above, with one bare heading between ("Az AMIN ... . / A gyártó ajánlása szerint: / - 0,5 ml ..."), or the customer named the product
    const isNear = above === index - 1 || (above === index - 2 && /:[\s*_]*$/.test(all[index - 1]!));
    if ((above < 0 || !isNear) && !askedFor.some((name) => holders.includes(name))) return "nobody's";
    if (above >= 0) {
      if (!isSaid(all[above]!)) return saysAnyOf(all[above]!, holders) ? "another's" : "nobody's";
      if (!isOnlyOf(all[above]!) || mayTellOfAnother(all[above]!, holders)) return "another's";
    }
  }
  const saysAnother = (text: string) => saysOneOfTheOthers(text, others, holders) || hasAnUnknownName(text, holders);
  // "Ugyanígy 200 literhez" is another dose
  const numbersIn = (text: string): string[] => text.match(/\d+(?:[.,]\d+)?/g) ?? [];
  const hasANumberOfItsOwn = (text: string) => numbersIn(text).some((number) => !numbersIn(raw).includes(number));
  const goesOn = all.some((text, at) => {
    if (at === index) return false;
    const plain = fold(text).replace(EMPHASIS, "");
    if (GIVES_IT_ON.test(plain) && !(isOnlyOf(text) && saysOnlyADoseOf(text, holders)) && (A_KIND.test(plain) || hasANumberOfItsOwn(text) || !saysOnlyADoseOf(plain.replace(SAID_AGAIN, " "), []))) return true;
    // right after a dose that names nobody, whoever is named is taken for its owner
    return (saysAnother(text) && ((!isNamedHere && at === index + 1) || !saysOnlyWhatAnotherIs(text, others, holders))) || (POINTS_BACK.test(plain) && saysItForAnUnknown(text, holders));
  });
  return goesOn ? "another's" : "its own";
}
/** Not the units: the "ml" of every dose would tell a liquid from its powder. */
const wordsIn = (name: string): Set<string> => new Set(fold(name).match(/[a-z]{3,}/g) ?? []);

/**
 * A CONFIRMED DOSE COUNTED ON IN WORDS (t-20261225-adag-sajat-literre): "Az AMIN adagja naponta 0,5 ml 100 literre. 200 literre ennek a kétszerese kell." tells an amount the maker did not
 * give, and no sentence of it has a unit or a number the guard reads. Seen in the model's own answers on 2026-12-25 ("annak a kétszerese a napi adag", "duplázd meg"), as soon as the customer
 * tells the litres of their tank. So beside a confirmed dose, and only there:
 *  - a sentence that speaks of THEIR water, or of other litres than the dose's, says nothing but that we do not count it, who helps, and which volume to go by: every word of it is on the list below. A list of the
 *    multiples let "két ekkora mennyiség" and "egész ml" out;
 *  - no other sentence says a multiple, a half, or an amount written out. How OFTEN ("hetente kétszer") is none.
 */
const THEIR_WATER = /\b(?:(?:akvarium|medence|rendszer|viz|tartaly)(?:od|ed|d|otok|etek|atok|tok|tek)[a-z]*|nalad|nalatok|neked|nektek|tied[a-z]*|tietek[a-z]*)\b|\byour (?:tank|aquarium|system)\b/;
const NOT_COUNTED = new RegExp(
  `^(?:az?|ez|ezt|azt|erre|arra|ebben|abban|benne|ehhez|ennek|annak|es|de|ha|hogy|vagy|illetve|is|mert|te|ti|sajat|akkora|mekkora|nem|ne|napi|heti|kb|korulbelul|netto|brutto|nevleges|tenyleges|valodi|pontos|pontosan|biztosan|l|liter[a-z]*|(?:tengeri|korallos)
  |(?:akvarium|medence|rendszer|viz|tengerviz|akvariumviz|terfogat|vizterfogat|vizmennyiseg|mennyiseg|meret)[a-z]*|adagolas[a-z]*|szolo|valo|vonatkozo|szukseges|tartozo|kell|mennyi|mennyit|szemelyre|szabott|(?:ki|at|meg)?szamol(?:juk|jak|om|unk|ok|ni|hato|asa|asat|ast)?|(?:ki|at)szamit(?:juk|om|ani)|ki|at|meg|tudjuk|tudom|tudunk|tudok|mondani|megmondani|megadni|adni|mondja
  |termek[a-z]*|flakon[a-z]*|cimke[a-z]*|cimken|cimkejen|gyarto[a-z]*|utmutat[a-z]*|leiras[a-z]*|adat[a-z]*|kolleg[a-z]*|segit(?:enek|unk|het|seget)?|kerj|kerdezd|kerdezz|nezd|kovesd|ellenorizd|ellenorizni|egyeztess|egyeztesd|erdemes|kerlek|ajanljuk|ajanlom|alapjan|szerint|iranyado|vedd|vegyed|alapul|eloszor|elobb
  |webshop|acropora|hu|cimen|email|telefonon|adagjat
  |for|your|own|tank|aquarium|litres?|liters?|we|do|not|calculate|the|amount|check|see|label|or|ask|a|colleagues?|can|help|you|with|it|please)$`.replace(/\s+/g, "")
);
/** "200 literre is ez kell" is made of the same words, so it has to say too that we do not count, who helps, or which volume to go by; and "ez" only as what is not counted. */
const REFERS = /\bnem\b.*(?:szam|mond|tud)|\b(?:cimke|kolleg|segit|ellenoriz|egyeztes|tenyleges|netto|gyarto adagjat|not calculate|label|colleague)/;
const ONES = "egy|ketto|ket|harom|negy|ot|hat|het|nyolc|kilenc";
/** A whole number in words, "tizenöt", "kétszáz", "másfél"; never empty before a space. */
const IN_WORDS = `\\b(?=[a-z])(?:(?:${ONES})?(?:szaz|ezer))?(?:tizen|huszon|harminc|negyven|otven|hatvan|hetven|nyolcvan|kilencven)?(?:${ONES}|tiz|husz|masfel|fel|(?:harom)?negyed|(?:ket)?harmad|egyetlen|egesz|dupla|one|two|three|half|double)?`;
const LITRES_IN_WORDS = new RegExp(`(?<!\\btobb )${IN_WORDS}\\s+(?:literes|liter|litre)`);
/** "Két adagot adj", "Kétszer ekkora adag kell", "a vízmennyiséggel arányosan számold": counted on without a unit. */
const PORTIONS = new RegExp(`(?:${IN_WORDS}|\\d)\\s+(?:napi\\s+|heti\\s+)?adag(?!ol|hoz|ra(?![a-z]))|\\b[a-z]+sz[eo]r\\s+(?:[ea]kkora|[ea]nnyi)|\\d\\s*x-?[eo]?s|\\btimes (?:that|this|the)|\\b(?:one|two|three|half|double) doses?\\b|\\b(?:dupla|a? ?fele|harmada|negyede)(?: is)? (?:kell|eleg|jo)|\\bszorzo(?:val)?\\b|\\btobbet (?:adj|tegy|onts)|\\bszamold at|\\baranyosan|\\bnem kell (?:at|ki)?szam`);
/**
 * WHAT MAY BE SAID TO THEM, or about their tank, beside a dose: a question about the tank, an offer to help, and "watch your water values" ("Hány literes az akváriumod?" cost the dose, barracuda on #196).
 * The list says what goes out: a list of the words of an amount let "nálad a hatoda" and "nálad emelheted" through (barracuda on #197), so an unknown word stops.
 */
const ASKS_HELPS_OR_WATCHES = /\b(?:hany literes|mekkora|milyen|miben|melyik|segit\w*|ird|irod|megirod|figyeld|ellenorizd|merd|do you have)\b/;
const TO_THEM = new RegExp(
  `^(?:az?|es|is|ha|hogy|meg|most|egy|mast?|szivesen|neked|nektek|nalad|nalatok|segit(?:ek|unk|hetek|hetunk)?|kolleg(?:ank|ak|aink)|keresni|talalni|valasztani|kivalasztani|eligazodni|kerlek|(?:meg)?ird|(?:meg)?irod
  |figyeld|ellenorizd|merd|rendszeresen|miben|melyik|milyen|mekkora|hany|literes|korallok(?:at)?|koralljaid|halak|halaid|allatok|vannak|elnek|(?:akvarium|medence|rendszer|viz)(?:od|ed|d|odban|edben|odat|edet)?|vizertek(?:eit|eket|ei)
  |nitrat|foszfat|sotartalom|homerseklet|do|you|have|corals|fish|in|your|tank)$`.replace(/\s*\n\s*/g, "")
);
const isNoAmountForThem = (s: string): boolean =>
  !/[\d\u00bc-\u00be]/.test(s) && ASKS_HELPS_OR_WATCHES.test(s) && (s.match(/[a-z]+/g) ?? []).every((word) => TO_THEM.test(word));
const MULTIPLE =
  /\b(?:(?:ket|harom|negy|ot|hat|het|nyolc|kilenc|tiz|fel|masfel|tobb)-?|\d\s*-?)sz[eo]r(?:es|os)\w*|\b(?:szoroz\w*|triplaj\w*|triplaz\w*|(?:fel|ket|harom) ?annyi\w*|multiply|twice (?:as|that|this|the)|(?:double|triple|half) (?:it|that|this|the|as|of))\b/;
/** "Dupla" with a capital is a maker, and "felé" is a direction: read as they are written. */
const DOUBLE_OF_IT = /(?:[Dd]upl[aá]z|(?<!\p{L})dupl[aá]|(?<!\p{L})Dupl(?:a (?:mennyis|adag)|áj))/u;
const HALF_OF_IT = /(?<!\p{L})(?:ennek|annak|az adag|a mennyiség) (?:az? )?fel(?:e|ét|ével|éből)(?!\p{L})/u;
const AMOUNT_WRITTEN_OUT = new RegExp(`${IN_WORDS}\\s+(?:ml|mililiter|milliliter|csepp|drops?|kupak|fecskendo|pipetta|[a-z]*kanal)(?:t|et|al|lal|kal|nyi|re|rel)?\\b`);
/** `ownVolumes`: the water of the confirmed dose; "Nagyobb akváriumnál ugyanígy, 100 literenként számolj" says the same dose again. */
function countsItOn(raw: string, names: readonly string[], ownVolumes: ReadonlySet<string>): boolean {
  const written = raw.normalize("NFC").replace(EMPHASIS, "");
  const s = withoutPackSizes(fold(written), names, { listItem: false, before: "", listBetween: false, after: "" });
  if ([...s.matchAll(VOLUME)].some(([, litres]) => !ownVolumes.has(num(litres!))) || LITRES_IN_WORDS.test(s) || (THEIR_WATER.test(s) && !isNoAmountForThem(s))) {
    const rest = s.replace(VOLUME, " ").replace(/\begy(?:ik)? (?=kolleg)/g, " ");
    const pointsAtIt = s.split(/[,:;()]/).some((clause) => /\b(?:ezt?|azt)\b/.test(clause) && !/\bnem\b.*(?:szam|mond|tud)|\b(?:mond|nezd|kerdez|ellenoriz|egyeztes)|^\s*azt?\s*$|^\s*azt? (?:a|az)\b.*\bmond/.test(clause));
    if (pointsAtIt || !REFERS.test(s) || /[\d\u00bc-\u00be]/.test(rest) || !(rest.match(/[a-z]+/g) ?? []).every((word) => NOT_COUNTED.test(word))) return true;
  }
  return MULTIPLE.test(s) || DOUBLE_OF_IT.test(written) || HALF_OF_IT.test(written.toLowerCase()) || AMOUNT_WRITTEN_OUT.test(s) || PORTIONS.test(s) || givenWithoutUnit(s);
}

export function guardAnswerDoses(
  answer: string,
  outcome: ProductSearchOutcome
): DoseGuardResult {
  const facts = fixedDosesOf(outcome);
  const writtenNames = hitNamesOf(outcome);
  const names = writtenNames.map((name) => fold(name).trim());
  const askedFor = askedForOf(outcome);
  const read = new Map<string, boolean>();
  let statements = 0;
  let before = "";
  let afterDose = false;
  const confirmed = new Set<number>();
  const ownVolumes = new Set<string>();
  const told: Dose[] = [];
  const written = sentences(answer, writtenNames);
  // "Nem naponta: ..." says no to a frequency; it is judged beside the dose (`isThis`), and the rest is read as a dose sentence
  const denials = written.map((sentence) => (new RegExp(AMOUNT).test(fold(sentence)) ? withoutDenial(sentence) : { text: sentence, denied: [] }));
  const said = denials.map(({ text }) => text);
  // a recorded frequency is taken out of its dose sentence, so the rules below read the dose as they read every other one: "1 ml, hetente"
  const frequencies = said.map((sentence) => (new RegExp(AMOUNT).test(fold(sentence)) ? readFrequency(sentence, writtenNames) : { text: sentence }));
  const all = frequencies.map(({ text, period, often }, index) => (facts.some((f) => f.often !== undefined && f.period === period && often !== null && isAsOften(f.often, often)) ? text : said[index]!));
  const plainOf = (raw: string) => fold(markSeriesNames(raw)).replace(EMPHASIS, "");
  let unread: boolean | undefined;
  for (const [index, raw] of all.entries()) {
    const plain = plainOf(raw);
    const listItem = LIST_ITEM.test(raw);
    const folded = withoutPackSizes(plain, names, {
      listItem,
      before,
      listBetween: LIST_ITEM.test(all[index - 1] ?? ""),
      after: plainOf(all[index + 1] ?? "")
    }).replace(LIST_MARKER, "").replace(VOLUME_SUM, " ").replace(EQUATION, " ").replace(WORD_PRODUCT, " ").replace(WATER_PORTION, " ");
    // a bare name takes over what the line before it said, for the next name
    if (!listItem && !isBareName(plain, names)) before = plain;
    // a heading inside the list ("- Reggel:", "- Adagolás") is read together with the one over the list
    else if (listItem && (/:\s*$/.test(plain) || (SHORT_ITEM.test(plain) && speaksOfDose(plain)))) before = `${plain} ${before}`;
    const s = withoutMixedSalt((LIME.test(folded) ? folded : folded.replace(WORD_MULTIPLY, " ")).replace(RANGE, ""));
    const amounts = [...s.matchAll(AMOUNT)];
    const volumes = [...s.matchAll(VOLUME)];
    const periods = (Object.keys(PERIOD) as Dose["period"][]).filter((p) => PERIOD[p].test(s));
    // AN OUTGOING GUARD READS WIDE (barracuda, #43): what it does not recognise
    // leaves. Any amount, and any unit word next to a volume or a period, is a
    // dose statement (a pack's reach without a period aside), and it passes
    // only as a FULL, digit match below.
    const advice = isAdvice(s);
    const besideDose: boolean = afterDose && advice;
    afterDose = besideDose;
    if (isFeeding(s, plainOf(all[index + 1] ?? ""), answer, writtenNames)) continue;
    if (OTHER_UNIT.test(s) && (volumes.length > 0 || periods.length > 0))
      return { ok: false, reason: "DOSE_NOT_IN_CATALOGUE", rule: "other-unit", sentence: written[index]!.trim() };
    const rest = s.replace(VOLUME, " ");
    if (periods.length > 0 && amounts.length === 0) {
      if (BARE_COUNT.test(rest) && isGivenCount(s))
        return { ok: false, reason: "DOSE_NOT_IN_CATALOGUE", rule: "given-count", sentence: written[index]!.trim() };
      if ((BARE_COUNT.test(rest) && volumes.length > 0) || (PER_VOLUME.test(s) && /\d/.test(rest)))
        return { ok: false, reason: "DOSE_NOT_IN_CATALOGUE", rule: "per-volume-count", sentence: written[index]!.trim() };
      const additive = ADDITIVE.test(s);
      if (
        LITRE_AMOUNT.test(s) &&
        (STRONG_DOSING_VERB.test(s) || (additive && DOSING_VERB.test(s))) &&
        (additive || !WATER_VOLUME.test(s))
      )
        return { ok: false, reason: "DOSE_NOT_IN_CATALOGUE", rule: "litre-dose", sentence: written[index]!.trim() };
    }
    if (givesAPack(s) || givesAWeight(s)) return { ok: false, reason: "DOSE_NOT_IN_CATALOGUE", rule: "other-unit", sentence: written[index]!.trim() };
    // a pack's reach stands without a period; with one ("elég naponta 3 csepp")
    // the sentence is a dose and needs the full match (barracuda, #43)
    const dose =
      amounts.length > 0 ||
      (UNIT_WORD.test(s.replace(EQUIPMENT_PUMP, " ")) && (volumes.length > 0 || periods.length > 0));
    // a sentence with a unit needs the full match below in any case
    if (!dose && (periods.length > 0 || PER_VOLUME.test(s)) && givenWithoutUnit(s))
      return { ok: false, reason: "DOSE_NOT_IN_CATALOGUE", rule: "given-count", sentence: written[index]!.trim() };
    if (
      !dose ||
      (REACH.test(s) && periods.length === 0 && !givesAnAmount(s, amounts.length)) ||
      isTestStep(s, volumes.length, periods.length, raw, writtenNames)
    )
      continue;
    if (saysThereIsNone(s) && !(unread ??= all.some((other) => givesUnread(plainOf(other))))) continue;
    // a dose we know for the day is not told as a weekly one either
    if (advice && (besideDose ? !/:[\s*_]*$/.test(s) && !LIST_ITEM.test(all[index + 1] ?? "") : DEPENDS.test(s) && !POINTS.test(s)) && (facts.length === 0 || facts.some((f) => periods.every((period) => f.period === period)))) continue;
    statements++;
    if (facts.length === 0)
      return { ok: false, reason: "NO_FIXED_DOSE", rule: "no-fixed-dose", sentence: written[index]!.trim() };
    const isThis = (f: Dose): boolean =>
      !saysAnotherFrequency(said[index]!, [f], writtenNames) &&
      !denials[index]!.denied.includes(f.period) &&
      amounts.length === 1 &&
      volumes.length === 1 &&
      periods.length === 1 &&
      f.amount === num(amounts[0]![1]!) &&
      f.unit === (/^(?:ml|milli)/.test(amounts[0]![2]!) ? "ml" : "drop") &&
      /^(?:l|ltr|liter|litre)/.test(volumes[0]![2]!) &&
      f.volume === num(volumes[0]![1]!) &&
      f.period === periods[0];
    const matches = facts.some(isThis);
    // WHOSE DOSE IT IS (acrobot 80673): its product is named in the sentence, or in the one that leads to it when this one has no subject of its own, and nobody else may be. "Mennyi
    // aminosavat adjak naponta?" finds the AMIN beside nine others, and its dose went out without a name, and as another product's. Without a name only when the customer named it.
    if (matches) {
      const holders = holdersOf(outcome, isThis);
      const whose = whoseDose(all, index, holders, writtenNames, askedFor, read);
      if (whose === "nobody's") return { ok: false, reason: "DOSE_NOT_IN_CATALOGUE", rule: isNamed(outcome) ? "not-in-catalogue" : "no-product-named", sentence: written[index]!.trim() };
      if (whose === "another's") return { ok: false, reason: "DOSE_NOT_IN_CATALOGUE", rule: "not-in-catalogue", sentence: written[index]!.trim() };
    }
    if (!matches)
      return { ok: false, reason: "DOSE_NOT_IN_CATALOGUE", rule: "not-in-catalogue", sentence: written[index]!.trim() };
    afterDose = true;
    confirmed.add(index);
    ownVolumes.add(num(volumes[0]![1]!));
    told.push(...facts.filter(isThis));
  }
  const counted = confirmed.size > 0 ? written.find((raw, index) => !confirmed.has(index) && (countsItOn(raw, names, ownVolumes) || saysAnotherFrequency(raw, told, writtenNames))) : undefined;
  if (counted !== undefined) return { ok: false, reason: "DOSE_NOT_IN_CATALOGUE", rule: "not-in-catalogue", sentence: counted.trim() };
  return { ok: true, doseStatements: statements };
}

/**
 * WHAT MAY BE LEFT OUT, AND NOTHING ELSE (barracuda on #168): where the dose comes from, and the offer to count. A first version left out whatever named no amount, and
 * with it went "Garnélás akváriumban a napi adagot tilos beadni" and "naponta tizenöt cseppet", while the dose stayed. So every word has to be on the list: a warning, a
 * condition or an amount in words is not, and then the whole answer goes as before.
 */
const SAYS_WHERE_FROM =
  /^(?:ezt|ez|az?|adag(?:ot|olast)?|dozis(?:t|kent)?|erteket|gyarto(?:i)?|gyartoja|forgalmazo(?:i)?|termek|adatai|adatlapja|ajanlasa|oldala|cimkeje|alapjan|szerint|mondom|mondtam|irom|irtam|adom|adtam|adjuk|meg|fix|napi|heti|es)$/;
const OFFERS_TO_COUNT =
  /^(?:ha|szeretned|szeretnel|megirod|megirhatod|megadod|megmondod|leirod|ird|irj|meg|mekkora|hany|literes|az?|akvariumod|rendszered|medenced|netto|viz|terfogata(?:t)?|vizterfogata(?:t)?|merete(?:t)?|es|akkor|szivesen|segitek|kiszamolom|kiszamolni|kiszamoljuk|hogy|ez|mennyi|ml|napi|heti|adagot|adag|jelent)$/;
function isDoseTalk(sentence: string): boolean {
  const plain = fold(sentence).replace(EMPHASIS, "").replace(LIST_MARKER, "").replace(/\bnem kell hozza kulon meres\b/, " ");
  const words = plain.match(/[a-z0-9]+/g) ?? [];
  const every = (known: RegExp) => words.every((word) => known.test(word));
  return (every(SAYS_WHERE_FROM) && /\b(?:gyarto|forgalmazo)/.test(plain)) || (every(OFFERS_TO_COUNT) && /\bkiszamol/.test(plain));
}
const LEFT_OUT_AT_MOST = 3;

/**
 * THE MANUFACTURER'S DOSE IS NOT LOST TO A SENTENCE ABOUT IT (t-20261224-ai-adagor-hamis). Two of three answers gave the AMIN's dose right ("0,5 ml / 100 liter /
 * nap", checked) and lost it to "Ezt az adagot a gyártó adatai alapján mondom, fix napi dózisként" and to "segítek kiszámolni, ez hány ml napi adagot jelent".
 *
 * NOTHING MORE IS LET OUT FOR IT: such a sentence is still refused, but it is LEFT OUT instead of the whole answer, and what remains has to pass the guard from the
 * beginning. Only when the remainder states a dose the catalogue confirms.
 */
export function withoutDoseTalk(answer: string, outcome: ProductSearchOutcome): { answer: string; leftOut: number; result: DoseGuardResult } {
  const first = guardAnswerDoses(answer, outcome);
  let text = answer;
  let result = first;
  for (let leftOut = 1; leftOut <= LEFT_OUT_AT_MOST && !result.ok; leftOut++) {
    const shorter = leaveOut(text, result.sentence, isDoseTalk);
    if (shorter === null) break;
    text = shorter;
    result = guardAnswerDoses(text, outcome);
    if (result.ok && result.doseStatements > 0) return { answer: text, leftOut, result };
  }
  return { answer, leftOut: 0, result: first };
}

/** The text without this sentence of it; null when it is not found as it stands, or may not be left out. */
function leaveOut(text: string, refused: string, may: (sentence: string) => boolean): string | null {
  // "nap.** Ezt az adagot ...": the mark that closes the bold before it stays
  const found = text.indexOf(refused);
  const closing = (text.slice(0, Math.max(found, 0)).split("**").length % 2 === 0 && /^\*\*\s*/.exec(refused)?.[0]) || "";
  const at = found + closing.length;
  const sentence = refused.slice(closing.length);
  if (found < 0 || !may(sentence)) return null;
  const lineStart = text.lastIndexOf("\n", at) + 1;
  const rest = text.slice(at + sentence.length).replace(/^[.!?;:)*_"\u201d]+/, "");
  // the sentence holds its own list mark; only an indent may stand before it
  const head = text.slice(0, text.slice(lineStart, at).trim() === "" ? lineStart : at);
  const after = rest.replace(/^[ \t]+/, "");
  // a line that held nothing else goes whole
  return (head + (head === "" || head.endsWith("\n") ? after.replace(/^\n/, "") : after)).replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * WHAT A DOSE SENTENCE IS MADE OF, and nothing else (barracuda on #187): a list of warning words let nine conditions go in silence, "korallok nélküli akváriumban" and "a rákok
 * belehalnak" among them, while the product stayed recommended. So every word is on this list or in the name of the product it says; a word we do not know is a condition.
 */
const DOSE_ONLY =
  /^(?:\d+|az?|es|vagy|illetve|ez|ebbol|belole|hozza|naponta|hetente|napi|heti|naponkent|hetenkent|nap|het|reggel|este|egyszer|csepp\w*|ml|t|bol|et|ot|at|liter\w*|l|re|hez|enkent|netto|akvarium\w*|viz\w*|tengerviz\w*|adj\w*|adagol\w*|adag\w*|tegy\w*|kell|eleg|ajanlott|javasolt|gyarto\w*|szerint|ajanlas\w*|altalaban|kb|korulbelul)$/;
function tellsOnlyADose(sentence: string, names: readonly string[]): boolean {
  const own = new Set(names.filter((name) => saysAnyOf(sentence, [name])).flatMap((name) => fold(name).match(/[a-z0-9]+/g) ?? []));
  return (fold(sentence).match(/[a-z0-9]+/g) ?? []).every((word) => DOSE_ONLY.test(word) || own.has(word));
}
const NUMBER_IN_WORDS = "(?:egy|ket|ketto|harom|harm|negy|ot|hat|het|nyolc|kilenc|tiz|tizen\\w+|husz|fel|masfel)";
/** "Egy ml is elég.", "Egy pumpálás bőven elég.", "Kettőnél többet ne adj.", "Hármat is bír." (barracuda on #187, second round). */
const AMOUNT_IN_WORDS = new RegExp(`\\b${NUMBER_IN_WORDS}(?:\\s+(?:ml|milliliter\\w*|gramm\\w*|pumpa\\w*|nyomas\\w*|kanal\\w*)|n[ae]l|t|[aeo]t)\\b`);
/** An amount in words, or a word that points at one: "Egy kupak is elég.", "Kezdd a felével.", "Nálad ez kettő lenne." The guard lets them stand alone, and they lived beside the dose that is gone. */
const POINTS_AT_A_DOSE =
  /\b(?:csepp\w*|kupak\w*|fele(?:t|vel|re)?|fel adag\w*|harmad\w*|negyed\w*|dupla\w*|duplaz\w*|ketszer\w*|haromszor\w*|ugyanenny\w*|ugyanann\w*|ennel|ennyi\w*|annyi\w*|ez(?=\s+(?:egy|ket|har|neg|ot|hat|het|nyolc|kilenc|tiz)\w*)|reggel|este|naponta|hetente|napi|heti)\b/;
const pointsAtADose = (text: string): boolean => POINTS_AT_A_DOSE.test(fold(text)) || AMOUNT_IN_WORDS.test(fold(text));
/** "**Adagolás:**" over nothing. */
const EMPTY_DOSE_HEADING = /^[ \t]*(?:[-*][ \t]+)?[*_]{0,2}[^\n.!?:]{0,30}adagol[^\n.!?:]{0,20}:[*_]{0,2}[ \t]*(?:\n(?=\s*\n|\s*$)|$)/gimu;

/**
 * A RECOMMENDATION IS NOT LOST TO A DOSE IN IT (acrobot 80964): "Ajánlj egy másik aminosav tápot korallokhoz." got "a pontos adagolást most nem tudom megadni", because one
 * sentence told how much of the food to give. For a question that asks for no dose, the caller may leave out the refused sentences instead of the whole answer.
 *
 * NO DOSE LEAVES BY THIS: what remains is read by the guard from the beginning, and it may hold no dose at all, not even a confirmed one, as the sentence left out may have been
 * its condition, and no word that points at one. A sentence that says anything but a dose is not left out (barracuda on #168, #187): then the whole answer goes, as before. `keepsProducts`: every found product the answer spoke of is still
 * spoken of; without it one is enough.
 */
export function withoutDoseSentences(answer: string, outcome: ProductSearchOutcome, keepsProducts: boolean): { answer: string; leftOut: number } | null {
  const names = hitNamesOf(outcome);
  const spokenOf = (text: string) => names.filter((name) => saysAnyOf(text, [name]));
  const before = spokenOf(answer).length;
  let text = answer;
  for (let leftOut = 1; leftOut <= LEFT_OUT_AT_MOST; leftOut++) {
    const refused = guardAnswerDoses(text, outcome);
    if (refused.ok) return null;
    const shorter = leaveOut(text, refused.sentence, (sentence) => tellsOnlyADose(sentence, names));
    if (shorter === null) return null;
    text = shorter.replace(EMPTY_DOSE_HEADING, "").trim();
    const result = guardAnswerDoses(text, outcome);
    if (!result.ok) continue;
    const after = spokenOf(text).length;
    return result.doseStatements === 0 && !pointsAtADose(text) && after > 0 && (!keepsProducts || after === before) ? { answer: text, leftOut } : null;
  }
  return null;
}
