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
 * It does not see another product in small letters, so the guard asks for `saysAnyOf`, or `hasNoSubjectOfItsOwn`, as well; "az AMIN és az energy adagja" is what the two together still let out.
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
