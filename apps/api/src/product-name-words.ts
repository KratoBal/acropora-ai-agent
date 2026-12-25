import { ABBREVIATIONS } from "./glossary.js";

/**
 * WHICH WORDS OF A PRODUCT'S NAME NAME THE PRODUCT (barracuda on #169; acrobot 80427). "ARKA pH mérő", "alga elleni szer" and "Nyos Nitrate+ nitrátpótló" also carry words any
 * sentence about measuring has, and a rule that took every word for the name stopped good answers ("Mérőfiolába ... a használati utasítás szerint").
 *
 * EVERYDAY WORDS, MEASURED, NOT INVENTED: of the 2125 product names (the UNAS export of 2026-11-14 and the test OS on 2026-12-24) the words written with a capital
 * in one name and in lower case in another, or in lower case in one of the 699 stored answers; and the English names of the elements we dose. A word the name itself
 * writes in lower case needs no list. Made again by the same count when many new names come.
 */
const EVERYDAY = new Set(
  `
  actinic adapter afrikai aiptasia ajandek akvarium alacsony algacsipesz algaevo algakaparo algalap algazo aljzattisztito alkatresz amin aminosav ammonia ammonium
  anaerob anemona anthias aquascape aragonit aramoltato aron artemia atlatszo automata automatikus bakteriumkultura balance balling ballinghoz basic belso bite black
  blend blue bohochal breeding brine bubble calcium chloride choati chromis clarkii clean complex cone connect controller csavar csipeszhal csofereg cyano diffuzor
  digitalis dino doser dosing down dupla edesvizi elado elektroda elements eloszuro eteto etvagyfokozo feed feeding feher fekete feketesavos fenycso filter fine fish
  fishes fitoplankton flake flakes float flow fluorine fokhagyma fokhagymaval foltos food forditott formula foszfat foszfatmegkoto foszfor frag full futo garlic
  generator granulalt granulatum green gyurus hamis hasznalt henger hetvegi hibas high hobby immunerosito instant iodine japan kalcium kalium karbonat keringeto kezi
  kicsi kifuto kimert komplett komplex kontroll konzol korall korallzuzalek kozeli krill kuvetta laguna lampatarto large lebegteto lefolyofesu lejaratu lencse leopard
  levegocso level life light lila line liquid liter little live magnesium magnezium mangan marine media medium membran merev mero mesh metal method mini modern motor
  myaqua mysis nagy nano narancs natural nelkul neon nitrat nitrate nitrit nitrogen nori normal nyomelem nyomelemadagolo omega orange ozmozisviz pastel pellet pellets
  penges phos phosphate phosphorus phytoplankton pink piros plankton plant plug potassium potpenge premium proba pulzalo pumpa pumpas purple rack random reactor ready
  reagens reef refraktometer refugium return rock rokapofa roller rotor royal rozsaszin sand sarga saving shot shrimp silent skim skimmer slim snack soft sohal source
  spirulina stabil standard starter strontium system szelen szen szilikat szilikatmegkoto szilikon szilikoncso szimbionta szivattyu szuroanyag szuroanyagtarto
  szurozsak talajforgato tancolo tank tarto tech tengeri termek test teszt tisztito tisztogato titan toltet trap tricolor turbo tuzgeb ultra universal ures uvegrozsa
  vege vilagito vilagosabb vizcso vizutantolto voros white xenia zeovit zoanthus zold zseles zucht
`.trim().split(/\s+/)
);
/** What the steps of a test are about, in any compound: "akváriumvíz", "vízminta", "tengervízhez". */
const WATER_AND_SAMPLE = /^(?:akvarium|viz|minta|tenger|ozmozis|csap)/;
/** The maker says whose product it is, not which: "a Fauna Marin nitrát teszt fiolájába" stands beside a Fauna Marin food. From the most frequent first words of the same names; "Modern Reef" is one, and
 * "reef" stands in names of several makers. */
