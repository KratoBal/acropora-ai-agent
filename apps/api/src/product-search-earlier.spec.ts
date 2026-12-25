import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { buildApp, type AppDependencies, type AppLogger, type ConversationStore } from "./app.js";
import { DOSE_GUARD_FALLBACK, DOSE_WHICH_PRODUCT, guardAnswerDoses } from "./answer-dose-guard.js";
import { EARLIER_DOSE_RULE, EARLIER_QUESTION_RULES, EMPTY_RESULT_INSTRUCTIONS, MISSING_PACK_INSTRUCTIONS, PACK_OF_ONE_RULES, PRODUCT_CONTEXT_OPEN, classifyProductContext } from "./product-context.js";
import { EARLIER_SEARCH_TIMEOUT_MS, asksOnlyAbout, outcomeForDoseGuard, searchProductsForTurn, whatItNames } from "./product-search-earlier.js";
import { isSameProduct, lineName } from "./product-pack.js";
import type { ProductSearchOutcome, searchProducts } from "./product-search.js";

/*
  THE FOLLOW-UP QUESTION (card c5c07674; acrobot 80108). WHAT TURNS IT RED: "és mennyi az ára?" goes to the model without the product asked about before; two
  follow-ups in a row lose it; the block of the earlier product goes out for a question that names ANOTHER one, or after a question between the two that did,
  or without saying whose it is; a dose of the earlier product leaves for the one asked about now; an outage is asked again and again; the whole history is searched.
*/
const hits = (name: string, gross = "34900.0000"): ProductSearchOutcome => ({
  ok: true,
  result: { hits: [{ productId: name, name, price: { gross, currency: "HUF" } }] }
});
const empty: ProductSearchOutcome = { ok: true, result: { hits: [] } };
const outage: ProductSearchOutcome = { ok: false, error: "product_search_unavailable", detail: "timeout" };

const TUNZE = "Mennyibe kerül a Tunze Turbelle Nanostream 6045?";
const PRICE = "És kb. mennyi lehet az ára? Egy becslés is elég.";

/** What the search gives for each found product's name without its size, as the OS does: all its packs, and how many there are. */
const byName = (answer: ProductSearchOutcome): Record<string, ProductSearchOutcome> => {
  const hits = answer.ok ? (answer.result as { hits?: unknown } | null)?.hits : null;
  const all = Array.isArray(hits) ? (hits as { name: string }[]) : [];
  return Object.fromEntries(
    all.map(({ name }) => {
      const packs = all.filter((hit) => isSameProduct(name, hit.name));
      return [lineName(name), { ok: true, result: { hits: packs, totalMatched: packs.length } }];
    })
  );
};
const catalogue = (answers: Record<string, ProductSearchOutcome>) => {
  const asked: [string, number | undefined][] = [];
  const search = (async (input, options) => {
    asked.push([input.query, options?.timeoutMs]);
    return answers[input.query] ?? empty;
  }) as typeof searchProducts;
  return { asked, search };
};

