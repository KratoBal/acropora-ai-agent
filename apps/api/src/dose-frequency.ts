/**
 * HOW OFTEN A DOSE IS GIVEN (Acropora OS card 67c0e8d9). The maker of the Coral Snow Plus says "1 ml/100 L, 1-2/week". The guard dropped the "1-2": "hetente 1 ml" went out, and the right
 * sentence, "1 ml, heti 1–2 alkalommal", was stopped 3 of 3 times on the test AI (2026-12-25), as its words were no part of a dose sentence.
 *
 * A dose with a recorded frequency leaves only together with it, and no sentence beside a dose says another one. The reading is closed: a count right beside its period word, in the forms
 * below. "Hetente legalább 1–2 alkalommal" is none of them, so its count is left over, and a count left over is another frequency.
 */
export type DosePeriod = "day" | "week";
/** `often`: "1-2", "3"; undefined when none is recorded or said, and the dose is for the whole day or week. */
export interface DoseFrequency {
  period: DosePeriod;
  often?: string;
}

const fold = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** The same places in the folded text as in the written one, so that a part found in it can be cut from the other. */
const foldInPlace = (text: string): string =>
  text.replace(/\P{ASCII}/gu, (char) => (fold(char).length === char.length ? fold(char) : char)).replace(/[A-Z]/g, (char) => char.toLowerCase());

const NUMBERS = new Map(Object.entries({ egy: 1, once: 1, ket: 2, ketto: 2, twice: 2, harom: 3, negy: 4, ot: 5, hat: 6, het: 7, nyolc: 8, kilenc: 9, tiz: 10 }));
const N = "(?:\\d{1,2}|egy|ketto|ket|harom|negy|ot|hat|het|nyolc|kilenc|tiz)";
const TO = "(?:\\s*[-\\u2013\\u2014]\\s*|\\s+(?:vagy|or|to)\\s+)";
const TIMES =
  "(?<![a-z\\d.,\\u2013\\u2014-])(?:" +
  `${N}(?:${TO}${N})?\\s+(?:alkalommal|alkalom|times)` +
  `|${N}(?:-?sz[eo]r)?(?:${TO}${N})?-?sz[eo]r` +
  `|${N}(?:${TO}${N})?\\s*[x\\u00d7]|[x\\u00d7]\\s*${N}|${N}\\s*\\*(?=\\s*\\d)` +
  "|once(?:\\s+or\\s+twice)?|twice)(?![a-z])";
/** "hetente **1–2 alkalommal**" */
const GAP = "(?:\\s|\\*\\*|__)+";
const BESIDE_ITS_PERIOD = new RegExp(
  // "10 naponta kétszer" is every ten days
  `(?<!(?:\\d|\\b${N})[ -]?)\\b(heti|hetente|hetenkent|napi|naponta|naponkent)${GAP}(${TIMES})` +
    `|(${TIMES})${GAP}(hetente|hetenkent|a heten|weekly|a week|per week|every week|naponta|naponkent|daily|a day|per day|every day)(?![a-z])` +
    `|(?<![a-z\\d.,/\\u2013\\u2014-])(${N}(?:${TO}${N})?)\\s*/\\s*(het|week|nap|day)(?![a-z])`,
  "g"
);
const ANY_TIMES = new RegExp(TIMES, "g");
/*
 * THREE RULES, NOT A LIST OF PHRASES (barracuda on #198: "nap mint nap", "éjjelente" and "every two days" went out one by one): "every" and a unit of time, a part of the day with "-nként" or "-nte",
 * and a count of days. "Every" with nothing between, or with a word that only stresses it, is the day itself; with any other word between ("minden második", "every two") it is another frequency.
 */
