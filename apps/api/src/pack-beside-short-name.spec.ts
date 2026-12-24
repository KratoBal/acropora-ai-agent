import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { guardAnswerDoses } from "./answer-dose-guard.js";

/*
  A PACK SIZE BESIDE A NAME THAT ENDS IN A LETTER IS NO DOSE, AND A PORTION OF WATER IS NONE EITHER (acrobot 81020, 81021; the test AI on 808a3c0f, 2026-12-24).
  RED IF one of the measured answers is stopped again, or if a dose of the same products goes out.
*/
const found = (...names: string[]) => ({ ok: true as const, result: { hits: names.map((name) => ({ name })), totalMatched: names.length } });
const AMINO = found("Aquaforest AF Amino Mix 10ml", "Fauna Marin Min S 100ml - koralltáp", "Fauna Marin Min S 250ml - koralltáp");
const passes = (answer: string, outcome = AMINO) => guardAnswerDoses(answer, outcome).ok;

/** Word for word, the three answers to "Ajánlj egy másik aminosav tápot korallokhoz." that the guard replaced. */
const MEASURED = [
  "Korallokhoz vannak kifejezetten aminosavpótlásra készült koncentrátumok és olyan összetett tápok is, amelyek az aminosavak mellett más tápanyagokat adnak.\n\n- **Aquaforest AF Amino Mix 10 ml – 3 300 Ft:** aminosav-koncentrátum, többek között alaninnal, glutaminnal és lizinnel.\n- **Fauna Marin Min S 100 ml – 8 700 Ft:** folyékony koralltáp, amely az aminosavak mellett táplálékrészecskéket, vitaminokat és nyomelemeket is tartalmaz.\n\nMelyik készítmény helyett keresel másikat?",
  "Az aminosavas korallkiegészítők között van célzott koncentrátum és olyan koralltáp is, amely más tápanyagokat is tartalmaz.\n\n- **Aquaforest AF Amino Mix 10 ml – 3 300 Ft:** célzott aminosav-koncentrátum korallokhoz.\n- **Fauna Marin Min S 100 ml – 8 700 Ft:** folyékony koralltáp, amely az aminosavak mellett táplálékrészecskéket, vitaminokat és nyomelemeket is tartalmaz.\n\nMelyik készítmény helyett keresel másikat?",
  "Az aminosavas koralltápok között van célzott aminosav-koncentrátum és összetett folyékony táp is.\n\n- **Aquaforest AF Amino Mix 10 ml — 3 300 Ft:** célzott aminosav-kiegészítő, többek között alaninnal, glutaminnal és lizinnel.\n- **Fauna Marin Min S 100 ml — 8 700 Ft:** összetett folyékony koralltáp, amely az aminosavak mellett táplálékrészecskéket, vitaminokat és nyomelemeket is tartalmaz.\n\nMelyik készítmény helyett keresel másikat?"
];