describe("the search of a question that names no product", () => {
  it("its own hit is the answer, and nothing else is asked", async () => {
    const { asked, search } = catalogue({ [TUNZE]: hits("Tunze 6045") });
    const turn = await searchProductsForTurn(TUNZE, ["Van Red Sea só?"], search);
    assert.equal(turn.fromEarlierQuestion, false);
    assert.deepEqual(asked, [[TUNZE, undefined]]);
  });

  it("goes back past a question without a product, the newest first, with the shorter wait", async () => {
    const { asked, search } = catalogue({ [TUNZE]: hits("Tunze 6045"), "Van Red Sea só?": hits("Red Sea só") });
    const turn = await searchProductsForTurn(PRICE, ["És van raktáron?", TUNZE, "Van Red Sea só?"], search);
    assert.deepEqual(turn, { outcome: hits("Tunze 6045"), fromEarlierQuestion: true });
    assert.deepEqual(asked, [
      [PRICE, undefined],
      [TUNZE, EARLIER_SEARCH_TIMEOUT_MS]
    ]);
  });

  it("three earlier questions at most, and none on a first question", async () => {
    const { asked, search } = catalogue({ [TUNZE]: hits("Tunze 6045") });
    assert.deepEqual(await searchProductsForTurn(PRICE, ["Van?", "Mennyi?", "Hány darab?", TUNZE], search), { outcome: empty, fromEarlierQuestion: false });
    assert.equal(asked.length, 1);
    await searchProductsForTurn(PRICE, ["És a hydra?", "Nyos?", "Vectra?", TUNZE], search);
    assert.equal(asked.length, 5);
    assert.deepEqual(await searchProductsForTurn(PRICE, [], search), { outcome: empty, fromEarlierQuestion: false });
  });

  it("an outage is not asked again, and one on the way back leaves the empty answer", async () => {
    const down = catalogue({ [PRICE]: outage, [TUNZE]: hits("Tunze 6045") });
    assert.deepEqual(await searchProductsForTurn(PRICE, [TUNZE], down.search), { outcome: outage, fromEarlierQuestion: false });
    assert.equal(down.asked.length, 1);
    const later = catalogue({ "És a Tunze?": outage, [TUNZE]: hits("Tunze 6045") });
    assert.deepEqual(await searchProductsForTurn(PRICE, ["És a Tunze?", TUNZE], later.search), { outcome: empty, fromEarlierQuestion: false });
    assert.equal(later.asked.length, 2);
  });

  it("a name the customer did not say, but the found product carries, is the same product", async () => {
    const { search } = catalogue({ "Mennyi a 6045?": hits("Tunze Turbelle Nanostream 6045 Áramoltató") });
    assert.equal((await searchProductsForTurn("És a Tunze raktáron van?", ["Mennyi a 6045?"], search)).fromEarlierQuestion, true);
  });

  it("a question that names another product gets no block of the earlier one", async () => {
    const { search } = catalogue({ [TUNZE]: hits("Tunze Turbelle Nanostream 6045 Áramoltató") });
    for (const question of ["És a Tunze 6105 mennyibe kerül?", "És az Ecotech pumpa?", "és a nero 5?"])
      assert.deepEqual(await searchProductsForTurn(question, [TUNZE], search), { outcome: empty, fromEarlierQuestion: false }, question);
  });

  it("another product named BETWEEN the two is the one they ask about now: no block of the first", async () => {
    const { search } = catalogue({ [TUNZE]: hits("Tunze Turbelle Nanostream 6045 Áramoltató") });
    for (const between of ["És az Ecotech Vectra M2?", "És a Tunze 6105?", "és a red sea só?", "Hydra van raktáron?"])
      for (const talk of [[between, TUNZE], ["Van raktáron?", between, TUNZE]])
        assert.equal((await searchProductsForTurn("És mennyi az ára?", talk, search)).fromEarlierQuestion, false, talk.join(" < "));
    // the same walk with a question in between that names nothing
    assert.equal((await searchProductsForTurn("És mennyi az ára?", ["Van raktáron?", TUNZE], search)).fromEarlierQuestion, true);
  });

  it("and so is a model that stands beside a count in the question between", async () => {
    const { search } = catalogue({ [TUNZE]: hits("Tunze Turbelle Nanostream 6045 Áramoltató") });
    assert.equal((await searchProductsForTurn("És raktáron van?", ["És a Tunze 6105 2 db mennyi?", TUNZE], search)).fromEarlierQuestion, false);
  });

  /*
    RED IF a question without a product's name is answered from whatever its few common words found (measured on 2026-12-24: "És mennyi az ára?" found a sea
    salt, "És hogyan adagoljam?" a coral dip, 6 of 6 answers were about the wrong product).
  */
  it("what a question that names nothing finds by itself is not used: the product asked about before is, or none", async () => {
    const noise = { "És mennyi az ára?": hits("Fauna Marin Sea Salt"), "És hogyan adagoljam?": hits("Blue Life Coral Rx") };
    const { search } = catalogue({ [TUNZE]: hits("Tunze 6045"), ...noise });
    for (const question of Object.keys(noise)) {
      assert.deepEqual(await searchProductsForTurn(question, [TUNZE], search), { outcome: hits("Tunze 6045"), fromEarlierQuestion: true });
      // the pump nobody found is what they ask about; and a first question has nothing before it
      for (const earlier of [["És a Zentro X99 pumpa?", TUNZE], []])
        assert.deepEqual(await searchProductsForTurn(question, earlier, search), { outcome: empty, fromEarlierQuestion: false }, earlier.join());
    }
    // the noise of a question passed over does not come back either
    assert.deepEqual(await searchProductsForTurn("Van raktáron?", ["És mennyi az ára?", TUNZE], search), { outcome: hits("Tunze 6045"), fromEarlierQuestion: true });
  });

  describe("another pack of the same product", () => {
    const ENERGY = "Mennyibe kerül az Aquaforest Energy 50ml közeli lejáratú?";
    const LITRE = "És az 1 literes mennyibe kerül?";
    const many = (...names: string[]): ProductSearchOutcome => ({ ok: true, result: { projectionVersion: 3, hits: names.map((name) => ({ name })) } });
    const old = "(Aquaforest Energy 50ml - KÖZELI LEJÁRATÚ TERMÉK (2022.10)";
    const component = "Aquaforest - Component 1+2+3+ 3x5000ml";

    it("comes from a search by the product's name, whatever the question itself found", async () => {
      const { asked, search } = catalogue({ [LITRE]: many(component), [ENERGY]: many(old), "Aquaforest Energy": many("Aquaforest Energy 10ml", "Aquaforest Energy 1000ml", "Aquaforest Energy Plus 1000ml") });
      assert.deepEqual(await searchProductsForTurn(LITRE, [ENERGY], search), { outcome: many("Aquaforest Energy 1000ml"), fromEarlierQuestion: false });
      assert.deepEqual(asked.at(-1), ["Aquaforest Energy", EARLIER_SEARCH_TIMEOUT_MS]);
      // and the question after it is about that pack, as an earlier question's product
      assert.deepEqual(await searchProductsForTurn("És van raktáron?", [LITRE, ENERGY], search), { outcome: many("Aquaforest Energy 1000ml"), fromEarlierQuestion: true });
    });

    it("is not searched when the earlier question already found it", async () => {
      const { asked, search } = catalogue({ [ENERGY]: many(old, "Aquaforest Energy 1000ml", component) });
      assert.deepEqual((await searchProductsForTurn(LITRE, [ENERGY], search)).outcome, many("Aquaforest Energy 1000ml"));
      assert.equal(asked.length, 2);
    });

    it("that the catalogue does not have is said to be missing, and nothing else is offered", async () => {
      const { search } = catalogue({ [LITRE]: many(component), [ENERGY]: many(old), "Aquaforest Energy": many("Aquaforest Energy 10ml", component) });
      assert.deepEqual(await searchProductsForTurn(LITRE, [ENERGY], search), { outcome: many(), fromEarlierQuestion: false, noPack: "missing" });
      assert.deepEqual(await searchProductsForTurn("És mennyi az ára?", [LITRE, ENERGY], search), { outcome: empty, fromEarlierQuestion: false, noPack: "missing" });
    });

    it("without a size: every pack; an outage stays an outage; and a pump asked in between takes its place", async () => {
      const larger = "És a nagyobb kiszerelés?";
      const answers = { [ENERGY]: many(old), "Aquaforest Energy": many("Aquaforest Energy 10ml", "Aquaforest Energy 50ml", component) };
      assert.deepEqual((await searchProductsForTurn(larger, [ENERGY], catalogue(answers).search)).outcome, many("Aquaforest Energy 10ml", "Aquaforest Energy 50ml"));
      assert.deepEqual(await searchProductsForTurn(LITRE, [ENERGY], catalogue({ ...answers, "Aquaforest Energy": outage }).search), { outcome: outage, fromEarlierQuestion: false });
      assert.deepEqual(await searchProductsForTurn(LITRE, ["És a Zentro X99?", ENERGY], catalogue(answers).search), { outcome: empty, fromEarlierQuestion: false });
      assert.deepEqual(await searchProductsForTurn(LITRE, [], catalogue({ [LITRE]: many(component) }).search), { outcome: many(), fromEarlierQuestion: false });
    });

    /*
      WHOSE OTHER PACK (barracuda, #167). RED IF the first hit is taken where the earlier question fits several products: the customer got another product's price,
      and its dose passed the guard as the asked product's own.
    */
    const SALT = "Mennyibe kerül az Aquaforest Reef Salt 22kg?";
    const salts = ["Aquaforest Reef Salt+ 22kg", "Aquaforest Reef Salt - Tengeri só 22kg (vödör)"];
    const saltPacks = many("Aquaforest Reef Salt+ 5kg", "Aquaforest Reef Salt - Tengeri só 5kg (doboz)", ...salts);
    const saltSearch = (question: string, names: string[]) => catalogue({ [question]: many(...names), "Aquaforest Reef Salt+": saltPacks, "Aquaforest Reef Salt Tengeri só": saltPacks });
    const FOOD = "Mennyibe kerül az Aquaforest Energy koralltáp?";
    const GENERAL = "Milyen koralltápot ajánlasz?";
    const unclear = { outcome: empty, fromEarlierQuestion: false, noPack: "unclear" };
    for (const [name, question, earlier, search] of [
      ["two salts fit, the plus first", "És az 5 kg-os mennyibe kerül?", SALT, saltSearch(SALT, salts)],
      ["two salts fit, the plus last", "És az 5 kg-os mennyibe kerül?", SALT, saltSearch(SALT, [...salts].reverse())],
      ["no name fits, and the first hit is another product", LITRE, FOOD, catalogue({ [FOOD]: many("Aquaforest AF Build 250ml", "Aquaforest Energy 50ml"), "Aquaforest AF Build": many("Aquaforest AF Build 1000ml") })],
      ["a general question, three products", "És az 1 literes hogyan adagoljam?", GENERAL, catalogue({ [GENERAL]: many("Fauna Marin AMIN 250ml", "Aquaforest Energy 50ml", "Red Sea Reef Energy 500ml"), "Fauna Marin AMIN": many("Fauna Marin AMIN 1000ml") })]
    ] as const)
      it(`is not guessed: ${name}`, async () => {
        assert.deepEqual(await searchProductsForTurn(question, [earlier], search.search), unclear);
        // both salts are asked for their 5 kg pack, and both have one; where no name fits, nothing is searched for the guess
        assert.equal(search.asked.length, earlier === SALT ? 4 : 2);
      });

    /*
      ONLY ONE OF THEM HAS THE SIZE (card 2ff265ed: nine of nine answers did not find the 25 kg salt). RED IF it is asked back or not found though one product has the
      pack; if a plus the customer did not say is chosen for them; if the answer is not told to name it, or its dose may go out; or if an outage reads as "no such pack".
    */
    describe("when the earlier question fits several products, by the size", () => {
      const ASKS_25 = "És a 25 kg-os?";
      const both = (withSize: "salt" | "plus" | "none", order = salts) =>
        catalogue({
          [SALT]: many(...order),
          "Aquaforest Reef Salt+": many("Aquaforest Reef Salt+ 22kg", ...(withSize === "plus" ? ["Aquaforest Reef Salt+ 25kg"] : [])),
          "Aquaforest Reef Salt Tengeri só": many("Aquaforest Reef Salt - Tengeri só 5kg", ...(withSize === "salt" ? ["Aquaforest Reef Salt - Tengeri só 25kg (doboz)"] : []))
        });
      for (const order of [salts, [...salts].reverse()])
        it(`it is the one that has it (${order[0]} first)`, async () => {
          const turn = await searchProductsForTurn(ASKS_25, [SALT], both("salt", order).search);
          assert.deepEqual(turn, { outcome: many("Aquaforest Reef Salt - Tengeri só 25kg (doboz)"), fromEarlierQuestion: false, withoutDoses: true, packOfOne: true });
        });
      it("the model gets it without the dose it may not tell", async () => {
        const pack = { name: "Aquaforest Reef Salt - Tengeri só 25kg (doboz)", price: { gross: 41000 } };
        const { search } = catalogue({ [SALT]: many(...salts), "Aquaforest Reef Salt Tengeri só": { ok: true, result: { hits: [{ ...pack, knowledge: [{ field: "dosing", value: "1 g/1 L" }] }] } } });
        assert.deepEqual((await searchProductsForTurn(ASKS_25, [SALT], search)).outcome, { ok: true, result: { hits: [pack] } });
      });
      it("the same size again is the same question: what it found, without a dose (murena, \"22kg\", 2026-12-24)", async () => {
        const facts = { knowledge: [{ field: "dosing", value: "1 g/1 L" }] };
        const other = "Aquaforest Sea Salt - Tengeri só 25kg";
        for (const asks of ["22kg", "És a 22 kg-os?"]) {
          const { asked, search } = catalogue({ [SALT]: { ok: true, result: { hits: [...salts, other].map((name) => ({ name, ...facts })) } } });
          assert.deepEqual(await searchProductsForTurn(asks, [SALT], search), { outcome: { ok: true, result: { hits: salts.map((name) => ({ name })) } }, fromEarlierQuestion: false });
          assert.equal(asked.length, 2);
        }
      });
      it("a plus is not chosen for them, and no pack at all is said so", async () => {
        assert.deepEqual(await searchProductsForTurn(ASKS_25, [SALT], both("plus").search), unclear);
        assert.deepEqual(await searchProductsForTurn(ASKS_25, [SALT], both("none").search), { ...unclear, noPack: "missing" });
      });
      it("an outage stays one", async () => {
        const { search } = catalogue({ [SALT]: many(...salts), "Aquaforest Reef Salt+": outage, "Aquaforest Reef Salt Tengeri só": many("Aquaforest Reef Salt - Tengeri só 25kg") });
        assert.deepEqual((await searchProductsForTurn(ASKS_25, [SALT], search)).outcome, outage);
      });
      it("no size, or more than three products: asked back without a search", async () => {
        const larger = both("salt");
        assert.deepEqual(await searchProductsForTurn("És a nagyobb kiszerelés?", [SALT], larger.search), unclear);
        const reef = "Mennyibe kerül a Modern Reef 100ml?";
        const four = catalogue({ [reef]: many(...["Cink", "Jód", "Bór", "Vas"].map((name) => `Modern Reef ${name} 100ml`)), "Modern Reef Cink": many("Modern Reef Cink 25kg") });
        assert.deepEqual(await searchProductsForTurn(ASKS_25, [reef], four.search), unclear);
        assert.deepEqual([larger.asked.length, four.asked.length], [2, 2]);
      });
    });

    it("is the one whose whole name was said: Bio S and Pro Bio S, Ion-X A and B", async () => {
      for (const [said, names, wanted] of [
        ["Mennyibe kerül az Aquaforest Bio S 10ml?", ["Aquaforest Pro Bio S", "Aquaforest Bio S"], "Aquaforest Bio S"],
        ["Mennyibe kerül a Modern Reef Ion-X A gyanta 10ml?", ["Modern Reef ION-X B gyanta", "Modern Reef Ion-X A gyanta"], "Modern Reef Ion-X A gyanta"]
      ] as const) {
        const { search } = catalogue({ [said]: many(...names.map((name) => `${name} 10ml`)), ...Object.fromEntries(names.map((name) => [name, many(`${name} 50ml`)])) });
        assert.deepEqual(await searchProductsForTurn("És az 50 ml-es?", [said], search), { outcome: many(`${wanted} 50ml`), fromEarlierQuestion: false, asked: [`${wanted} 50ml`] });
      }
      // here the "a" is an article, and says neither; at the start of a sentence too (barracuda on #174: the A's price and dose went out)
      const knowledge = [{ field: "dosingMode", value: "FIXED", source: "MANUFACTURER_PAGE" }, { field: "dosing", value: "1 ml/100 L/day", source: "MANUFACTURER_PAGE" }];
      const pack = (letter: string, size: string) => ({ ok: true as const, result: { hits: [{ name: `Modern Reef Ion-X ${letter} gyanta ${size}`, knowledge }] } });
      for (const [ion, dose] of [
        ["Mennyibe kerül a Modern Reef Ion-X gyanta 10ml?", false],
        ["Szia! A Modern Reef Ion-X gyanta 10ml mennyibe kerül?", false],
        ["Jó napot. A Modern Reef Ion-X gyanta 10ml érdekel.", false],
        ["Érdekel A Modern Reef Ion-X gyanta 10ml", false],
        ["Szia! A Modern Reef Ion-X A gyanta 10ml mennyibe kerül?", true]
      ] as const) {
        const [a, b] = [pack("A", "10ml"), pack("B", "10ml")];
        const { search } = catalogue({ [ion]: { ok: true, result: { hits: [...b.result.hits, ...a.result.hits] } }, "Modern Reef Ion-X B gyanta": pack("B", "50ml"), "Modern Reef Ion-X A gyanta": pack("A", "50ml") });
        const priced = await searchProductsForTurn("És az 50 ml-es?", [ion], search);
        assert.deepEqual(priced, dose ? { outcome: pack("A", "50ml"), fromEarlierQuestion: false, asked: ["Modern Reef Ion-X A gyanta 50ml"] } : unclear, ion);
        const dosed = catalogue({ ...byName(a), ...byName(b), [ion]: { ok: true, result: { hits: [...b.result.hits, ...a.result.hits] } } }).search;
        assert.deepEqual((await searchProductsForTurn("És hogyan adagoljam?", [ion], dosed)).dose?.names, dose ? ["Modern Reef Ion-X A gyanta 10ml"] : undefined, ion);
      }
    });

    it("a small a after the name may be the letter, so the B is not chosen for its size", async () => {
      for (const said of ["mennyibe kerül a modern reef ion-x a gyanta 10ml?", "Mennyibe kerül a gyanta, a Modern Reef Ion-X a boltban, 10ml?"]) {
        const { search } = catalogue({ [said]: many("Modern Reef Ion-X B gyanta 10ml", "Modern Reef Ion-X A gyanta 10ml"), "Modern Reef Ion-X B gyanta": many("Modern Reef Ion-X B gyanta 50ml") });
        assert.deepEqual(await searchProductsForTurn("És az 50 ml-es?", [said], search), unclear, said);
      }
    });

    /*
      THE SEARCH READS THE DESCRIPTIONS TOO. Measured 2026-12-24 on the shop's catalogue: after "Trace 1" and "Cink" it found the Trace 2 and the ONE4REEF alone, and their price
      was given for the asked one's other pack. RED IF a hit is taken whose name lacks a word that is no kind of product; or a coral food is refused for being called one.
    */
    it("is no other product that the search found by its description", async () => {
      for (const [said, hit, line] of [
        ["Mennyibe kerül a Fauna Marin Trace 1 Metallic 250ml?", "Fauna Marin Trace 2 Metallic", "Fauna Marin Trace 2 Metallic"],
        ["Mennyibe kerül a Modern Reef Cink 250ml?", "Modern Reef ONE4REEF", "Modern Reef ONE4REEF"],
        ["mennyibe kerül a modern reef cink 250ml?", "Modern Reef ONE4REEF", "Modern Reef ONE4REEF"],
        ["Mennyibe kerül az Aquaforest jódadalék 250ml?", "Aquaforest Kalium", "Aquaforest Kalium"],
        ...["teszt", "lámpa", "pumpa", "tartó"].map((article) => [`Mennyibe kerül az Aquaforest Kalium ${article} 250ml?`, "Aquaforest Kalium", "Aquaforest Kalium"] as const)
      ] as const) {
        const knowledge = [{ field: "dosingMode", value: "FIXED", source: "MANUFACTURER_PAGE" }, { field: "dosing", value: "1 ml/100 L/day", source: "MANUFACTURER_PAGE" }];
        const found: ProductSearchOutcome = { ok: true, result: { hits: [{ name: `${hit} 250ml`, knowledge }] } };
        const { search } = catalogue({ [said]: found, [line]: many(`${hit} 500ml`) });
        assert.deepEqual((await searchProductsForTurn("És az 500 ml-es?", [said], search)).noPack, "unclear", said);
        assert.equal((await searchProductsForTurn("És hogyan adagoljam?", [said], catalogue({ ...byName(found), [said]: found }).search)).dose, undefined, said);
      }
    });
    it("is given when one product is meant: the plus is said, or every hit is a pack of it", async () => {
      const plus = "Mennyibe kerül az Aquaforest Reef Salt+ 22kg?";
      assert.deepEqual((await searchProductsForTurn("És az 5 kg-os?", [plus], saltSearch(plus, salts).search)).outcome, many("Aquaforest Reef Salt+ 5kg"));
      const { search } = catalogue({ [FOOD]: many(old, "Aquaforest Energy 10ml"), "Aquaforest Energy": many("Aquaforest Energy 1000ml") });
      assert.deepEqual((await searchProductsForTurn("És az 1 literesből van?", [FOOD], search)).outcome, many("Aquaforest Energy 1000ml"));
    });

    it("the tank beside it is no pack", async () => {
      const both = "És az 1 literes jó a 200 literes akváriumhoz?";
      const { search } = catalogue({ [ENERGY]: many(old), "Aquaforest Energy": many("Aquaforest Energy 200 l", "Aquaforest Energy 1 l") });
      assert.deepEqual((await searchProductsForTurn(both, [ENERGY], search)).outcome, many("Aquaforest Energy 1 l"));
    });
  });

  /*
    WHAT A FOLLOW-UP FINDS IN DESCRIPTIONS ONLY (barracuda, #167; acrobot 80346). RED IF another product's dose reaches the guard as its own: by a sentence of the
    list, or by one the list does not know ("kapszulát"), which only the found names can tell.
  */
  it("a dosing question in other words does not bring another product with its dose", async () => {
    const amin: ProductSearchOutcome = { ok: true, result: { hits: [{ name: "Fauna Marin AMIN 1000ml", knowledge: [{ field: "dosing", value: "0.5 ml/100 L/day" }] }] } };
    const ENERGY = "Mennyibe kerül az Aquaforest Energy 50ml?";
    const DOSE = "Adagolj naponta 0,5 ml-t 100 literre.";
    assert.equal(guardAnswerDoses(DOSE, outcomeForDoseGuard({ outcome: amin, fromEarlierQuestion: false, asked: ["Fauna Marin AMIN 1000ml"] })).ok, true, "asked for by its name");
    for (const question of ["És 300 literre mennyi kell?", "És mennyit adjak naponta?", "És egy hónapra hány kapszulát vegyek?"]) {
      const { search } = catalogue({ [question]: amin, [ENERGY]: hits("Aquaforest Energy 50ml") });
      const turn = await searchProductsForTurn(question, [ENERGY], search);
      assert.doesNotMatch(JSON.stringify(turn), /AMIN/, question);
      assert.equal(guardAnswerDoses(DOSE, outcomeForDoseGuard(turn)).ok, false, question);
      // passed over by the next question as well, and not as the product they meant
      assert.doesNotMatch(JSON.stringify(await searchProductsForTurn("És mennyi az ára?", [question, ENERGY], search)), /AMIN/, question);
    }
  });
  it("a first question may be found by its description, a follow-up by a word of the name", async () => {
    const skimmer = "Van fehérjelehabzó?";
    const { search } = catalogue({ [skimmer]: hits("Nyos Quantum 120"), "És koralltápok?": hits("Fauna Marin AMIN koralltáp"), "És habot?": hits("Hab szűrő"), "És a 6105?": hits("Tunze 6105"), "És a 610?": hits("Tunze 6105") });
    assert.deepEqual(await searchProductsForTurn(skimmer, [], search), { outcome: hits("Nyos Quantum 120"), fromEarlierQuestion: false });
    assert.deepEqual(await searchProductsForTurn("És mennyi az ára?", [skimmer], search), { outcome: hits("Nyos Quantum 120"), fromEarlierQuestion: true });
    assert.deepEqual(await searchProductsForTurn(skimmer, [TUNZE], search), { outcome: empty, fromEarlierQuestion: false });
    for (const question of ["És koralltápok?", "És habot?", "És a 6105?"])
      assert.equal(classifyProductContext((await searchProductsForTurn(question, [TUNZE], search)).outcome), "hits", question);
    assert.equal(classifyProductContext((await searchProductsForTurn("És a 610?", [TUNZE], search)).outcome), "empty");
  });

  /*
    A GREETING IS NO QUESTION (barracuda on #167). RED IF "Szia!" makes the first real question a follow-up: "Van homok?" then found nothing, and the customer was told so.
  */
  it("the first question that names something is the first one, whatever was said before it", async () => {
    const skimmer = "Van fehérjelehabzó?";
    const { search } = catalogue({ [skimmer]: hits("Nyos Quantum 120"), [TUNZE]: hits("Tunze 6045"), "És 3 kanállal elég?": hits("Coral Food 3") });
    for (const before of [["Szia!"], ["Jó napot kívánok!", "Sziasztok"], ["Segítséget szeretnék kérni."], ["Szép napot!"], ["Kellemes napot!"], ["Hali!"], ["Kérdezhetek valamit?"], ["Érdeklődni szeretnék."]]) {
      assert.deepEqual(await searchProductsForTurn(skimmer, before, search), { outcome: hits("Nyos Quantum 120"), fromEarlierQuestion: false }, before.join());
      // and it is found again for the question after it
      assert.deepEqual(await searchProductsForTurn("És mennyi az ára?", [skimmer, ...before], search), { outcome: hits("Nyos Quantum 120"), fromEarlierQuestion: true }, before.join());
    }
    assert.equal(classifyProductContext((await searchProductsForTurn(skimmer, ["Szia!", TUNZE], search)).outcome), "empty", "a product was named before");
    // a small number alone is no name
    assert.doesNotMatch(JSON.stringify(await searchProductsForTurn("És 3 kanállal elég?", [TUNZE], search)), /Coral Food/);
  });

  /*
    THE EARLIER PRODUCT'S DOSE (acrobot 80353: one product, FIXED and the maker's, and the question is about dosing). RED IF one of the three is not asked for, or the
    guard gets more than that one dose.
  */
  describe("the dose of the product asked about before", () => {
    const AMIN = "Mennyibe kerül a Fauna Marin AMIN 1000ml?";
    const ASKS = "És hogyan adagoljam?";
    const DOSE = "Az AMIN adagja: naponta 0,5 ml 100 literre.";
    const fact = (field: string, value: string, source = "MANUFACTURER_PAGE") => ({ field, value, source });
    const FIXED = [fact("dosingMode", "FIXED"), fact("dosing", "0.5 ml/100 L/day")];
    const found = (...of: [string, object[]?][]): ProductSearchOutcome => ({ ok: true, result: { hits: of.map(([name, knowledge]) => ({ name, ...(knowledge ? { knowledge } : {}) })) } });
    const amin = "Fauna Marin AMIN 1000ml - aminosav, koralltáp";
    const ask = async (question: string, answer: ProductSearchOutcome, earlier: string[] = [AMIN], more: Record<string, ProductSearchOutcome> = {}) => {
      const turn = await searchProductsForTurn(question, earlier, catalogue({ ...byName(answer), ...Object.assign({}, ...Object.values(more).map(byName)), [AMIN]: answer, ...more }).search);
      return { turn, out: guardAnswerDoses(DOSE, outcomeForDoseGuard(turn)).ok };
    };
    for (const question of [ASKS, "És mennyi az adagja?", "És 300 literre mennyi kell?", "És mennyit adjak naponta?", "És milyen gyakran adjam?", "És hány ml kell?", "És a 200 literesembe mennyit tegyek?", "200 literes akváriumom van, mennyi kell belőle?", "Az akváriumom 200 literes, mennyi kell?"])
      it(`may be said: ${question}`, async () => {
        const { turn, out } = await ask(question, found([amin, FIXED], ["Blue Life Coral Rx", [fact("dosingMode", "FIXED"), fact("dosing", "9 ml/100 L/day")]]));
        assert.deepEqual([turn.dose, turn.fromEarlierQuestion, out], [{ value: "0.5 ml/100 L/day", names: [amin] }, true, true]);
        assert.equal(guardAnswerDoses("Naponta 9 ml 100 literre.", outcomeForDoseGuard(turn)).ok, false, "the other hit's dose is not the asked product's");
      });
    it("the product named with the customer's litres is the asked one, after another question too", async () => {
      for (const question of ["Mennyit adagoljak a Fauna Marin AMIN 1000 ml-esből 200 literre?", "200 literes akváriumom van, mennyi Fauna Marin AMIN-t adjak naponta?", "Az akváriumom 200 literes, mennyi AMIN kell?",
        "200 liter vizem van, mennyi AMIN kell?", "Az akváriumomban 200 liter víz van, mennyi AMIN-t adjak?", "Kétszáz literes rendszerünk van, mennyi AMIN-t adjunk?"]) {
        const own = found([amin, FIXED], ["Fauna Marin Recon X 500ml"]);
        for (const earlier of [[], ["Van Tunze áramoltató?"]]) {
          const { turn, out } = await ask(question, found(["Tunze 6045"]), earlier, { [question]: own });
          assert.deepEqual([turn.asked, turn.withoutDoses, out], [[amin], undefined, true], `${question} ${earlier}`);
        }
      }
    });
    /*
      A FIRST QUESTION THAT NAMES NO PRODUCT (acrobot 80673): the search leaves out the words that ask, so it finds many. RED IF one of the found doses goes out without its product's name.
    */
    for (const question of ["Mennyit adjak a halaknak naponta?", "Hogyan adagoljam a kalciumot?", "Mennyi jódot adjak hetente?", "Mennyi aminosavat adjak naponta?", "Mennyi Fauna Marin koralltápot adjak?", "Mennyit adjak a koralloknak naponta?"])
      it(`the dose of what it finds needs its name: ${question}`, async () => {
        const { turn } = await ask(question, found(), [], { [question]: found(["Aquaforest Energy 50ml"], [amin, FIXED]) });
        const rule = (text: string) => { const result = guardAnswerDoses(text, outcomeForDoseGuard(turn)); return result.ok ? "out" : result.rule; };
        assert.deepEqual(
          [turn.asked, ...["Naponta 0,5 ml 100 liter vízhez.", "Az Aquaforest Energy adagja naponta 0,5 ml 100 liter vízhez.", "Az AMIN adagja naponta 0,5 ml 100 liter vízhez."].map(rule)],
          [undefined, "no-product-named", "no-product-named", "out"]
        );
      });
    it("a first question that names the product gets its dose with or without the name", async () => {
      for (const question of ["Hogyan adagoljam a Fauna Marin AMIN 1000ml-t?", "Mennyi AMIN-t adjak?", "mennyi az amin adagolása?"]) {
        const { turn } = await ask(question, found(), [], { [question]: found([amin, FIXED], ["Aquaforest Energy 50ml"]) });
        assert.deepEqual([turn.asked, guardAnswerDoses("A gyártó szerint naponta 0,5 ml 100 liter vízhez.", outcomeForDoseGuard(turn)).ok], [[amin], true], question);
      }
      // everyday words of a name name a kind of product; the whole name is needed when it has no other
      const vitalis = "Vitalis SPS Coral food 50g";
      for (const [question, asked] of [["Mennyi SPS food kell naponta?", undefined], ["Mennyi Vitalis SPS Coral food kell naponta?", [vitalis]]] as const)
        assert.deepEqual((await ask(question, found(), [], { [question]: found([vitalis, FIXED]) })).turn.asked, asked, question);
    });
    /*
      THE DOSE BELONGS TO ONE PRODUCT (acrobot 80427). RED IF the sentence that says it, or a nameless one after another product's, may name anybody else.
    */
    it("goes out for that product only", async () => {
      const { turn } = await ask(ASKS, found([amin, FIXED], ["Aquaforest Energy 1000ml"]));
      const out = (text: string) => guardAnswerDoses(text, outcomeForDoseGuard(turn)).ok;
      for (const text of [
        DOSE, "A Fauna Marin AMIN adagja naponta 0,5 ml 100 literre.", "Az AMIN-ból naponta 0,5 ml kell 100 literre.", "A Fauna Marin AMIN 1000ml adagolása: 0,5 ml / 100 liter / nap.",
        "Az Amin adagja naponta 0,5 ml 100 literre.", "Az AMIN adagja:\n- naponta 0,5 ml 100 literre", "A Fauna Marin AMIN jó választás. A gyártó szerint naponta 0,5 ml 100 literre.",
        "Az AMIN jó választás. Az adagja naponta 0,5 ml 100 literre.", "Az AMIN jó választás. A Fauna Marin ajánlása: naponta 0,5 ml 100 literre.", "Az AMIN jó választás. Naponta 0,5 ml kell 100 literre.",
        // as gpt-5.1 wrote it in the measurement of 2026-12-24: one bare heading between the name and the dose
        "A Fauna Marin AMIN egy koncentrált aminosavkeverék.\n\nA gyártó ajánlása szerint:\n- **Adag:** **0,5 ml / 100 liter / nap**", "Az AMIN koralltáp.\n\nA forgalmazó adatai alapján az adagolás:\n**0,5 ml / 100 liter akváriumvíz / nap** az irányadó adag.",
        ...["Belőle", "Általában", "A katalógusunk szerint", "Az akváriumodhoz", "A hivatalos adagja", "A gyártó javasolja:", "A csomagolás szerint", "A gyártó ezt írja:"].map((start) => `Az AMIN koralltáp. ${start} naponta 0,5 ml 100 literre.`),
        "**AMIN**\n- Mennyiség: naponta 0,5 ml 100 literre", "**Fauna Marin AMIN**\n- Adagolás: naponta 0,5 ml 100 literre", "Szia! Az AMIN adagja naponta 0,5 ml 100 L vízre.",
        "Az Aquaforest Energy adagját nem tudom. Az AMIN adagja naponta 0,5 ml 100 literre."
      ])
        assert.equal(out(text), true, text);
      for (const text of [
        "Az Aquaforest Energy adagja naponta 0,5 ml 100 literre.", "A Red Sea Reef Energy adagja naponta 0,5 ml 100 literre.", "Az AMIN és az Energy adagja naponta 0,5 ml 100 literre.",
        "Aquaforest Energy:\n- naponta 0,5 ml 100 literre", "Az Aquaforest Energy is jó. Az adagja naponta 0,5 ml 100 literre.",
        // without the product's own name, or with another one in small letters (barracuda on #170)
        "Naponta 0,5 ml 100 literre.", "A gyártó (Fauna Marin) ajánlása: naponta 0,5 ml 100 literre.", "Az aquaforest energy adagja naponta 0,5 ml 100 literre.", "A magnézium adagja naponta 0,5 ml 100 literre.",
        "A ballingból naponta 0,5 ml 100 literre.", "**Aquaforest Energy**\nSPS koralltáp.\nAdagolás: naponta 0,5 ml 100 literre.", "Az AMIN jó. Az energy is jó. Az adagja naponta 0,5 ml 100 literre.", "Az AMIN és az Aquaforest Energy is jó. Az adagja naponta 0,5 ml 100 literre.",
        // a subject of its own, in small letters, after a sentence about the asked one (barracuda, 80519)
        "Az AMIN jó választás. Az energy adagja naponta 0,5 ml 100 literre.", "Az AMIN jó választás. A magnézium adagja naponta 0,5 ml 100 literre.", "Az AMIN mellé a magnézium is kell. Abból naponta 0,5 ml 100 literre.",
        "Az AMIN jó választás. A koralltáp adagja naponta 0,5 ml 100 literre.",
        // the sentence before recommends another one instead of it, or beside it (barracuda, 80578)
        "Az AMIN helyett magnéziumot adj. Belőle naponta 0,5 ml 100 literre.", "Az AMIN helyett magnéziumot adj. Általában naponta 0,5 ml 100 literre.", "Az AMIN helyett magnéziumot adj.\nAdagolás:\n- naponta 0,5 ml 100 literre",
        "Az AMIN mellé az energy is kell. Az adagja naponta 0,5 ml 100 literre.", "Az AMIN jó, de az energy jobb. Ennek adagja naponta 0,5 ml 100 literre.", "Az AMIN helyett az energy kell: naponta 0,5 ml 100 literre.",
        // the heading says something else, there are two of them, or the line over it is about another product
        "Az AMIN jó választás.\nAz energy adagolása:\n- naponta 0,5 ml 100 literre", "Az AMIN jó választás.\nAdagolás:\nA gyártó szerint:\n- naponta 0,5 ml 100 literre", "Az Aquaforest Energy is jó.\nAdagolás:\n- naponta 0,5 ml 100 literre",
        "Az AMIN jó választás.\nAdagolás:\n- energy: naponta 0,5 ml 100 literre", "Az AMIN jó választás. Ez a gyártó ajánlása. Naponta 0,5 ml 100 literre.",
        "A kalkwasser adagja naponta 0,5 ml 100 literre.", "A másik adagja naponta 0,5 ml 100 literre.", "Mindkettőből naponta 0,5 ml 100 literre."
      ])
        assert.equal(out(text), false, text);
    });
    /*
      THE MAKER'S SOURCE ON ANOTHER PACK (acrobot 80555). RED IF the AMIN 1000 ml, whose dose stands on our shop's page, is refused beside the 250 ml with the same one from the maker;
      or if another brand, another product, another dose, another mode, or a pack that says no dose itself is enough.
    */
    it("stands on the maker's source of another pack", async () => {
      const said = (value: string, source: string, mode = "FIXED") => [fact("dosingMode", mode), fact("dosing", value, source)];
      const [SHOP, MAKER, D] = ["SUPPLIER_PAGE", "MANUFACTURER_PAGE", "0.5 ml/100 L/day"];
      const small = "Fauna Marin AMIN 250ml - aminosav, koralltáp", middle = "Fauna Marin AMIN 500ml - aminosav, koralltáp";
      const doseWith = async (...of: [string, string | null, object[]][]) =>
        (await ask(ASKS, { ok: true, result: { hits: of.map(([name, brand, knowledge]) => ({ name, brand, knowledge })) } })).turn.dose;
      const big: [string, string, object[]] = [amin, "Fauna Marin", said(D, SHOP)];
      assert.deepEqual(await doseWith(big, [small, "Fauna Marin", said(D, MAKER)]), { value: D, names: [amin] });
      for (const [why, ...of] of [
        ["no maker anywhere", big, [small, "Fauna Marin", said(D, SHOP)]],
        ["another brand", big, [small, "Másik", said(D, MAKER)]],
        ["no brand", big, [small, null, said(D, MAKER)]],
        ["another product", big, ["Fauna Marin Balling 250ml", "Fauna Marin", said(D, MAKER)]],
        ["another dose on the shop's page of a third pack", big, [small, "Fauna Marin", said(D, MAKER)], [middle, "Fauna Marin", said("1 ml/100 L/day", SHOP)]],
        ["another dose of another brand's pack", big, [small, "Fauna Marin", said(D, MAKER)], [middle, "Másik", said("1 ml/100 L/day", SHOP)]],
        ["another mode", big, [small, "Fauna Marin", said(D, MAKER)], [middle, "Fauna Marin", [fact("dosingMode", "TEST_DEPENDENT")]]],
        ["the asked pack says none", [amin, "Fauna Marin", []], [small, "Fauna Marin", said(D, MAKER)]]
      ] as [string, ...[string, string | null, object[]][]][])
        assert.equal(await doseWith(...of), undefined, why);
    });
    /*
      NO MODE AT ALL (acrobot 81474): the Coral Snow Plus has the maker's dose and no `dosingMode`. RED IF its follow-up loses the dose, or tells it without its frequency.
      The rows of "may not" below hold what still takes it away: a mode that is not FIXED, another pack's dose, a supplier's page.
    */
    it("a dose with no mode is told as at the first question, with its frequency", async () => {
      const snow = "Korallen-zucht Coral Snow Plus 500ml", question = "Mennyibe kerül a Coral Snow Plus 500 ml?", value = "1 ml/100 L, 1-2/week";
      const { turn } = await ask(ASKS, found(), [question], { [question]: found([snow, [fact("dosing", value)]]) });
      assert.deepEqual(turn.dose, { value, names: [snow] });
      const out = (text: string) => guardAnswerDoses(text, outcomeForDoseGuard(turn)).ok;
      const dose = "A Coral Snow Plus adagja 100 literre 1 ml";
      assert.deepEqual([out(`${dose}, heti 1–2 alkalommal.`), out(`${dose} hetente.`), out(`${dose}, heti 2–3 alkalommal.`)], [true, false, false]);
    });
    it("goes out for a product whose name has no telling word", async () => {
      const name = "Fauna Marin Red M 500ml - alga elleni szer", question = "Mennyibe kerül a Fauna Marin Red M 500ml?";
      const { turn } = await ask(ASKS, found(), [question], { [question]: found([name, FIXED]) });
      const out = (text: string) => guardAnswerDoses(text, outcomeForDoseGuard(turn)).ok;
      assert.deepEqual([out("A Red M adagja naponta 0,5 ml 100 literre."), out("A Fauna Marin adagja naponta 0,5 ml 100 literre.")], [true, false]);
    });
    // RED IF the mark in a product's name cuts the sentence, or one at a real sentence end does not
    it("reads a name with a sentence mark in it whole", async () => {
      const D = "naponta 0,5 ml 100 literre";
      const outOf = async (name: string, ask1: string) => {
        const { turn } = await ask(ASKS, found(), [ask1], { [ask1]: found([name, FIXED]) });
        return (text: string) => guardAnswerDoses(text, outcomeForDoseGuard(turn));
      };
      const xepta = await outOf("Xepta NP-Out! - nitrát- és foszfátmegkötő 500ml", "Mennyibe kerül a Xepta NP-Out! 500ml?");
      for (const text of [`A Xepta NP-Out! nitrát adagja ${D}.`, `A Xepta NP-Out! adagja ${D}.`, `**Xepta NP-Out!** adagja ${D}.`]) assert.equal(xepta(text).ok, true, text);
      assert.deepEqual(xepta("Használd az NP-Out! Naponta 9 ml 100 literre."), { ok: false, reason: "DOSE_NOT_IN_CATALOGUE", rule: "not-in-catalogue", sentence: "Naponta 9 ml 100 literre" });
      assert.deepEqual(xepta("A Xepta NP-Out! adagja naponta 9 ml 100 literre."), { ok: false, reason: "DOSE_NOT_IN_CATALOGUE", rule: "not-in-catalogue", sentence: "A Xepta NP-Out! adagja naponta 9 ml 100 literre" });
      const bassleer = await outOf("Dr. Bassleer Biofish Tonic 60ml", "Mennyibe kerül a Dr. Bassleer Biofish Tonic 60ml?");
      assert.equal((bassleer("A Dr. Bassleer Tonic adagja naponta 9 ml 100 literre.") as { sentence: string }).sentence, "A Dr. Bassleer Tonic adagja naponta 9 ml 100 literre");
    });
    it("counts the packs of one product as one, and a pack without facts takes nothing away", async () => {
      const line = "Milyen kiszerelésben van a Fauna Marin AMIN?";
      const packs = found([amin, FIXED], ["Fauna Marin AMIN 250ml - aminosav, koralltáp", FIXED], ["Fauna Marin AMIN 500ml - aminosav, koralltáp"]);
      assert.equal((await ask(ASKS, packs, [line], { [line]: packs })).out, true);
    });
    const line = "Mennyibe kerül a Fauna Marin AMIN?";
    for (const [name, answer, question, earlier] of [
      ["two products fit", found([amin, FIXED], ["Fauna Marin AMIN Plus 1000ml", FIXED]), ASKS, undefined],
      ["two packs with two doses", found([amin, FIXED], ["Fauna Marin AMIN 250ml - aminosav, koralltáp", [fact("dosingMode", "FIXED"), fact("dosing", "1 ml/100 L/day")]]), ASKS, [line]],
      ["not FIXED", found([amin, [fact("dosingMode", "TEST_DEPENDENT"), FIXED[1]!]]), ASKS, undefined],
      ["a supplier's dose with no mode", found([amin, [fact("dosing", "0.5 ml/100 L/day", "SUPPLIER_PAGE")]]), ASKS, undefined],
      ["another pack with another dose and no mode", found([amin, [FIXED[1]!]], ["Fauna Marin AMIN 250ml - aminosav, koralltáp", [fact("dosing", "1 ml/100 L/day")]]), ASKS, [line]],
      ["another pack that depends on a test, and no mode", found([amin, [FIXED[1]!]], ["Fauna Marin AMIN 250ml - aminosav, koralltáp", [fact("dosingMode", "TEST_DEPENDENT")]]), ASKS, [line]],
      ["an empty dose", found([amin, [fact("dosing", "")]]), ASKS, undefined],
      ["a supplier's dose", found([amin, [FIXED[0]!, fact("dosing", "0.5 ml/100 L/day", "SUPPLIER_PAGE")]]), ASKS, undefined],
      ["a supplier's mode", found([amin, [fact("dosingMode", "FIXED", "SUPPLIER_PAGE"), FIXED[1]!]]), ASKS, undefined],
      ["the question is about the price", found([amin, FIXED]), "És mennyi az ára?", undefined],
      ["the question is about the stock", found([amin, FIXED]), "És van raktáron?", undefined],
      ["another product was asked about since", found([amin, FIXED], ["Red Sea Foo", FIXED]), ASKS, ["És a Red Sea Foo?", AMIN]]
    ] as const)
      it(`may not: ${name}`, async () => {
        const { turn, out } = await ask(question, answer, earlier ? [...earlier] : undefined, { [line]: answer });
        assert.deepEqual([turn.dose, out], [undefined, false]);
      });
    it("a follow-up's own hits lend their dose only when they hold every word of the question", async () => {
      const food = "És SPS táphoz mennyi kell?", named = "És a Vitalis SPS Coral food adagolása?";
      const vitalis = found(["Vitalis SPS Coral food 50g", FIXED]);
      for (const [question, dose] of [[food, false], [named, true]] as const) {
        const { turn, out } = await ask(question, found([amin, FIXED]), [AMIN], { [question]: vitalis });
        assert.deepEqual([turn.outcome, turn.fromEarlierQuestion, "withoutDoses" in turn, out], [vitalis, false, !dose, false], question);
        assert.equal(guardAnswerDoses("A Vitalis SPS Coral food adagja naponta 0,5 ml 100 literre.", outcomeForDoseGuard(turn)).ok, dose, question);
      }
      const first = (await ask(food, found(), [], { [food]: vitalis })).turn;
      assert.deepEqual([first.outcome, first.asked, "withoutDoses" in first], [vitalis, undefined, false], "a first question gets its own hits, and names no product");
      const corals = "SPS korallokhoz mennyi kell?";
      assert.deepEqual((await ask(corals, found(), [], { [corals]: vitalis })).turn.outcome, vitalis, "and so is one for corals");
    });
    /*
      FOR WHOM IT IS ASKED (acrobot 80610: three of three answers had no dose). RED IF "SPS korallokhoz" is taken for another product where the question asks how much, or a question for a
      product ("mit adjak SPS korallokhoz?") gets the earlier one.
    */
    it("may be said when it is asked for corals, and a product for corals is another question", async () => {
      const vitalis = found(["Vitalis SPS Coral food 50g", FIXED]);
      for (const question of ["És SPS korallokhoz mennyi kell?", "És az LPS korallokhoz mennyit adjak?", "És SPS és LPS korallokhoz milyen gyakran adjam?", "Lágy korallokhoz hány ml kell?", "És a korallokhoz mennyi kell?"]) {
        const { turn, out } = await ask(question, found([amin, FIXED]), [AMIN], { [question]: vitalis });
        assert.deepEqual([turn.dose?.names, turn.fromEarlierQuestion, out], [[amin], true, true], question);
      }
      for (const question of ["És SPS korallokhoz mit adjak?", "És SPS korallokhoz mit adjak, és mennyit?", "És SPS korallokhoz van?", "És SPS korallokhoz mennyibe kerül?", "És a kalkwasser SPS korallokhoz mennyi kell?", "És mennyi SPS korall kell?", "És SPS korallokhoz melyik kell, és mennyi?",
        // about the corals themselves, not about an amount (barracuda on #175)
        "És az SPS koralloknak mennyi az ára?", "A korallnak mennyi az ára?", "És az LPS koralloknak mennyi a bruttó ára?", "És a korallokra mennyi a kedvezmény?", "És a korallokra mennyi a garancia?", "És a korallokra mennyi a szállítás?",
        "És a koralloknak milyen gyakran érkezik?", "És a koralloknak mennyi a készlete?", "És SPS korallokhoz kell?"])
      {
        const { turn, out } = await ask(question, found([amin, FIXED]), [AMIN]);
        assert.deepEqual([out, turn.fromEarlierQuestion], [false, false], question);
      }
    });
    /*
      THE SIZE IN THE QUESTION HIDES THE OTHER PACKS (measured 2026-12-24 on 57bbc0cc, nine of nine: "AMIN 1000ml" finds the 1000 ml one only, and the maker's source stands on the
      other two). RED IF the packs are not searched for by the name, or one with another dose is not seen, or the dose goes out though that search did not run.
    */
    it("after a price of corals the next question is not about the earlier product either", async () => {
      const corals = "És az SPS koralloknak mennyi az ára?", sps = found(["SPS korall válogatás"]);
      assert.deepEqual((await ask("És van raktáron?", found([amin, FIXED]), [corals, AMIN], { [corals]: sps })).turn.outcome, sps);
    });
    it("looks for the other packs by the name without the size", async () => {
      const said = (value: string, source: string) => [fact("dosingMode", "FIXED"), fact("dosing", value, source)];
      const pack = (size: string, value: string, source: string) => ({ name: `Fauna Marin AMIN ${size} - aminosav, koralltáp`, brand: "Fauna Marin", knowledge: said(value, source) });
      const [big, D] = [pack("1000ml", "0.5 ml/100 L/day", "SUPPLIER_PAGE"), "0.5 ml/100 L/day"];
      const of = (...hits: object[]): ProductSearchOutcome => ({ ok: true, result: { hits, totalMatched: hits.length } });
      const byLine = async (first: object, line: ProductSearchOutcome) => (await ask(ASKS, of(first), [AMIN], { "Fauna Marin AMIN aminosav, koralltáp": line })).turn.dose;
      assert.deepEqual(await byLine(big, of(big, pack("250ml", D, "MANUFACTURER_PAGE"))), { value: D, names: [amin] });
      assert.equal(await byLine(big, of(big)), undefined);
      const own = pack("1000ml", D, "MANUFACTURER_PAGE");
      assert.deepEqual(await byLine(own, of(own)), { value: D, names: [amin] });
      assert.equal(await byLine(own, of(own, pack("250ml", "1 ml/100 L/day", "SUPPLIER_PAGE"))), undefined, "another pack says another dose");
      assert.equal(await byLine(own, outage), undefined, "the others could not be seen");
      // a list that is cut, empty, without the asked pack or not a list at all does not show them either (barracuda on #175)
      for (const [why, result] of [
        ["ten of fourteen", { hits: [own], totalMatched: 14 }],
        ["no count", { hits: [own] }],
        ["the count is no number", { hits: [own], totalMatched: "1" }],
        ["an empty list", { hits: [], totalMatched: 0 }],
        ["the asked pack is not on it", { hits: [pack("250ml", D, "MANUFACTURER_PAGE")], totalMatched: 1 }],
        ["no list", { totalMatched: 1 }],
        ["the list is no list", { hits: "x", totalMatched: 1 }],
        ["nothing", null]
      ] as const)
        assert.equal(await byLine(own, { ok: true, result }), undefined, why);
    });
  });

  it("the dose guard gets the earlier product's name, not its dose", async () => {
    const amin = { productId: "a", name: "Fauna Marin AMIN 250ml", knowledge: [{ field: "dosing", value: "0.5 ml/100 L/day" }] };
    const outcome: ProductSearchOutcome = { ok: true, result: { hits: [amin] } };
    assert.deepEqual(outcomeForDoseGuard({ outcome, fromEarlierQuestion: true }), { ok: true, result: { hits: [{ name: amin.name }] } });
    assert.equal(outcomeForDoseGuard({ outcome, fromEarlierQuestion: false }), outcome);
    assert.equal(outcomeForDoseGuard({ outcome: outage, fromEarlierQuestion: false }), outage);
  });
});