const MAKERS = new Set(
  `
  aqua aquabee aquaforest aquaforte aqualight aquavital aquili arka autoaqua bassleer coral creations ecotech eheim essentials factory fauna flipper giesemann grotech
  hanna hydor jebao jecod kessil korallen lift marin maxspect medic microbe modern neptune neptunian newa nutrition nyos oase ocean redsea reef resun rowa ruto salifert schego
  seachem silbermann triton tropic tunze vertex vitalis
`.trim().split(/\s+/)
);

const fold = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const isAllCaps = (word: string): boolean => /^\p{Lu}{3,}$/u.test(word);
/** The endings a name takes in a sentence: "AMIN-t", "Energyből", "Energyvel". */
const ENDING = /^(?:[aeou]?[tsk]|[ae]|b[ao]l|b[eo]l|ban|ben|ba|be|nak|nek|hoz|hez|nal|nel|val|vel|[a-z]al|[a-z]el|ra|re|rol|tol|ert|ja|je|[aeou]?nk|[aeou]?m)$/;
/** Two or three letters with an ending are another word: the "CO" of "Triton CO3" is not in "coral". */
const isFormOf = (own: string, word: string): boolean => word === own || (own.length >= 4 && word.startsWith(own) && ENDING.test(word.slice(own.length)));

/** The words of the name that say which product it is, folded; the ones written in capitals only ("AMIN") may be an everyday word otherwise, so they come apart. */
function tellingWords(name: string): { telling: string[]; capitals: string[] } {
  const words = (name.match(/\p{L}+/gu) ?? []).filter((word) => /^\p{Lu}/u.test(word));
  const capitals = words.filter((word) => isAllCaps(word) && !MAKERS.has(fold(word))).map(fold);
  return { telling: words.map(fold).filter((word) => word.length >= 4 && !EVERYDAY.has(word) && !MAKERS.has(word) && !WATER_AND_SAMPLE.test(word)), capitals: capitals.filter((word) => word.length >= 4) };
}

/** Does the sentence name the product: by a telling word, whole or with an ending, or by its capitals written as capitals? `sentence` and `name` as they are written. */
export function namesProduct(sentence: string, name: string): boolean {
  const { telling, capitals } = tellingWords(name);
  return (sentence.match(/\p{L}+/gu) ?? []).some((word) => {
    const folded = fold(word);
    return telling.some((own) => isFormOf(own, folded)) || (isAllCaps(word) && capitals.includes(folded));
  });
}

/** Has the name a word that tells which product it is? "Vitalis SPS Coral food" has its maker and everyday words only. */
export function hasTellingWord(name: string): boolean {
  const { telling, capitals } = tellingWords(name);
  return telling.length + capitals.length > 0;
}

/** Null when nothing is left: "ARKA - 2 x 10 ml" has only its maker before the dash. */
export function wordsButTheMakers(text: string): string[] | null {
  const words = (text.match(/\p{L}{2,}/gu) ?? []).map(fold).filter((word) => !MAKERS.has(word) && !DOSE_SENTENCE_WORDS.has(word));
  return words.length > 0 ? words : null;
}

/**
 * Does the sentence say one of these products, in any case ("Az Amin adagja")? The maker's name is not enough. A name without a telling word ("Red M") is said by any word of
 * it that is not the maker's, or its dose could never go out (158 products; barracuda on #170); a word every dose sentence has ("ml") says nothing.
 */
export function saysAnyOf(sentence: string, names: readonly string[]): boolean {
  const said = (sentence.match(/[\p{L}\d]+/gu) ?? []).map(fold);
  return names.some((name) => {
    const { telling, capitals } = tellingWords(name);
    const own = [...telling, ...capitals];
    const words = own.length > 0 ? own : wordsButTheMakers(name.split(" - ")[0]!) ?? wordsButTheMakers(name) ?? [];
    return words.some((word) => said.some((one) => isFormOf(word, one)));
  });
}