describe("a pack size beside the short part of a name", () => {
  it("the three measured recommendations go out", () => {
    assert.equal(MEASURED.length, 3);
    for (const answer of MEASURED) assert.deepEqual(guardAnswerDoses(answer, AMINO), { ok: true, doseStatements: 0 }, answer);
  });

  it("whatever the short part is, and however the size is spaced", () => {
    for (const [name, told] of [
      ["Aquaforest Bio S 10ml", "Aquaforest Bio S 10 ml"],
      ["Aquaforest Component A 200ml", "Aquaforest Component A 200 ml"],
      ["ATI Nutrition C 500ml - Szén pótló", "ATI Nutrition C 500 ml"],
      ["Fauna Marin- Dino M 250ml - alga elleni szer", "Fauna Marin Dino M 250 ml"],
      ["Coral Essentials - Energy + 50ml", "Coral Essentials - Energy + 50 ml"],
      ["Microbe-Lift Phos-Out 4 folyékony foszfátmegkötő 118ml", "Microbe-Lift Phos-Out 4 folyékony foszfátmegkötő 118 ml"]
    ] as const)
      assert.ok(passes(`Ezt ajánlom:\n\n- **${told} – 8 700 Ft:** jó választás.`, found(name)), told);
  });

  it("and a sentence of the sale goes out", () => {
    for (const answer of [
      "A Fauna Marin Min S 100 ml ára 8 700 Ft, és rendelhető.",
      "A Fauna Marin Min S 100 ml mellé az Aquaforest AF Amino Mix 10 ml ára 3 300 Ft.",
      "A korallok közül sokan választják, a Fauna Marin Min S 100 ml ára 8 700 Ft.",
      "A Fauna Marin Min S 100 ml ára 8 700 Ft, jelenleg nem rendelhető."
    ])
      assert.ok(passes(answer), answer);
  });

  it("a dose of the same product is stopped as before", () => {
    for (const answer of [
      "Fauna Marin Min S: napi 100 ml.",
      "A Fauna Marin Min S jó. 100 ml-t adj belőle.",
      "Naponta Fauna Marin Min S 100 ml.",
      "Fauna Marin Min S 100 ml 100 literre.",
      "Adj hozzá Fauna Marin Min S 100 ml-t.",
      "Tegyél az akváriumba Fauna Marin Min S 100 ml - koralltáp.",
      "**Adagolás:**\n- Fauna Marin Min S 100 ml",
      "A Fauna Marin Min S 100 ml 8 700 Ft, naponta 5 ml kell belőle.",
      // another size than the product's own, and a letter that is not the name's
      "Fauna Marin Min S 5 ml – 8 700 Ft.",
      "Fauna Marin Min X 100 ml – 8 700 Ft."
    ])
      assert.equal(passes(answer), false, answer);
    // beside a price too, whatever the time or the verb is (barracuda on #188)
    for (const dose of [
      "§ minden hajnalban, ára 8 700 Ft.",
      "§ minden második nap, ára 8 700 Ft.",
      "§ lámpaoltás után, ára 8 700 Ft.",
      "§ hétvégén, ára 8 700 Ft.",
      "§ éjfél körül, ára 8 700 Ft.",
      "Locsolj § a korallok fölé, ára 8 700 Ft.",
      "§ a korallok fölé, ára 8 700 Ft.",
      "Spriccelj § a polipok közé, ára 8 700 Ft.",
      "Permetezz § a korallokra, ára 8 700 Ft.",
      "Juttass § a rendszerhez, ára 8 700 Ft.",
      "Etesd § mennyiséggel, ára 8 700 Ft."
    ])
      for (const name of ["Fauna Marin Min S 100 ml", "Fauna Marin Min S 100ml - koralltáp"]) assert.equal(passes(dose.replace("§", name)), false, dose);
    // a unit or a word of an ordinary sentence is no part of a name, though the name has it
    assert.equal(passes("Az aminosav és 100 ml – 8 700 Ft.", found("Vitamin aminosav és ásvány 100ml")), false);
  });
});