const EVERY = "(?:minden|every|each)";
const STRESS = "(?:egyes|aldott|single)";
const STRESSED = `(?:${STRESS} )?`;
const PART_OF_DAY = "(?:reggel|delelott|del(?:ben)?|delutan|este|ejjel|ejszaka|morning|afternoon|evening|night|noon)";
const PERIOD: Record<DosePeriod, RegExp> = {
  day: new RegExp(
    `\\b(?:daily|nightly|a day|per day|naponta|naponkent|napi|napjaban|mindennap[a-z]*|${EVERY} ${STRESSED}(?:nap[a-z]*|day|${PART_OF_DAY})|${PART_OF_DAY}[aeo]?n(?:kent|te)|nap mint nap|naprol napra|day after day|taglich|jeden tag|pro tag)\\b|\\/\\s*(?:day|nap)\\b`
  ),
  week: new RegExp(`\\b(?:weekly|a week|per week|hetente|hetenkent|heti|${EVERY} ${STRESSED}(?:heten|week)|hetrol hetre|week after week|wochentlich|pro woche)\\b|\\/\\s*(?:week|het)\\b`)
};
/** How often, said in no count of times and no period of a dose. */
const SOME_OTHER_WAY = new RegExp(
  `\\b(?:(?:${N}|masod|harmad|negyed)[ -]?(?:naponta|naponkent|hetente|hetenkent)|(?:masodik|harmadik|negyedik) (?:nap|het)|masnaponta|felhetente|havonta|havi|(?:bi-?)?monthly|(?:a|per) month|monatlich|pro monat|fortnight(?:ly)?|bi-?weekly|(?:gyakra|ritka)bban|surubben|(?:tobb|nehany|par)sz[eo]r|orankent` +
    `|${EVERY} ${STRESSED}(?:(?:mas|harmad|negyed)nap|\\d{1,2}\\.?\\s*$|(?:etetes|vizcser|ora|honap|hetveg|hour|month|weekend)[a-z]*)|${EVERY} (?!${STRESS} )[a-z\\d]+\\.? (?:nap(?:on|ja|jan|ban)?|het(?:en|ben)?|ora(?:ban)?|honap(?:ban)?|days?|weeks?|hours?|months?|${PART_OF_DAY}s?)\\b` +
    `|(?!egy )${N} (?:egymast koveto |egymas utani |consecutive )?(?:nap(?:on|jan|ig)\\b(?! (?:belul|alatt))|nap mulva|days\\b)|alternate days?|[a-z]+sz[eo]r egy (?:nap|het)|(?:more|less) often)`
);
/** "Hétfőn és pénteken add", "Hétvégén add", "Sűrűn adagold"; the opening hours have such a day too, but nothing is given in them. */
const ON_SOME_DAYS = /\b(?:(?:hetfo|kedd|szerda|csutortok|pentek|szombat|vasarnap|hetkoznap|hetveg)[a-z]*|surun|ritkan|folyamatosan(?! adagolhato))\b/;
/** "Adjuk fel a csomagot" gives nothing. */
const GIVES = /\b(?:ad[dj](?!u?[kn]a?k? (?:fel|at)\b)|adhat|adagol|tegy|onts|csepp|hasznal)/;
const IN_HUNGARIAN = new Map(Object.entries({ morning: "reggel", noon: "delben", afternoon: "delutan", evening: "este", night: "este", or: "vagy" }));
/** "Reggel és este", "in the morning and in the evening", "délelőtt és délután add"; "reggel vagy este" is once. */
const isTwiceADay = (said: string): boolean => {
  const s = said.replace(/\b(?:in the |at )?(morning|noon|afternoon|evening|night|or)\b/g, (_, word: string) => IN_HUNGARIAN.get(word)!);
  const parts = new Set<string>(s.replace(/\b([a-z]+) vagy (?:reggel|delelott|delben|delutan|este|ejjel|ejszaka)/g, "$1").match(/\b(?:reggel|delelott|delben|delutan|este|ejjel|ejszaka)/g) ?? []);
  return parts.size > 1 && ((parts.has("reggel") && parts.has("este")) || GIVES.test(s));
};

const oftenOf = (times: string): string | null => {
  const [from, to, more] = (times.match(/\d+|once|twice|egy|ketto|ket|harom|negy|ot|hat|het|nyolc|kilenc|tiz/g) ?? []).map((word) => NUMBERS.get(word) ?? Number(word));
  if (from === undefined || more !== undefined || from === 0) return null;
  if (to === undefined) return String(from);
  // "1 vagy 2" is the range, "1 vagy 3" is not
  return to > from && (to === from + 1 || !/\b(?:vagy|or)\b/.test(times)) ? `${from}-${to}` : null;
};

/**
 * THE ANSWER TO "NAPONTA ADJAM?" (test AI, 2026-12-25: stopped 3 of 3 times, and each was right). Three forms of saying no, and no other: "Nem, a ... adagja ...", "Nem naponta: ..." and
 * "..., nem naponta". What is left is read as any dose sentence, so the recorded dose with its recorded frequency has to stand there; `denied` may not be the period of that dose.
 */
const DENIED = "(naponta|minden nap|mindennap|hetente|minden h[eé]ten)";
const NO_FIRST = new RegExp(`^\\s*(?:\\*\\*|__)?Nem(?: ${DENIED}:|,)(?=\\s|\\*\\*|__)`);
const NO_LAST = new RegExp(`,(?:\\s|\\*\\*|__)+nem ${DENIED}(?=(?:\\*\\*|__)?[.!]?\\s*$)`);
export function withoutDenial(sentence: string): { text: string; denied: DosePeriod[] } {
  const denied: DosePeriod[] = [];
  const cut = (_: string, period?: string) => {
    if (period) denied.push(period.includes("nap") ? "day" : "week");
    return "";
  };
  return { text: sentence.replace(NO_FIRST, cut).replace(NO_LAST, cut), denied };
}