/** What may stand with a capital, or beside a dose, without being another product's name. */
const DOSE_SENTENCE_WORDS = new Set(
  `a az ez ezt ezek ennek ebbol ebben igen tehat igy itt akkor ha es de
  adag adagja adagolas adagolasa adagolasat adagolasra adagot adagold adagolja adagolj adagolni adj adjon tegyel tegyen cseppents hasznald hasznalj
  napi naponta naponkent nap heti hetente hetenkent het minden mindennap reggel este egyszer
  kell mennyiseg mennyisege gyakorisag gyakorisaga belole altalaban
  javasol javasolja ir irja hivatalos katalogus katalogusunk csomagolas csomagolason forgalmazo adatai alapjan iranyado megerositett ellenorzott cimke cimkeje cimken cimkejen szereplo
  gyarto gyartoi gyartoja oldala dokumentuma ajanlas ajanlasa ajanlott javasolt javaslat javaslata szerint pontos pontosan fix valtozatlan valtozatlanul
  ft liter literre literhez literenkent ml csepp viz vizhez akvariumvizre akvariumvizhez akvariumvizenkent akvarium akvariumhoz akvariumodhoz akvariumviz rendszer termek termekhez termeknek korabban kerdezett
  eseten is mennyisegben ajanlottan vonatkozik ervenyes kozvetlenul adagolando
  sps lps koralltap aminosav`
    .split(/\s+/)
    .filter(Boolean)
);
/** The ones of them that may be another product, or a kind of it, when the sentence does not name the asked one ("A koralltáp adagja ..."). */
const MAY_BE_ANOTHER = new Set("sps lps koralltap aminosav".split(" "));
/** Another product said without its name, or with a small letter: kalkwasser is written so. "Az AMIN helyett magnéziumot adj", "az AMIN mellé", "az energy jobb": the next word is the other one (barracuda on #172). */
const ANOTHER = /(?<![a-z])(?:masik\w*|tobbi\w*|mindket\w*|mindharom\w*|mindegyik\w*|kalk(?!ul)\w*|\w*meszviz\w*|helyette?|melle|jobb)(?![a-z])/;

/**
 * A SENTENCE WITH NO SUBJECT OF ITS OWN takes it from the one before it: "- naponta 0,5 ml 100 literre", "Adagolás: ...", "A gyártó szerint ...", "Az adagja ...". Every word of
 * it, in small letters too, is on the list above or is the asked product's maker. "Az AMIN jó választás. Az energy adagja ..." has one, and 567 of 612 names in small letters
 * went out so (barracuda on #170). A word we do not know is a refusal too many, and the list is closed for that.
 */
export function hasNoSubjectOfItsOwn(sentence: string, names: readonly string[]): boolean {
  const makers = names.flatMap((name) => name.match(/\p{L}+/gu) ?? []).map(fold).filter((word) => MAKERS.has(word));
  return (fold(sentence).match(/[a-z]+/g) ?? []).every((word) => (DOSE_SENTENCE_WORDS.has(word) && !MAY_BE_ANOTHER.has(word)) || makers.includes(word) || word === "l" || word === "t");
}

/**
 * AN ABBREVIATION WRITTEN OUT, AS WE ASK THE MODEL TO: "az AMIN adagja SPS (Small Polyp Stony – kis polipú kőkorallok) esetén is ..." stopped the right dose in three of three
 * answers (acrobot 80686, 2026-12-24). Only the bracket right after the abbreviation, and only when every word in it belongs to that one; anything else in it is read as before.
 */
