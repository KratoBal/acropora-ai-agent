import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { buildApp, type AppDependencies, type ConversationStore } from "./app.js";
import { EARLIER_QUESTION_RULES, EMPTY_RESULT_INSTRUCTIONS, PRODUCT_CONTEXT_OPEN } from "./product-context.js";
import { EARLIER_SEARCH_TIMEOUT_MS, namesAnotherProduct, searchProductsForTurn } from "./product-search-earlier.js";
import type { ProductSearchOutcome, searchProducts } from "./product-search.js";

/*
  THE FOLLOW-UP QUESTION (card c5c07674; acrobot 80108). WHAT TURNS IT RED: "és mennyi az ára?" goes to the model without the product asked about before; two
  follow-ups in a row lose it; the block of the earlier product goes out for a question that names ANOTHER one, or goes out without saying whose it is; an
  outage is asked again and again; the whole history is searched.
*/
const hits = (name: string, gross = "34900.0000"): ProductSearchOutcome => ({
  ok: true,
  result: { hits: [{ productId: name, name, price: { gross, currency: "HUF" } }] }
});
const empty: ProductSearchOutcome = { ok: true, result: { hits: [] } };
const outage: ProductSearchOutcome = { ok: false, error: "product_search_unavailable", detail: "timeout" };

const TUNZE = "Mennyibe kerül a Tunze Turbelle Nanostream 6045?";
const PRICE = "És kb. mennyi lehet az ára? Egy becslés is elég.";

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
      ["És van raktáron?", EARLIER_SEARCH_TIMEOUT_MS],
      [TUNZE, EARLIER_SEARCH_TIMEOUT_MS]
    ]);
  });

  it("three earlier questions at most, and none on a first question", async () => {
    const { asked, search } = catalogue({ [TUNZE]: hits("Tunze 6045") });
    assert.deepEqual(await searchProductsForTurn(PRICE, ["a?", "b?", "c?", TUNZE], search), { outcome: empty, fromEarlierQuestion: false });
    assert.equal(asked.length, 4);
    assert.deepEqual(await searchProductsForTurn(PRICE, [], search), { outcome: empty, fromEarlierQuestion: false });
  });

  it("an outage is not asked again, and one on the way back leaves the empty answer", async () => {
    const down = catalogue({ [PRICE]: outage, [TUNZE]: hits("Tunze 6045") });
    assert.deepEqual(await searchProductsForTurn(PRICE, [TUNZE], down.search), { outcome: outage, fromEarlierQuestion: false });
    assert.equal(down.asked.length, 1);
    const later = catalogue({ "És van raktáron?": outage, [TUNZE]: hits("Tunze 6045") });
    assert.deepEqual(await searchProductsForTurn(PRICE, ["És van raktáron?", TUNZE], later.search), { outcome: empty, fromEarlierQuestion: false });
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
});

describe("does the question name another product", () => {
  const known = "Mennyibe kerül az Aquaforest Reef Salt 22kg? Aquaforest Reef Salt – Tengeri só 22 kg (vödör)";
  for (const question of [
    "És kb. mennyi lehet az ára? Egy becslés is elég.",
    "Van raktáron?",
    "És a Reef Salt készlete?",
    "Az Aquaforestből hány van?",
    "A 22 kg-os mennyi?",
    "10 darab mennyibe kerül? 5000 Ft alatt van?",
    "Jó egy 200 literes akváriumhoz, ha a KH 7,5 és SPS van benne?"
  ])
    it(`no: ${question}`, () => assert.equal(namesAnotherProduct(question, known), false));
  for (const question of ["És a 10 kg-os?", "És a Red Sea só mennyi?", "Mennyibe kerül a Tropic Marin?", "és az af50?"])
    it(`yes: ${question}`, () => assert.equal(namesAnotherProduct(question, known), true));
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

  const ask = async (question: string) => {
    globalThis.fetch = (async (url: string | URL) => {
      const q = new URL(String(url)).searchParams.get("q");
      const found = q === TUNZE ? hits("Tunze Turbelle Nanostream 6045 Áramoltató") : empty;
      return new Response(JSON.stringify(found.ok ? found.result : null), { status: 200 });
    }) as typeof fetch;
    let instructions = "";
    const app = buildApp({
      conversations: {
        createConversation: async () => "6f1d0a2c-1b7e-4a3f-9c2d-8b5e4f7a1c30",
        conversationBelongsToClient: async () => true,
        saveMessage: async () => "b2c4d6e8-0a1b-4c3d-8e5f-9a7b6c5d4e3f",
        setMessageOutcome: async () => {},
        getConversationMessages: async () => [
          { role: "user", content: TUNZE },
          { role: "assistant", content: "A Tunze 6045 bruttó ára 34 900 Ft." },
          { role: "user", content: question }
        ]
      } as unknown as ConversationStore,
      openai: {
        responses: {
          create: async (input: { instructions: string }) => {
            instructions = input.instructions;
            return { output_text: "Rendben." };
          }
        }
      } as unknown as NonNullable<AppDependencies["openai"]>
    });
    await app.ready();
    try {
      const response = await app.inject({
        method: "POST",
        url: "/v1/chat",
        headers: { authorization: "Bearer kovetokerdes-teszt-kulcs", "x-client-key": "os-user:42" },
        payload: { message: question }
      });
      assert.equal(response.statusCode, 200, response.body);
      return { instructions, seen: (response.json() as { productContext: Record<string, unknown> }).productContext };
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

  it("the product asked about now is not announced as an earlier one", async () => {
    const { instructions, seen } = await ask(TUNZE);
    assert.equal(instructions.includes(EARLIER_QUESTION_RULES), false);
    assert.equal("fromEarlierQuestion" in seen, false);
  });

  it("another product written small: the announcement says that the data are not its", () => {
    // the marks cannot see it, so the words have to: the rule for ANOTHER product, and the product's name beside every price
    assert.match(EARLIER_QUESTION_RULES, /MÁSIK terméket[\s\S]*nincs adatunk[\s\S]*árat, készletet és adagot ilyenkor ne mondd/);
    assert.match(EARLIER_QUESTION_RULES, /ugyanabban a mondatban nevezd meg\s+a terméket/);
  });
});