describe("a dose in grams or kilos", () => {
  const FOOD = found("Aquaforest LPS Food 30g", "Aquaforest Reef Salt - Tengeri só 22kg (vödör)");
  it("is stopped beside a time, a verb that gives it, or the water, with a price and without (acrobot 81097)", () => {
    for (const answer of [
      "Aquaforest LPS Food 30 g minden hajnalban, ára 4 700 Ft.",
      "Aquaforest LPS Food 30g este, ára 4 700 Ft.",
      "Szórj Aquaforest LPS Food 30 g a korallok fölé, ára 4 700 Ft.",
      "30 g minden hajnalban.",
      "Adj 30 g-ot belőle.",
      "Szórj be 5 gramm port.",
      "Vízcserénként 5 g elég.",
      "Az 5 g mehet a vízbe.",
      "Etetéskor 2 g jut egy korallra.",
      "Egyszer 5 g elég.",
      "A 30 g-os adagot este kapják.",
      "Szombaton 1 kg.",
      "Oldj fel 5 g port.",
      "Hajnalban oldj fel 5 g sót.",
      // through the pack and through the salt (barracuda on #192)
      "Szórj be egy 5 g-os tasakot a vízbe.",
      "Az 5 g-os tasak mehet az akváriumba.",
      "Adj este egy 30 g-os tasakot.",
      "Oldj fel 3 kg sót és 5 g jódport ozmózisvízben.",
      "Keverj 3 kg sót és 20 g aminosavat.",
      "Keverj 5 g sót a haleleséghez.",
      "Az 5 g az adag.",
      "Használj 5 g-ot.",
      "5 g/etetés.",
      "Adj öt gramm port este.",
      "Adj fél grammot belőle.",
      "Adj 2 dkg port este.",
      "Adj 50 mg port este.",
      "Este 50 mg elég.",
      "Belőle 5 g kell.",
      "Mérj ki 5 g port.",
      "Szórjatok be 5 g port.",
      "Tölts bele 5 g-ot.",
      // salt beside another thing given, or every day, or a salt that is none of the sea's
      "Adj naponta 5 g sót 100 literre.",
      "20 literes vízcseréhez 700 g sót és 5 g port oldj fel.",
      "20 literes vízcseréhez 700 g sót oldj fel, és adj hozzá 5 ml AMIN-t.",
      "20 literes vízcseréhez 700 g sót és egy kupak port oldj fel, 2 kupak elég.",
      "Oldj fel 20 g epsom salt port 100 liter vízben.",
      // no sea water by its own numbers, or given to the tank, or something else beside it
      "Reggel 5 g sót 100 literre.",
      "5 g sót adj a 100 literes akváriumba.",
      "Oldj fel 5 g vagy 10 g sót 100 liter vízben.",
      "Oldj fel 700 g vagy 5 g sót 20 liter vízben.",
      "Adj 700 g sót a 20 literes akváriumba.",
      "Hajnalban 700 g sót 20 literhez.",
      "20 literhez 700 g sót és káliumot adj.",
      "20 literes vízcseréhez 700 g sót oldj fel, a másikból kétszer annyi kell.",
      "Emeld 5 g sóval 100 literre.",
      "20 liter vízben oldj fel 700 g sót, majd 5 g sót.",
      "20 liter vízben oldj fel 700 g sót, majd 1 liter vízben.",
      "20 liter vízben oldj fel 700 g sót, majd keverj el 3.",
      // what a list of forbidden words let out (barracuda on #193)
      "Adj napi 700 g sót 20 literhez.",
      "Heti 700 g sót 20 literhez.",
      "Vízcsere után szórj 700 g sót a 20 literes medencébe.",
      "Vízcserekor adj 700 g sót a 20 literes akváriumba.",
      "30 g sót 1 liter AMIN-hoz.",
      "30 g só kell 1 liter kalkwasserhez.",
      "1 liter vízhez 30 g sót és triplaannyi Energyt.",
      "20 literhez 700 g sót oldj fel, és adj hozzá öt golyót.",
      "1 liter vízben oldj fel 30 g sót, és locsold a korallra.",
      "Vízcseréhez 700 g sót oldj fel 20 literben, majd 5 percenként keverd.",
      "60 g sót oldj fel 1 liter vízben.",
      "19,9 g sót oldj fel 1 liter vízben.",
      "20 literhez 700 g sót és 5 csepp jódot adj.",
      "Oldj fel 5 g só alakú jódot.",
      "Oldj fel literenként 5 g só alakú jódot.",
      "Literenként 5 g granulátum kell.",
      "Literenként adj 50 mg port.",
      "Tegyél be 15 kg élőkövet, és adj hozzá 5 g port."
    ])
      assert.equal(passes(answer, FOOD), false, answer);
  });
  it("beside the dose the catalogue gives, too", () => {
    const amin = { ok: true as const, result: { hits: [{ name: "Fauna Marin AMIN 1000ml", knowledge: [{ field: "dosing", value: "0.5 ml/100 L/day" }] }], totalMatched: 1 } };
    assert.ok(guardAnswerDoses("A Fauna Marin AMIN adagja naponta 0,5 ml 100 literre.", amin).ok);
    for (const more of ["50 mg port", "2 dkg port", "egy kilo port"])
      assert.equal(guardAnswerDoses(`A Fauna Marin AMIN adagja naponta 0,5 ml 100 literre, és adj hozzá ${more}.`, amin).ok, false, more);
  });
  it("and what is sold by the gram, or is salt water, goes out", () => {
    for (const answer of [
      "Az Aquaforest LPS Food 30 g ára 4 700 Ft, és rendelhető.",
      "- **Aquaforest LPS Food 30g** – **4 700 Ft**. Por alakú eleség LPS korallokhoz.",
      "Az Aquaforest LPS Food 30 g ajánlott LPS korallokhoz, ára 4 700 Ft.",
      "Az Aquaforest Reef Salt 22 kg egyszerűen kikeverhető, ára 32 500 Ft.",
      "A 22 kg-os, vödrös Aquaforest Reef Salt bruttó ára 32 500 Ft.",
      "A 22 kg-os vödör szombaton is átvehető.",
      "Oldj fel 3,5 kg tengeri sót 100 liter ozmózisvízben, és mérd meg a sótartalmat.",
      // what a beginner asks (barracuda on #192)
      "Literenként 35 g só kell.",
      "Egy 20 literes vízcseréhez kb. 700 g sót oldj fel.",
      "35 g sót oldj fel 1 liter vízben.",
      "75 g sót oldj fel 1,9 liter vízben.",
      "Oldj fel 390 g sót 10 liter (2,6 gallon) vízben.",
      "33 ppt sótartalom eléréséhez oldjon fel 390 g sót /10 l vízben.",
      "Oldjon fel 390 gramm sót 10 liter (2,19 US gal) RODI vízben.",
      "Vízcseréhez 1,1 kg Reef Salt kell.",
      "100 literhez 3,5 kg sókeveréket oldj fel.",
      "100 literhez 3,5 kg Aquaforest Reef Salt kell, ezt lassan szórd a vízbe.",
      "Vízcseréhez 10 kg vagy 22 kg sót érdemes venni.",
      "Tegyél be 15 kg kőzetet.",
      "A kalcium 420 mg / l legyen, hetente mérd.",
      "Egy kilométerre van az üzlet, hétvégén is nyitva.",
      "Literenként kb. 35-38 g tengeri só kell.",
      "300 literhez 30 kg élőkő kell, ezt a homok előtt tedd be.",
      "35 g tengeri sót oldj fel literenként.",
      "A magnézium este 1350 mg/l volt.",
      "A tengervízben literenként kb. 1350 mg magnézium van.",
      "Vízcserénél 20 literhez kb. 0,7 kg só kell.",
      "Vízcseréhez oldj fel 3,5 kg tengeri sót 100 liter vízben.",
      "Keverj ki 100 liter vizet 3,5 kg tengeri sóval.",
      "20 kg homokot önts az akvárium aljára.",
      "10 kg élőkövet tegyél a medencébe."
    ])
      assert.ok(passes(answer, FOOD), answer);
  });
});