const CORALS = "coral corals korall korallok korallokhoz koralloknal kokorall kokorallok kokoralloknal kemenykorall kemenykorallok polipu polipos poliposak";
const WRITTEN_OUT = new Map(
  [
    ...ABBREVIATIONS.map(({ abbreviation, original, hungarian }) => [abbreviation, `${original} ${hungarian}`] as const),
    ["SPS", `Small Polyp Stony Polyped kis apró kispolipú kispolipos ${CORALS}`] as const,
    ["LPS", `Large Polyp Stony Polyped nagy nagypolipú nagypolipos ${CORALS}`] as const
  ].map(([abbreviation, words]) => [abbreviation, new Set(fold(words).match(/[a-z]+/g))])
);
const withoutWrittenOut = (sentence: string): string =>
  sentence.replace(/(?<!\p{L})(\p{Lu}{2,})(?:-\p{Ll}+)? ?\(([^()]*)\)/gu, (all, abbreviation: string, inside: string) => {
    const own = WRITTEN_OUT.get(abbreviation);
    const words = fold(inside).match(/[a-z0-9]+/g) ?? [];
    return own !== undefined && words.length > 0 && words.every((word) => own.has(word)) ? all.slice(0, all.indexOf("(")) : all;
  });

/**
 * MAY A DOSE THAT IS KNOWN FOR ONE PRODUCT ONLY STAND IN THIS SENTENCE (acrobot 80427: the wrong product's dose is the dearest mistake)? Every word with a capital has to be
 * the product's own (any word of its name) or on the list above, so another product stops it without anybody knowing its name. A capital we do not know is a refusal too many.
 * It does not see another product in small letters: `saysOnlyADoseOf` and `mayTellOfAnother` do.
 */
export function speaksOnlyOf(written: string, names: readonly string[]): boolean {
  const sentence = withoutWrittenOut(written);
  if (ANOTHER.test(fold(sentence))) return false;
  const own = names.flatMap((name) => name.match(/\p{L}+/gu) ?? []).map(fold);
  return (sentence.match(/\p{L}+/gu) ?? []).every((word) => {
    const folded = fold(word);
    return !/\p{Lu}/u.test(word) || DOSE_SENTENCE_WORDS.has(folded) || /^(?:[lt]|[a-z]?h)$/.test(folded) || own.some((name) => isFormOf(name, folded));
  });
}

/**
 * THE ELEMENT IN A NAME, however it is written: "Elementals Strontium (Sr) Stroncium" says one thing three times, and an answer says it once. From the element names of the 1981 product
 * names of 2026-12-24.
 */
const ELEMENTS = new Map(
  Object.entries({
    b: "boron bor", ba: "barium", br: "bromine brom bromide", ca: "calcium kalcium", co: "cobalt kobalt", cr: "chrom chromium krom", cu: "copper rez", f: "fluor fluorid fluoride fluorine",
    fe: "iron vas", i: "iodin iodine iodum jod", k: "kalium potassium", kh: "carbonate karbonat", li: "lithium litium", mg: "magnesium magnezium", mn: "mangan manganese",
    mo: "molybdenum molibdenum", n: "nitrat nitrate nitrogen no3", ni: "nickel nikkel", p: "phosphate foszfat phosphorus po4", ru: "rubidium", s: "sulphur sulphate ken", se: "selen szelen", sr: "strontium stroncium",
    v: "vanadium", zn: "cink zinc"
  }).flatMap(([symbol, names]) => names.split(" ").map((name) => [name, symbol] as const))
);
/** "4x250 ml" and "3 x 5000ml" are packs; the "10x" of "Strontium 10x 100ml" is the strength, and stays. */
const SIZE = /(?:\d+(?:[x\u00d7]|\s+[x\u00d7]\s*))?\d+(?:[.,]\d+)?\s*(?:ml|mg|g|gr|gramm|kg|l|liter)(?![\p{L}\d])/giu;
/** Money, and a number written in groups. */
const MONEY = /\d{1,3}(?:[ .\u00a0]\d{3})+|\d+(?=\s*(?:Ft|HUF|forint))/gu;
interface Part {
  word: string;
  /** The same for each way of writing an element, "+" and "plus". */
  as: string;
  capital: boolean;
}
const elementOf = (word: string): string | undefined => {
  for (let end = word.length; end >= 3; end--) {
    const symbol = ELEMENTS.get(word.slice(0, end));
    if (symbol !== undefined && isFormOf(word.slice(0, end), word)) return symbol;
  }
  return undefined;
};
const partsOf = (text: string): Part[] =>
  (text.replace(SIZE, " ").replace(MONEY, " ").match(/[\p{L}\d]+|\+/gu) ?? []).map((written) => {
    const word = fold(written);
    return { word, as: written === "+" ? "plus" : elementOf(word) ?? word, capital: /^\p{Lu}/u.test(written) };
  });