describe("what a question names", () => {
  for (const [names, questions] of [
    ["nothing", ["És mennyi az ára?", "És hogyan adagoljam?", "Van raktáron?", "Jó egy 200 literes akváriumhoz?", "10 darab 5000 Ft alatt van?",
      "És 300 literre mennyi kell?", "Mennyi kell 200 literhez?", "És 200 literhez mennyit adagoljak?", "És 100 literenként mennyit?", "És 10 000 l-re?", "És egy 200 literesre mennyi kell?", "És a 200 literesembe mennyit tegyek?", "És mennyit adjak naponta?",
      "És mennyit tegyek bele?", "És milyen gyakran adagoljam?", "És mennyi a napi adag?", "És hány cseppet?", "És mire jó?", "És mire való?", "És hogyan működik?", "És meddig elég?",
      "200 literes akváriumom van, mennyi kell belőle?", "Az akváriumom kb. 200 literes, mennyit adjak?", "200 literes az akváriumom.", "Van egy 1 000 l-es medencénk. Mennyi kell?",
      "Van egy 120 literes rendszerünk, mennyi kell belőle?", "200 liter vizem van, mennyit adjak?", "Az akváriumom mérete 200 liter, mennyi kell?", "Az akváriumomban 200 liter víz van, mennyi kell?", "Kétszáz literes akváriumom van, mennyi kell?", "Az akváriumom 1 250 literes, mennyi kell?"]],
    ["pack", ["És az 1 literes mennyibe kerül?", "Van fél literes?", "És a 250 ml-es?", "És egy 10 kg-os?", "És a nagyobb kiszerelés?", "Milyen kiszerelésben kapható?", "És az 1 literesből van?", "És az 1 literest?", "És a 25 kg-osat?", "És a 25 kg-os?", "És az 1 litereset?", "Az 500 ml-esből mennyi kell 200 literre?"]],
    ["product", [TUNZE, "És a 6105?", "és a hydra?", "Van nagyobb?", "És az Energy 1 literes?", "Hogyan csökkentsem a nitrátot?", "Mennyi a szállítási idő?", "És 300 literre való szűrő?", "Kell egy 200 literes akvárium", "Az akváriumom üvege koszos", "20 liter víz", "Literes flakon"]]
  ] as const)
    for (const question of questions) it(`${names}: ${question}`, () => assert.equal(whatItNames(question), names));
});