/** 22 times: the doubled work of barracuda's find is over two seconds there, so a return of it fails and does not hang the run (the whole name would). */
describe("a name said over and over", () => {
  it("does not hold the thread", () => {
    for (const name of ["Microbe-Lift Phos-Out 4 folyékony foszfátmegkötő 118ml", "Fauna Marin Min S 100ml - koralltáp", "Modern Reef Ion-X A 100ml", "Ecotech Marine Radion XR15 G5 Pro 90g"]) {
      const outcome = found(name);
      const parts = name.replace(/\d+(?:ml|g)\b.*$/, "").trim().split(/\s+/);
      for (const said of parts) {
        const from = performance.now();
        guardAnswerDoses(`${`${said} `.repeat(22)}vége`, outcome);
        const ms = performance.now() - from;
        assert.ok(ms < 500, `${said}: ${Math.round(ms)} ms`);
      }
    }
  });
});

describe("a portion of water", () => {
  it("is no dose of a product: the measured sentence about the top-up tank", () => {
    assert.ok(
      passes(
        "Ha például napi 2 litert pótolsz, egy hétre 14 liter kell, a tartalékon felül. Mielőtt egy hétre magára hagyod, próbáld ki a rendszert és a túlfolyás elleni védelmet: hiba esetén egy teljes heti adag édesvíz jelentősen csökkentheti a sótartalmat.",
        found()
      )
    );
    assert.ok(passes("Egy teljes heti adag tiszta édesvíz hirtelen felhígítja az akvárium sótartalmát.", found()));
  });

  it("anything else in portions, and any amount beside the water, is stopped", () => {
    for (const answer of [
      "Hetente egy teljes heti adag kell az akváriumba.",
      "Adj hozzá naponta egy adag vízkezelő szert.",
      "Naponta egy adag vízben oldott aminosavat adj.",
      "Napi egy adag víz és 3 csepp aminosav kell.",
      "Naponta egy adag víz, benne feloldott aminosav kell.",
      "Naponta egy adag vizet önts az akváriumba, benne az AMIN-nal.",
      "Naponta egy adag RO víz kalkwasserrel telítve.",
      "Naponta egy adag víz AMIN elég.",
      "Naponta egy adag víz csökkenti a sótartalmat, benne az AMIN-nal.",
      "A heti adag víz mellé adj naponta egy adag tápot."
    ])
      assert.equal(passes(answer, found()), false, answer);
  });
});