/** "A" and "3b": what tells one member of a series from the next. */
const isMark = ({ as }: Part): boolean => as.length <= 2 || /\d/.test(as) || as === "plus";

/** In small letters in a name, and still another product: "Phos-Out 4 folyékony", "Magnesium Pro instant". */
const FORMS = new Set("folyekony granulalt liquid instant gel pellet flake".split(" "));
/** The name proper: before the dash that begins the description. "Modern Reef - Mag 500ml" and "Acropora - Jód - Fluor komplex" have only a maker or one bare word before the first, and "Blue Life - Coral Curry"
 * goes on with a name. */
function nameProper(name: string): string {
  const pieces = name.split(/\s+-\s*|\s*-\s+/);
  let taken = 1;
  while (taken < pieces.length) {
    const own = partsOf(pieces.slice(0, taken).join(" ")).filter(({ word }) => !MAKERS.has(word));
    if (own.length > 0 && pieces[taken - 1]!.search(SIZE) >= 0) break;
    const capitals = (pieces[taken]!.match(/(?<![\p{L}\d])\p{Lu}/gu) ?? []).length;
    if (!/^\p{Lu}/u.test(pieces[taken]!) || (own.length > 1 && capitals < 2)) break;
    taken++;
  }
  return pieces.slice(0, taken).join(" ");
}

/**
 * DOES THE TEXT SAY THIS PRODUCT, AND NOT ANOTHER OF ITS SERIES (card 2cb451f5)? "Component A" and "Component B", "Triton 3a" and "3b", "Elementals Mg" and "Elementals Sr" share every
 * other word, and one word of the name was enough. So every word of the name proper that has a capital or a number has to be said, in one place; the maker, the size ("KIMÉRT" too), the words in
 * small letters and what a bracket adds may be left out. A name that goes on ("Reef Energy Plus" after "Reef Energy", "AMIN + ...") is a longer name, another product's.
 */
export function saysInFull(text: string, name: string): boolean {
  const proper = nameProper(name);
  const own = partsOf(proper);
  const bracketed = new Set(partsOf([...proper.matchAll(/\(([^)]*)\)/g)].map(([, inside]) => inside).join(" ")).filter(({ as }) => ![...ELEMENTS.values()].includes(as)).map(({ as }) => as));
  const needed = new Set(own.filter((part) => (part.capital || isMark(part) || FORMS.has(part.word)) && !MAKERS.has(part.word) && part.word !== "kimert" && !bracketed.has(part.as)).map(({ as }) => as));
  if (needed.size === 0) return false;
  const said = partsOf(text);
  /** Where in the name this word of the text stands; a mark only as it is written ("a" is the article) and after an earlier word of the name, or the maker's place. */
  const placeOf = (part: Part, before: number): number => {
    if (isMark(part) && part.word === part.as && part.as !== "plus" && /^\p{L}/u.test(part.word) && !part.capital) return -1;
    return own.findIndex((one, at) => (one.as === part.as || isFormOf(one.word, part.word)) && (!isMark(one) || one.word !== one.as || (before >= 0 && before < at) || (one.as !== "a" && own.slice(0, at).every(({ word }) => MAKERS.has(word)))));
  };
  const isOfALongerName = (one: Part | undefined): boolean =>
    one !== undefined && (one.as === "plus" || /\d/.test(one.word) || (one.capital && !DOSE_SENTENCE_WORDS.has(one.word) && !MAKERS.has(one.word) && one.word !== "ft"));
  for (let from = 0; from < said.length; from++) {
    if (isOfALongerName(said[from - 1]) && placeOf(said[from - 1]!, 0) < 0) continue;
    const found = new Set<string>();
    let at = from;
    for (let before = -1; at < said.length && at - from <= 2 * own.length; at++) {
      const place = placeOf(said[at]!, before);
      if (place < 0) break;
      found.add(own[place]!.as);
      before = place;
    }
    if (![...needed].every((one) => found.has(one))) continue;
    if (!isOfALongerName(said[at])) return true;
  }
  return false;
}

