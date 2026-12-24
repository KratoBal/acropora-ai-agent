import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { namesProduct, speaksOnlyOf } from "./product-name-words.js";

/*
  WHICH WORDS NAME THE PRODUCT. RED IF an everyday word or a maker's name counts as the product, a longer word that only begins like the name does, or a name with an
  ending does not.
*/
describe("the words that name a product", () => {
  const AMIN = "Fauna Marin AMIN 1000ml - aminosav, koralltáp";
  for (const [sentence, name, names] of [
    ["5 csepp AMIN-t", AMIN, true], ["5 csepp aminosavat", AMIN, false], ["az amin csoport", AMIN, false], ["a Fauna Marin teszt", AMIN, false],
    ["az Energyből", "Aquaforest Energy 1000ml", true], ["az energyvel", "Aquaforest Energy 1000ml", true], ["energiatakarékos", "Aquaforest Energy 1000ml", false],
    ["a mérőfiolába", "ARKA pH mérő", false], ["a szerint", "Fauna Marin- Red X - alga elleni szer 500ml", false], ["a nitrát teszt", "Nyos Nitrate+ 1000ml nitrátpótló", false],
    ["Reefer 250", "Red Sea Reef Salt 22kg", false], ["a szűrő eliminálja", "Tropic Marin Elimi-Phos 100g", false], ["az Elimi-Phos", "Tropic Marin Elimi-Phos 100g", true],
    ["a koralleledel", "Vitalis Mixed Reef koralleledel 60g", false]
  ] as const)
    it(`${sentence} / ${name}: ${names}`, () => assert.equal(namesProduct(sentence, name), names));

  it("a sentence of one product only", () => {
    for (const text of ["Az AMIN adagja naponta 0,5 ml 100 literre.", "a gyártó szerint 0,5 ml", "Fauna Marin: naponta"]) assert.equal(speaksOnlyOf(text, [AMIN]), true, text);
    for (const text of ["Az Energy adagja", "A helyette adott szer", "KH-hoz AMIN és Balling"]) assert.equal(speaksOnlyOf(text, [AMIN]), false, text);
  });
});