describe("can the question only be about the found product", () => {
  const tunze = ["Tunze Turbelle Nanostream 6045 Áramoltató"];
  const energy = ["Aquaforest Energy 50ml"];
  const salt = ["Aquaforest Reef Salt – Tengeri só 22 kg (vödör)"];
  const amin = ["Fauna Marin AMIN 250ml"];
  const aqua = ["Aqua Medic Reef Life System Coral A 250 ml"];
  for (const [question, names] of [
    [PRICE, tunze],
    ["Van raktáron?", tunze],
    ["Köszi! És hány van belőle készleten?", tunze],
    ["És a 6045-ös mennyi?", tunze],
    ["Rendelhető most a boltban?", tunze],
    ["10 darab mennyibe kerül? 5000 Ft alatt van?", tunze],
    ["Az 50 ml-es ára?", energy],
    ["És az Energyből hány darab van?", energy],
    ["És a Reef Salt készlete?", salt],
    ["A 22 kg-os mennyi?", salt],
    ["Jó egy 200 literes akváriumhoz?", salt],
    ["És hogyan adagoljam 300 l vízhez?", amin],
    ["Mennyit adagoljak 300 literes akváriumba?", amin],
    ["És mennyit használjak?", amin],
    ["Mennyit adagoljak a Fauna Marin AMIN 250 ml-esből 200 literre?", amin],
    ["200 literes akváriumom van, mennyi Fauna Marin AMIN-t adjak naponta?", amin],
    ["Az akváriumom 200 literes, mennyi AMIN kell?", amin],
    ["Jó az 500 literes tengeri medencénkhez?", salt],
    ["Jó az akváriumomba?", salt],
    ["5 000 Ft alatt van? És 5.000 Ft alatt?", tunze],
    ["És a Reeffel mennyi?", salt],
    ["Köszönöm, és mennyiért adjátok?", tunze]
  ] as const)
    it(`yes: ${question}`, () => assert.equal(asksOnlyAbout(question, names), true));
  for (const [question, names] of [
    // a name with a mark, one written small, and one that opens the sentence
    ["És az Ecotech Vectra M2?", tunze],
    ["És a Tunze 6105?", tunze],
    ["és a hydra?", tunze],
    ["a red sea só mennyibe kerül?", salt],
    ["Vectra ára?", tunze],
    ["Nyos mennyibe kerül?", tunze],
    // a word that only begins like the product's own, or is only a piece of it
    ["És a reefer?", salt],
    ["És az Amino?", amin],
    ["És a Nano mennyi?", tunze],
    // another pack
    ["És az 1 literes?", energy],
    ["És az 5 literes kiszerelés mennyi?", energy],
    ["És az 1 l-es mennyibe kerül?", energy],
    ["És a 250 ml-es?", energy],
    ["És a 10 kg-os?", salt],
    ["És a nagyobb kiszerelés?", energy],
    // a model or a pack beside a count or a price is not part of that number
    ["És a Tunze 6105 2 db mennyi?", tunze],
    ["És a 6105 db ára?", tunze],
    ["És a 6105 5000 Ft alatt van?", tunze],
    ["És a 6105 200 Ft?", tunze],
    ["És a 250 500 Ft?", energy],
    ["És a 250 10 000 Ft alatt van?", energy],
    // the word between the litres and the tank is a product
    ["És az 1 literes balling rendszerhez mennyi?", energy],
    ["És az 1 literes kalkwasser akváriumhoz mennyi?", energy],
    // a thing whose name begins with the water or the tank
    ["És a vízteszthez mennyi?", energy],
    ["És a medencefűtőhöz?", energy],
    ["És az akváriumfűtőhöz van?", tunze],
    ["És a 100 literes akváriumfűtőhöz?", tunze],
    // another brand that begins like this one
    ["És az Aquael mennyi?", aqua],
    ["És az AquaEl raktáron van?", aqua],
    // three letters with an ending are too often another word
    ["És a próba?", ["Hydros Control Pro"]],
    // the tank as a thing to buy
    ["És a 200 literes akvárium mennyibe kerül?", salt],
    ["és egy akvárium?", salt],
    // something else, or no product at all
    ["Van olcsóbb?", tunze],
    ["és egy fehérjelehabzó mennyi?", tunze],
    ["És hogyan adagoljam a kalkwassert?", amin],
    ["Hogyan csökkentsem a nitrátot?", tunze],
    // the words of two hits make no third product
    ["És az Energy 250 ml?", [...energy, ...amin]]
  ] as const)
    it(`no: ${question}`, () => assert.equal(asksOnlyAbout(question, names), false));
});