/** The water and the corals the dose is for, with their endings; "vízteszt" and "korallragasztó" are none of them. */
const WHAT_GETS_IT = /^(?:(?:akvarium)?viz|(?:tengeri)?akvarium|(?:tenger|sos)viz|korall|korallok)(?:re|ra|hez|hoz|ba|be|ben|ban|ed|od|edhez|odhoz|nel|nal|nek|nak|enkent|onkent)?$/;
/** The same in English, for whoever asks in it: "The dose of ... is 0.5 ml per 100 l daily". */
const IN_ENGLISH = /^(?:the|of|is|for|per|in|to|s|dose|dosage|daily|weekly|day|week|every|once|add|use|water|aquarium|according|manufacturer|recommended)$/;
/** Is every word of the sentence one a dose sentence is made of, or a word of these products? Another product in small letters is neither ("az AMIN és az energy adagja"). */
export function saysOnlyADoseOf(written: string, names: readonly string[]): boolean {
  const own = names.flatMap((name) => name.match(/\p{L}+/gu) ?? []).map(fold);
  return (fold(withoutWrittenOut(written)).match(/[a-z]+/g) ?? []).every((word) => DOSE_SENTENCE_WORDS.has(word) || WHAT_GETS_IT.test(word) || IN_ENGLISH.test(word) || /^(?:[ltz]|b[ao]l|b[eo]l)$/.test(word) || own.some((name) => isFormOf(name, word)));
}

/** What a product is for, after "a" and "és" in a sentence that describes it: "ami a színekre, növekedésre és regenerációra van kihegyezve", "aminosav- és vitaminkomplex". */
const DESCRIBED = /^(?:szin|novekedes|regeneracio|korall|polip|vitamin|nyomelem|asvany|taplalas|egeszseg|tapanyag|akvarium|rendszer|sps|lps|brutto|ar(?:a|at)?$|aktualis|jelenleg|keszlet|raktar|rendelhet|kaphat|elerhet)/;
/** The "A" of "Component A" is no article. */
const SERIES_MARK = /(?<=[\p{L}\d] )\p{Lu}(?![\p{L}\d])/gu;
/** "... és készleten van.", "... és nálunk elérhető": nothing is named by these. A "van" inside the sentence may have a name after it. */
const WHERE_OR_WHEN = /\b(?:nalunk|boltban|webshopban|jelenleg|most)\b|\bvan(?=(?: (?:nalunk|boltban|webshopban|jelenleg|most))*\W*$)/g;
/** Beside the product the sentence tells of, another in small letters: "Az AMIN jó, de az energy is", "3a és 3b": where a name may stand, there is a word we do not know. */
export function mayTellOfAnother(sentence: string, names: readonly string[]): boolean {
  const own = names.flatMap((name) => name.match(/\p{L}+/gu) ?? []).map(fold);
  const isKnown = (word: string) => DOSE_SENTENCE_WORDS.has(word) || own.some((name) => isFormOf(name, word));
  return [...fold(sentence.replace(SIZE, " ").replace(SERIES_MARK, " ")).replace(WHERE_OR_WHEN, " ").matchAll(/(?<![a-z0-9])(?:az?|es|vagy|meg|illetve|valamint|mint|plusz)\s+(?=(\d*[a-z][a-z0-9]*)(?:\s+(\d*[a-z][a-z0-9]*))?)/g)].some(
    // "a vitaminos energy", "és raktáron energy van": the name may stand after an adjective or a word of stock
    ([, word, next]) => !isKnown(word!) && (!DESCRIBED.test(word!) || (/(?:os|es|as|is)$|^(?:keszlet|raktar|rendelhet|kaphat|elerhet)/.test(word!) && next !== undefined && !isKnown(next) && !DESCRIBED.test(next)))
  );
}

