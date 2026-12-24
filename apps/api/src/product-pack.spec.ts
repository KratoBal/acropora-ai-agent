import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isPackOf, lineName, sizesOf } from "./product-pack.js";

/*
  PACKS OF ONE PRODUCT (acrobot 80317). RED IF two different products count as packs of one (the customer would get the other one's price), if the same size
  written in two ways is not the same, or if the pack of three counts as one. The names are the catalogue's own.
*/
const any = new Set<string>();

describe("sizes", () => {
  for (const [text, sizes] of [
    ["És az 1 literes mennyi?", ["1000 ml"]],
    ["Aquaforest Carbon 1000ml", ["1000 ml"]],
    ["Van fél literes?", ["500 ml"]],
    ["egy kilós", ["1000 g"]],
    ["Reef Salt 7,5kg", ["7500 g"]],
    ["Phos-Out 4 1000ml - 550g", ["1000 ml", "550 g"]],
    ["a 250 ml-es", ["250 ml"]],
    ["Component 1+2+3+ 3x5000ml", []],
    ["4×1000 ml Set", []],
    ["felnyomó szivattyú 11.500 l/h-s", []],
    ["Tunze 6045", []]
  ] as const)
    it(text, () => assert.deepEqual([...sizesOf(text)], sizes));
});

describe("packs of the same product", () => {
  for (const [base, name] of [
    ["(Aquaforest Energy 50ml - KÖZELI LEJÁRATÚ TERMÉK (2022.10)", "Aquaforest Energy 10ml"],
    ["Aquaforest Reef Salt - Tengeri só 22kg (vödör)", "Aquaforest Reef Salt - Tengeri só 25kg (doboz)"],
    ["Red Sea Salt - tengeri só 4kg", "Red Sea Salt - tengeri só dobozos 20 kg"],
    ["Triton Boron Bór /100 ml kimért", "Triton Boron Bór 1000 ml"],
    ["AquaForest Stone Fix - kőragasztó 6000g", "Aquaforest Stone Fix - kőragasztó KIMÉRT /100g"]
  ] as const)
    it(`yes: ${base} / ${name}`, () => assert.ok(isPackOf(base, name, any) && isPackOf(name, base, any)));
  for (const [base, name] of [
    ["Aquaforest Reef Salt 22kg", "Aquaforest Reef Salt+ 22kg"],
    ["Coral Essentials - Coral Power Amino 100ml", "Coral Essentials - Coral Power Boron 50ml"],
    ["Blue Life USA - Clear Fx 450ml", "Blue Life USA - CLEAR FX Reef 450ml"],
    ["RedSea Reef Energy Coral Nutrition A 500ml", "RedSea Reef Energy Coral Nutrition B 500ml"],
    ["Triton Magnesium 1000 ml", "Triton Magnesium Mg 1000g"],
    // a name without a size is no pack
    ["Aquaforest Energy 50ml", "Aquaforest Energy"]
  ] as const)
    it(`no: ${base} / ${name}`, () => assert.equal(isPackOf(base, name, any), false));

  it("only the asked size", () => {
    assert.equal(isPackOf("Aquaforest Energy 50ml", "Aquaforest Energy 1000ml", sizesOf("1 literes")), true);
    assert.equal(isPackOf("Aquaforest Energy 50ml", "Aquaforest Energy 500ml", sizesOf("1 literes")), false);
  });

  it("the name to search by has neither size nor packing", () => {
    assert.equal(lineName("(Aquaforest Energy 50ml - KÖZELI LEJÁRATÚ TERMÉK (2022.10)"), "Aquaforest Energy");
    assert.equal(lineName("Red Sea Salt - tengeri só vödrös 22 kg"), "Red Sea Salt tengeri só");
    assert.equal(lineName("Triton Boron Bór /100 ml kimért"), "Triton Boron Bór");
  });
});