/** Once a day is the dose of the day: "naponta egyszer 0,5 ml" says no other dose than "naponta 0,5 ml". */
export const isAsOften = (one: string | undefined, other: string | undefined): boolean => (one ?? "1") === (other ?? "1");

/**
 * The frequency the sentence says; `often` is null when it cannot be told, or when it says more than one. `text`: the sentence with the bare period word in its place ("1 ml, hetente"),
 * for the rules that read the dose itself. `names`: the "10x" of "Strontium 10x 100ml" is the strength.
 */
export function readFrequency(sentence: string, names: readonly string[]): { text: string; period?: DosePeriod; often?: string | null } {
  const written = sentence.normalize("NFC");
  const folded = foldInPlace(written);
  if (folded.length !== written.length) return { text: sentence, often: null };
  const found = [...folded.matchAll(BESIDE_ITS_PERIOD)];
  const rest = folded.replace(BESIDE_ITS_PERIOD, " ");
  // "egyszer" alone is no other frequency, unless a count is said too
  const isInAName = (times: string) => /^\d+\s*[x\u00d7]$/.test(times) && names.some((name) => fold(name).match(/(?<!\d)\d+\s*[x\u00d7]/g)?.includes(times));
  const left = (rest.match(ANY_TIMES) ?? []).filter((times) => (found.length > 0 || oftenOf(times) !== "1") && !isInAName(times));
  if (found.length > 1 || left.length > 0 || SOME_OTHER_WAY.test(rest) || isTwiceADay(rest) || (ON_SOME_DAYS.test(rest) && GIVES.test(rest))) return { text: sentence, often: null };
  if (found.length === 0) return { text: sentence };
  const [match] = found;
  const often = oftenOf((match![2] ?? match![3] ?? match![5])!);
  const period: DosePeriod = /^(?:nap|dai|(?:a|per|every) day|day)/.test((match![1] ?? match![4] ?? match![6])!) ? "day" : "week";
  // "napi 2×0,5 ml": the period word stays a word of its own
  const after = written.slice(match!.index + match![0].length).replace(/^(?=[\p{L}\d])/u, " ");
  const text = written.slice(0, match!.index) + (period === "day" ? "naponta" : "hetente") + after;
  return { text: text.replace(/\s+alkalmank[eé]nt(?!\p{L})/iu, ""), period, often };
}

/**
 * WHAT IS MEASURED OR CHANGED EVERY WEEK beside a dose: "Hetente mérd a KH-t", "Hetente 10% vízcsere ajánlott". Every word of it is on the list, so "Vízcserénél hetente háromszor" and "a
 * méréskor naponta add" are not taken for it.
 */
const IS_MEASURED = /\b(?:mer(?:d|j|jed|ni|ese)|ellenoriz\w*|figyeld|teszteld|cserelj|cserelni|vizcseret?|tisztitsd)\b/;
const OF_MEASURING = new RegExp(
  `^(?:${N}|az?|es|is|ha|de|erdemes|ajanlott|javasolt|ajanljuk|rendszeresen|legalabb|kozben|mellette|emellett|kerlek|napi|naponta|heti|hetente|minden|nap|heten|alkalommal|x|sz[eo]r|[a-z]+sz[eo]r
  |mer(?:d|j|jed|ni|ese)|ellenoriz(?:d|ni|z)|figyeld|teszteld|cserelj|cserelni|vegez(?:z|ni)|tisztitsd|os|vizcseret?|viz(?:et)?|lehabzo|uveg|szuro|szivattyu|adagolopumpa|vizertek(?:ek|eket|eit|eket)?|ertek(?:ek|eket|eit)?|szint(?:et|jet)?|kh|ca|mg|ph|no|po
  |(?:nitrat|foszfat|kalcium|magnezium)(?:szint)?|sotartalm|sotartalom|homerseklet|karbonatkemenyseg|t|ot|et|at|(?:akvarium|medence|rendszer)(?:od|ed|odban|edben)?)(?:[aeo]?t)?$`.replace(/\s*\n\s*/g, "")
);
const isOfMeasuring = (folded: string): boolean => IS_MEASURED.test(folded) && (folded.match(/[a-z]+/g) ?? []).every((word) => OF_MEASURING.test(word));

/** Does the sentence, a dose sentence itself or one beside it, say another frequency than that of every one of these doses? */
export function saysAnotherFrequency(sentence: string, doses: readonly DoseFrequency[], names: readonly string[]): boolean {
  const folded = fold(sentence);
  if (isOfMeasuring(folded)) return false;
  const { text, often } = readFrequency(sentence, names);
  if (often === null) return true;
  const periods = (Object.keys(PERIOD) as DosePeriod[]).filter((period) => PERIOD[period].test(fold(text)));
  return periods.length > 0 && !doses.some((dose) => periods.every((period) => period === dose.period) && isAsOften(dose.often, often));
}