/** Does the sentence say one of the other found products, in any case, by a word these ones do not have? */
export function saysOneOfTheOthers(sentence: string, others: readonly string[], names: readonly string[]): boolean {
  const own = names.flatMap((name) => name.match(/\p{L}+/gu) ?? []).map(fold);
  const said = (sentence.match(/\p{L}+/gu) ?? []).map(fold);
  return others.some((name) => {
    const { telling, capitals } = tellingWords(name);
    return [...telling, ...capitals].some((word) => !own.includes(word) && said.some((one) => isFormOf(word, one) || (word.length >= 4 && /^[aeou]?d$/.test(one.slice(word.length)) && one.startsWith(word))));
  });
}
/** A capital inside the sentence that is neither these products' nor a usual abbreviation: another product nobody found. */
const USUAL_CAPITALS = /^(?:sps|lps|kh|ph|ro|no|po|ca|mg|uv|led|ft|fixed|acropora|sutyerak|foxpost|gls)$/;
export function hasAnUnknownName(written: string, names: readonly string[]): boolean {
  const own = names.flatMap((name) => name.match(/\p{L}+/gu) ?? []).map(fold);
  const words = [...withoutWrittenOut(written).matchAll(/\p{L}+/gu)].map(([word]) => word);
  const isTest = (at: number) => /^[a-z]*teszt/.test(fold(words[at] ?? ""));
  const isMaker = (at: number) => MAKERS.has(fold(words[at] ?? "")) || /^red sea$/.test(fold(`${words[at]} ${words[at + 1]}`)) || /^red sea$/.test(fold(`${words[at - 1]} ${words[at]}`));
  return words.some((word, at) => {
    if (at === 0) return false;
    const folded = fold(word);
    // "a Triton teszttel", "a Red Sea teszttel": the maker right before the test, and no other
    if (isMaker(at) && (isTest(at + 1) || (isMaker(at + 1) && isTest(at + 2)))) return false;
    return /^\p{Lu}/u.test(word) && !DOSE_SENTENCE_WORDS.has(folded) && !USUAL_CAPITALS.test(folded) && !own.some((name) => isFormOf(name, folded));
  });
}

/**
 * WHAT A SENTENCE MAY SAY OF ANOTHER PRODUCT beside a dose (barracuda on #194; acrobot 81337): what it is, its price and stock, and that we do not know its dose or where it stands. A list
 * of the words that pass a dose on ("ennyi", "így is", "a fele") always missed one, so this is the closed one: with any other word the answer stops.
 */
