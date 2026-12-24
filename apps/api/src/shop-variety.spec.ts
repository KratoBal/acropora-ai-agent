import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { wantsARecommendation } from "./product-search-earlier.js";
import { varied } from "./shop-variety.js";

/*
  WHAT A RECOMMENDATION IS CHOSEN FROM (card 99a83bee, acrobot 81034). RED IF a second pack takes the place of another product, if a product that cannot be ordered is offered while
  another can, if a product whose name says what was asked waits behind one that only mentions it, or if a question about packs, a price or a dose loses its packs.
*/
type Hit = { name: string; brand?: string; inShop?: string; price?: { gross: number } | null };
const names = (question: string, hits: Hit[]): string[] => {
  const outcome = varied({ ok: true, result: { projectionVersion: 1, hits, totalMatched: 30 } }, question);
  assert.ok(outcome.ok);
  const { hits: kept, totalMatched } = outcome.result as { hits: Hit[]; totalMatched: number };
  assert.equal(totalMatched, 30);
  return kept.map(({ name }) => name);
};
const AMINO = "Ajánlj egy másik aminosav tápot korallokhoz.";
const hit = (name: string, gross = 5000, inShop = "rendelhető"): Hit => ({ name, inShop, price: { gross } });

describe("varied", () => {
  it("the first fifteen hits of the question, as the search ranks them on the test catalogue", () => {
    assert.deepEqual(
      names(AMINO, [
        hit("Korallen-zucht Amino Acid High Concentrate - Aminosav koncentrátum 100ml", 19000),
        hit("Aquaforest Power Elixir - Komplex vitamin és aminosav formula 1000ml", 14000),
        hit("Aquaforest Power Elixir - Komplex vitamin és aminosav formula 2000ml", 24500),
        hit("Fauna Marin Min S 100ml - koralltáp", 8700),
        hit("Fauna Marin Min S 250ml - koralltáp", 14990),
        hit("Aquaforest AF Amino Mix 10ml", 3300),
        hit("Aquaforest AF Amino Mix 50ml", 8500),
        hit("Polyp Lab - Polyp Booster - étvágyfokozó koralltáp 100g", 21990),
        hit("Red Sea Reef Energy Plus Coral Nutrition AB+ 1000ml", 15900),
        hit("Red Sea Reef Energy Plus Coral Nutrition AB+ 500ml", 10700),
        hit("Aquaforest Power Elixir - Komplex vitamin és aminosav formula 200ml", 6000),
        hit("Fauna Marin AMIN 1000ml - aminosav, koralltáp", 29990),
        hit("Fauna Marin AMIN 250ml - aminosav, koralltáp", 16300)
      ]),
      [
        "Korallen-zucht Amino Acid High Concentrate - Aminosav koncentrátum 100ml",
        "Aquaforest Power Elixir - Komplex vitamin és aminosav formula 200ml",
        "Aquaforest AF Amino Mix 10ml",
        "Fauna Marin AMIN 250ml - aminosav, koralltáp",
        "Fauna Marin Min S 100ml - koralltáp",
        "Polyp Lab - Polyp Booster - étvágyfokozó koralltáp 100g",
        "Red Sea Reef Energy Plus Coral Nutrition AB+ 500ml"
      ]
    );
  });

  it("what cannot be ordered goes, unless nothing can be", () => {
    const [first, second] = ["Tunze Aminosav A1 kék", "Boyu Aminosav B2 zöld"];
    assert.deepEqual(names(AMINO, [hit(first!, 1, "most nem rendelhető"), hit(second!)]), [second]);
    assert.deepEqual(names(AMINO, [hit(first!, 1, "most nem rendelhető"), hit(second!, 1, "most nem rendelhető")]), [first, second]);
    // the shop did not say: nothing is left out for it
    assert.deepEqual(names(AMINO, [{ name: first! }, { name: second! }]), [first, second]);
  });

  it("what the question names stays and stands first, though it cannot be ordered (barracuda on #189)", () => {
    const tunze = ["Tunze Turbelle Nanostream 6025 Áramoltató", "Tunze Turbelle Nanostream 6020 Áramoltató", "Tunze Turbelle Nanostream 6045 Áramoltató"];
    assert.deepEqual(names("Milyen a Tunze Turbelle Nanostream 6045 Áramoltató?", [hit(tunze[0]!), hit(tunze[1]!), hit(tunze[2]!, 1, "most nem rendelhető")])[0], tunze[2]);
    const amin = "Fauna Marin AMIN 250ml - aminosav, koralltáp";
    for (const question of ["Melyik korallokhoz jó a Fauna Marin AMIN?", "Melyik korallokhoz jó az Amin?"])
      assert.deepEqual(names(question, [hit("Fauna Marin Min S 100ml - koralltáp"), hit(amin, 1, "most nem rendelhető")])[0], amin, question);
    // a kind of product names none
    assert.deepEqual(names("Milyen koralltápot ajánlasz?", [hit("Nyos Coral Nectar - koralltáp 50ml"), hit(amin, 1, "most nem rendelhető")]), ["Nyos Coral Nectar - koralltáp 50ml"]);
  });

  it("of a named product the pack that can be ordered, though a sold-out one is cheaper", () => {
    const [small, large] = [hit("Fauna Marin AMIN 250ml - aminosav, koralltáp", 16300, "most nem rendelhető"), hit("Fauna Marin AMIN 500ml - aminosav, koralltáp", 21000)];
    for (const order of [[small, large], [large, small]]) assert.deepEqual(names("Milyen a Fauna Marin AMIN?", order), [large.name]);
  });

  it("the pack that expires soon only when there is no other", () => {
    const [old, fresh] = ["Aquaforest Energy 50ml - KÖZELI LEJÁRATÚ TERMÉK (2022.10)", "Aquaforest Energy 10ml"];
    for (const order of [[hit(old!, 100), hit(fresh!)], [hit(fresh!), hit(old!, 100)]]) assert.deepEqual(names(AMINO, order), [fresh]);
    assert.deepEqual(names(AMINO, [hit(old!, 100)]), [old]);
  });

  it("the name that says it comes first, a short word too", () => {
    const [fish, salt] = ["Canthigaster leoparda (Leopárd gömbhal)", "Tropic Marin Pro-Reef - tengeri só 10 kg vödrös"];
    assert.deepEqual(names("Milyen sót ajánlasz?", [hit(fish!), hit(salt!)]), [salt, fish]);
  });

  it("a third product of one maker waits for the others, but not behind one that fits less", () => {
    const of = (brand: string, name: string): Hit => ({ ...hit(name), brand });
    const food = ["Alfa koralltáp piros", "Alfa koralltáp kék", "Alfa koralltáp zöld", "Béta koralltáp lila", "Gamma pumpa fekete"];
    assert.deepEqual(
      names("Milyen koralltápot ajánlasz?", [of("Gamma", food[4]!), of("Alfa", food[0]!), of("Alfa", food[1]!), of("Alfa", food[2]!), of("Béta", food[3]!)]),
      [food[0], food[1], food[3], food[2], food[4]]
    );
  });

  it("ten at the most, and an outage stays one", () => {
    const words = "alma körte szilva barack meggy dinnye málna ribizli eper citrom narancs füge".split(" ");
    assert.equal(names(AMINO, words.map((word) => hit(`${word} aminosav`))).length, 10);
    const outage = { ok: false as const, error: "product_search_unavailable" as const, detail: "timeout" };
    assert.equal(varied(outage, AMINO), outage);
  });
});

describe("wantsARecommendation", () => {
  it("knows a request for a choice", () => {
    for (const question of [AMINO, "Milyen koralltápot ajánlasz?", "Milyen lehabzó jó 200 literes akváriumhoz?", "Melyik foszfátmegkötő jó?", "Mit javasolsz helyette?", "Van valami hasonló?", "Van valami jó koralltápotok?", "Keresek egy jó lehabzót."])
      assert.ok(wantsARecommendation(question), question);
  });
  it("and leaves alone a question about packs, a price or a dose, or about one product", () => {
    for (const question of [
      "Melyik jobb, az AMIN 250 ml vagy az 500 ml?",
      "Milyen kiszerelésben van az AMIN?",
      "Melyik méret a jobb?",
      "Milyen áron van a Reef Salt?",
      "Mennyibe kerül a másik?",
      "Milyen adagban adjam az AMIN-t?",
      "Mennyibe kerül az AMIN?",
      "Kapható most?"
    ])
      assert.equal(wantsARecommendation(question), false, question);
  });
});