describe("what the model is handed for a follow-up question", () => {
  const saved = { ...process.env };
  const realFetch = globalThis.fetch;
  before(() => {
    process.env.NODE_ENV = "test";
    process.env.API_ACCESS_TOKEN = "kovetokerdes-teszt-kulcs";
    process.env.OPENAI_API_KEY = "test-openai-key";
    process.env.ACROPORA_OS_BASE_URL = "http://os.test";
    process.env.ACROPORA_OS_PRODUCT_SEARCH_TOKEN = "kereso-teszt-kulcs";
  });
  after(() => {
    process.env = saved;
    globalThis.fetch = realFetch;
  });

  // a pump has no dose; it stands here so that the way of a dose fact can be seen
  const tunzeWithDose: ProductSearchOutcome = {
    ok: true,
    result: {
      hits: [
        {
          productId: "t",
          name: "Tunze Turbelle Nanostream 6045 Áramoltató",
          price: { gross: "34900.0000", currency: "HUF" },
          knowledge: [{ field: "dosing", value: "0.5 ml/100 L/day" }]
        }
      ]
    }
  };
  const ask = async (question: string, { between = [], output = "Rendben.", product = tunzeWithDose, others = {}, clientKey = "os-user:42", first = false }: { first?: boolean; clientKey?: string; between?: string[]; output?: string; product?: ProductSearchOutcome; others?: Record<string, ProductSearchOutcome> } = {}) => {
    globalThis.fetch = (async (url: string | URL) => {
      const q = new URL(String(url)).searchParams.get("q");
      const found = q === TUNZE ? product : (others[q ?? ""] ?? byName(product)[q ?? ""] ?? empty);
      return new Response(JSON.stringify(found.ok ? found.result : null), { status: 200 });
    }) as typeof fetch;
    let instructions = "";
    const logged: string[] = [];
    const write = (...entry: unknown[]) => void logged.push(JSON.stringify(entry));
    const logger: AppLogger = { level: "info", fatal: write, error: write, warn: write, info: write, debug: write, trace: write, silent: write, child: () => logger };
    const app = buildApp({
      logger,
      conversations: {
        createConversation: async () => "6f1d0a2c-1b7e-4a3f-9c2d-8b5e4f7a1c30",
        conversationBelongsToClient: async () => true,
        saveMessage: async () => "b2c4d6e8-0a1b-4c3d-8e5f-9a7b6c5d4e3f",
        setMessageOutcome: async () => {},
        getConversationMessages: async () => [
          ...(first
            ? []
            : [
                { role: "user", content: TUNZE },
                { role: "assistant", content: "A Tunze 6045 bruttó ára 34 900 Ft." }
              ]),
          ...between.flatMap((content) => [
            { role: "user", content },
            { role: "assistant", content: "Erre nem találtam terméket." }
          ]),
          { role: "user", content: question }
        ]
      } as unknown as ConversationStore,
      openai: {
        responses: {
          create: async (input: { instructions: string }) => {
            instructions = input.instructions;
            return { output_text: output };
          }
        }
      } as unknown as NonNullable<AppDependencies["openai"]>
    });
    await app.ready();
    try {
      const response = await app.inject({
        method: "POST",
        url: "/v1/chat",
        headers: { authorization: "Bearer kovetokerdes-teszt-kulcs", "x-client-key": clientKey },
        payload: { message: question }
      });
      assert.equal(response.statusCode, 200, response.body);
      const body = response.json() as { answer: string; productContext: Record<string, unknown> };
      return { instructions, answer: body.answer, seen: body.productContext, body: body as Record<string, unknown>, logged: logged.filter((line) => line.includes("doseUnreviewed")) };
    } finally {
      await app.close();
    }
  };

  it("the earlier product's block, announced as the earlier question's before the data", async () => {
    const { instructions, seen } = await ask(PRICE);
    const announced = instructions.indexOf(EARLIER_QUESTION_RULES);
    assert.ok(announced >= 0 && announced < instructions.lastIndexOf(PRODUCT_CONTEXT_OPEN));
    assert.ok(instructions.includes("34900.0000"));
    assert.equal(instructions.includes("erre a kérdésre keresve"), false);
    assert.equal(instructions.includes(EMPTY_RESULT_INSTRUCTIONS), false);
    assert.equal(seen.state, "hits");
    assert.equal(seen.fromEarlierQuestion, true);
  });

  it("another product, not found: no price in front of the model, and it is told to ask for the name", async () => {
    const { instructions, seen } = await ask("És a Tunze 6105 mennyibe kerül?");
    assert.equal(instructions.includes("34900"), false);
    assert.ok(instructions.includes(EMPTY_RESULT_INSTRUCTIONS));
    assert.equal(seen.state, "empty");
  });

  it("the earlier product's confirmed dose: the model is told to say it, and it goes out; unconfirmed, neither", async () => {
    const fact = (field: string, value: string) => ({ field, value, source: "MANUFACTURER_PAGE" });
    const product: ProductSearchOutcome = { ok: true, result: { hits: [{ name: "Tunze Turbelle Nanostream 6045 Áramoltató", knowledge: [fact("dosingMode", "FIXED"), fact("dosing", "0.5 ml/100 L/day")] }] } };
    const output = "A Tunze Turbelle Nanostream 6045 Áramoltató adagja naponta 0,5 ml 100 literre.";
    const confirmed = await ask("És hogyan adagoljam?", { product, output });
    assert.deepEqual([confirmed.instructions.includes(EARLIER_DOSE_RULE), confirmed.answer], [true, output]);
    const unconfirmed = await ask("És hogyan adagoljam?", { output });
    assert.deepEqual([unconfirmed.instructions.includes(EARLIER_DOSE_RULE), unconfirmed.answer], [false, DOSE_GUARD_FALLBACK]);
  });

  /*
    A DOSE NO COLLEAGUE HAS SEEN (acrobot 80628): the customer reads the source and the label, and we still know. RED IF the log or the runner's answer does not say it, if a customer's
    answer does, or if it is said of a reviewed dose or of an answer without one.
  */
  it("an unreviewed dose is named in the log and to the question-set runner, never to the customer", async () => {
    const fact = (field: string, value: string, confirmed: boolean) => ({ field, value, source: "MANUFACTURER_PAGE", confirmed });
    const name = "Tunze Turbelle Nanostream 6045 Áramoltató";
    const dosed = (confirmed: boolean): ProductSearchOutcome => ({ ok: true, result: { hits: [{ name, knowledge: [fact("dosingMode", "FIXED", confirmed), fact("dosing", "0.5 ml/100 L/day", confirmed)] }] } });
    const output = "A Tunze Turbelle Nanostream 6045 Áramoltató adagja a gyártó oldala szerint naponta 0,5 ml 100 liter vízhez. A termék címkéje az irányadó.";
    const runner = { clientKey: "question-set-run", output };
    process.env.AI_DOSE_GUARD_DEBUG = "true";
    try {
      const told = await ask("És hogyan adagoljam?", { ...runner, product: dosed(false) });
      assert.deepEqual([told.answer, told.body.doseUnreviewed, told.logged.length], [output, [name], 1]);
      const customer = await ask("És hogyan adagoljam?", { output, product: dosed(false) });
      assert.deepEqual(["doseUnreviewed" in customer.body, customer.logged.length], [false, 1]);
      const reviewed = await ask("És hogyan adagoljam?", { ...runner, product: dosed(true) });
      assert.deepEqual([reviewed.answer, "doseUnreviewed" in reviewed.body, reviewed.logged.length], [output, false, 0]);
      const noDose = await ask("És hogyan adagoljam?", { ...runner, output: "Rendben.", product: dosed(false) });
      assert.deepEqual(["doseUnreviewed" in noDose.body, noDose.logged.length], [false, 0]);
    } finally {
      delete process.env.AI_DOSE_GUARD_DEBUG;
    }
  });

  it("a pack we did not find: the model is told that, not that the product is unknown", async () => {
    const { instructions, seen } = await ask("És az 1 literes mennyibe kerül?");
    assert.ok(instructions.includes(MISSING_PACK_INSTRUCTIONS));
    assert.equal(instructions.includes(EMPTY_RESULT_INSTRUCTIONS), false);
    assert.equal(instructions.includes("34900"), false);
    assert.equal(seen.state, "empty");
  });

  it("a pack that only one of two products has: the model is told to name it", async () => {
    const [black, white] = ["Tunze Turbelle Nanostream 6045 Fekete", "Tunze Turbelle Nanostream 6045 Fehér"];
    const product: ProductSearchOutcome = { ok: true, result: { hits: [{ name: black }, { name: white }] } };
    const { instructions, seen } = await ask("És az 1 literes mennyibe kerül?", { product, others: { [white]: hits(`${white} 1 l`, "5500.0000") } });
    assert.ok(instructions.includes(PACK_OF_ONE_RULES) && instructions.includes("5500.0000"));
    assert.equal(seen.state, "hits");
  });

  it("three steps: another product asked about in between, then the price: no price of the first in front of the model", async () => {
    const { instructions, seen } = await ask("És mennyi az ára?", { between: ["És az Ecotech Vectra M2?"] });
    assert.equal(instructions.includes("34900"), false);
    assert.equal(seen.state, "empty");
    assert.equal((await ask("És mennyi az ára?", { between: ["Van raktáron?"] })).seen.fromEarlierQuestion, true);
  });

  it("a dose leaves for the product asked about now, and never for an earlier one", async () => {
    const output = "Így adagold: 0,5 ml / 100 liter naponta.";
    assert.equal((await ask(TUNZE, { output })).answer, output);
    assert.equal((await ask("És hogyan adagoljam?", { output })).answer, DOSE_GUARD_FALLBACK);
  });

  const MAKERS_DOSE: ProductSearchOutcome = {
    ok: true,
    result: { hits: [{ name: "Tunze Turbelle Nanostream 6045 Áramoltató", knowledge: [["dosingMode", "FIXED"], ["dosing", "0.5 ml/100 L/day"]].map(([field, value]) => ({ field, value, source: "MANUFACTURER_PAGE" })) }] }
  };
  it("a dose question without a product: asked back which one, not sent to the label of \"this product\"", async () => {
    const question = "Mennyi aminosavat adjak naponta?";
    const { answer, body } = await ask(question, { first: true, output: "Naponta 0,5 ml 100 liter vízhez.", others: { [question]: tunzeWithDose } });
    assert.deepEqual([answer, body.doseGuardRule], [DOSE_WHICH_PRODUCT, "no-product-named"]);
    // named now, or in the question before: they are not asked again
    const nameless = "Adagolásra a legjobb a naponta 0,5 ml 100 liter vízhez.";
    assert.deepEqual([(await ask(TUNZE, { first: true, output: nameless })).answer, (await ask("És hogyan adagoljam?", { output: nameless, product: MAKERS_DOSE })).answer], [DOSE_GUARD_FALLBACK, DOSE_GUARD_FALLBACK]);
  });

  it("the product asked about now is not announced as an earlier one", async () => {
    const { instructions, seen } = await ask(TUNZE);
    assert.equal(instructions.includes(EARLIER_QUESTION_RULES), false);
    assert.equal("fromEarlierQuestion" in seen, false);
  });

  it("the announcement says it too, for the name the rule might miss", () => {
    assert.match(EARLIER_QUESTION_RULES, /a két kérdés között másik termékre tért át[\s\S]*nem használható/);
    // the rule for ANOTHER product, and the product's name beside every price
    assert.match(EARLIER_QUESTION_RULES, /MÁSIK terméket[\s\S]*nincs adatunk[\s\S]*árat, készletet és adagot ilyenkor ne mondd/);
    assert.match(EARLIER_QUESTION_RULES, /ugyanabban a mondatban nevezd meg\s+a terméket/);
  });
});