const OF_ANOTHER = new Set(
  `a az es is egy de meg pedig viszont illetve valamint vagy ami amely jo valasztas masik koralloknak korallokhoz szamara valo szant keszult tartalmazo koncentralt folyekony premium
  ar ara brutto netto ft huf forint jelenleg aktualis most van nincs keszleten raktaron kaphato rendelheto elerheto nalunk boltban webshopban
  ml g kg l liter db kiszereles kiszerelesben kiszerelesu nem termek segit segitenek segitunk biztosan olcsobb`
    .split(/\s+/)
    .filter(Boolean)
);
const WHAT_IT_IS = /^[a-z]*(?:tap|kiegeszito|keverek|koncentratum|komplex|koktel|keszitmeny|formula|eleseg|eledel|adalek|aminosav|vitamin|nyomelem|potlo)(?:ok|ak|ek)?(?:at|et|t)?$/;
/** With these its dose may be spoken of. */
const NOT_KNOWN = /^(?:cimke[a-z]*|kolleg[a-z]*|tudom|tudjuk|latom|latjuk|ismerem|szerepel|talalom|talalod|talalhato|megtalalod|kerdezd|nezd|adat|adatunk|adatom|adatot)$/;
const ITS_DOSE = /^adag(?:ja|jat|jarol|olasa|olasat|olasahoz|olasarol|olast)$/;
/** "Az Energynél", "az Energyre": not the product, but something said for it as well. */
const isForIt = (word: string): boolean => /(?:b[oe]l|n[ae]l|r[ae]|h[oe]z|v[ae]l|nak|nek|ert)$/.test(fold(word)) || /é$/iu.test(word);
export function saysOnlyWhatAnotherIs(written: string, others: readonly string[], names: readonly string[]): boolean {
  const own = names.flatMap((name) => name.match(/\p{L}+/gu) ?? []).map(fold);
  const theirs = others.flatMap((name) => name.match(/\p{L}+/gu) ?? []).map(fold);
  const words = [...written.matchAll(/\p{L}+/gu)].map(([word]) => word);
  const isUnknown = words.some((word) => NOT_KNOWN.test(fold(word)));
  // "Az Energy adagja az AMIN adagja, nézd a címkét", "Az Energynél 2 adag": where its dose is spoken of, neither the dosed product nor a number may stand
  const ofItsDose = words.some((word) => /^adag/.test(fold(word)));
  if (ofItsDose && /\d/.test(written.replace(SIZE, " ").replace(MONEY, " "))) return false;
  let content = 0;
  return (
    words.every((word, at) => {
      const plain = fold(word);
      if (OF_ANOTHER.has(plain)) return (content += /^(?:az?|es|is|de|meg|pedig|viszont|nem|van|most|jo)$/.test(plain) ? 0 : 1), true;
      if (WHAT_IT_IS.test(plain) || (isUnknown && (NOT_KNOWN.test(plain) || ITS_DOSE.test(plain) || /^(?:pontos|kerlek|gyartoi)$/.test(plain)))) return content++, true;
      if (theirs.includes(plain)) return true;
      if (own.some((name) => isFormOf(name, plain))) return !ofItsDose;
      const isName = theirs.some((name) => isFormOf(name, plain)) || (at > 0 && /^\p{Lu}/u.test(word));
      return isName && (isUnknown || !isForIt(word));
    }) && content > 0
  );
}

/** After the article a word we do not know, "for" it or "of" it: "az energynél", "az energyből". The usual ones are what the dose is given to, or when. */
const USUAL_AFTER_AN_ARTICLE = /^(?:adag|gyarto|forgalmaz|termek|cimke|flakon|uveg|hasznalat|kezd|kesobb|elso|kovetkezo|vizcser|etetes|medence|akvari|rendszer|aramlas|viz|napi|heti|megadott|fenti|teljes|dozis|leiras|utmutat|teszt|mer(?:es|t)|sajat|kisebb|nagyobb|kezdet|vilagit|lampa|lehabzo|sump|(?:hala?|garnela|allato?|algak?|homok|szuro|pumpa|kove)k?(?:nal|nel|nak|nek|ra|re|hoz|hez|val|vel)$|(?:nitrat|foszfat)(?:nal|nak)$)/;
export function saysItForAnUnknown(written: string, names: readonly string[]): boolean {
  const own = names.flatMap((name) => name.match(/\p{L}+/gu) ?? []).map(fold);
  return [...written.matchAll(/(?<!\p{L})(?:az?|for)\s+(?=(\p{L}+))/giu)].some(([, word]) => {
    const plain = fold(word!);
    return (
      isForIt(word!) && !DOSE_SENTENCE_WORDS.has(plain) && !DESCRIBED.test(plain) && !USUAL_CAPITALS.test(plain) && !USUAL_AFTER_AN_ARTICLE.test(plain) && !WHAT_IT_IS.test(plain) &&
      !own.some((name) => isFormOf(name, plain))
    );
  });
}
