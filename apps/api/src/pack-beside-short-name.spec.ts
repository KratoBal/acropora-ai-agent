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
      "Adj hozzá 1 kg sót.",
      "Oldj fel 5 g port.",
      "Hajnalban oldj fel 5 g sót."
    ])
      assert.equal(passes(answer, FOOD), false, answer);
  });
  it("and what is sold by the gram, or is salt water, goes out", () => {
    for (const answer of [
      "Az Aquaforest LPS Food 30 g ára 4 700 Ft, és rendelhető.",
      "- **Aquaforest LPS Food 30g** – **4 700 Ft**. Por alakú eleség LPS korallokhoz.",
      "Az Aquaforest LPS Food 30 g ajánlott LPS korallokhoz, ára 4 700 Ft.",
      "Az Aquaforest Reef Salt 22 kg egyszerűen kikeverhető, ára 32 500 Ft.",
      "A 22 kg-os, vödrös Aquaforest Reef Salt bruttó ára 32 500 Ft.",
      "A 22 kg-os vödör szombaton is átvehető.",
      "Oldj fel 3,5 kg tengeri sót 100 liter ozmózisvízben, és mérd meg a sótartalmat."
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
