import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, afterEach, before, describe, it } from "node:test";

import { pino } from "pino";

import { assertAccessTokenConfig, callerFor } from "./access-tokens.js";
import { DOSE_GUARD_FALLBACK, guardAnswerDoses, withoutDoseSentences } from "./answer-dose-guard.js";
import { buildApp, type AppDependencies, type AppLogger, type ConversationStore } from "./app.js";
import { searchProductsForTurn } from "./product-search-earlier.js";
import { redactSecrets } from "./redact.js";
import {
  assertShopConfig,
  forCustomers,
  parseShopRequest,
  productsOfAnswer,
  shopEarlierQuestions,
  shopInstructions,
  shopOfferSource,
  shopSearch,
  shopSearchConfig
} from "./shop-channel.js";
import { IN_SHOP } from "./shop-offers.js";

/*
  THE WEBSHOP'S CHAT, through the real route (Acropora OS card 99a83bee). WHAT TURNS IT RED: a word a customer wrote reaching the database, the log or an
  address; a history dropped on the way to the model; another caller getting the shop's mode or the shop getting another's catalogue; a fact that is not the
  customer's reaching the model.
*/
const SHOP = "shop-token-of-the-stage-shop-0123456789";
const OS = "os-token-of-the-stage-os-0123456789abcd";
const SEARCH = "search-token-of-the-stage-os-01234567";
const SECRET_WORD = "ametisztkek";

const saved = { ...process.env };
const savedFetch = globalThis.fetch;

type Row = { role: string; content: string };
let rows: Row[] = [];
let owners: string[] = [];
let asked: { instructions: string; input: Row[] }[] = [];
let calls: { url: string; init: RequestInit }[] = [];
let logged: string[] = [];
/** What the shop's backend says to the article numbers; `chat` sets the usual one back after each call. */
const THE_SHOP = (skus: string[]) => Response.json({ offers: skus.map((sku) => ({ sku, variant: "", priceHuf: 29990, availability: "in_stock" })) });
let offers: (skus: string[]) => Response | Promise<Response> = THE_SHOP;

const AMIN = {
  productId: "p1",
  sku: "AMIN1000",
  name: "Fauna Marin AMIN 1000ml - aminosav, koralltáp",
  brand: "Fauna Marin",
  categories: ["Koralltápok"],
  descriptionShort: "Aminosav.",
  descriptionLong: "Szállítási díja 3000 Ft.",
  descriptionSource: "acropora",
  parameters: [],
  variants: [{ sku: "AMIN1000", name: null, manufacturerPartNumber: "MPN-BELSO" }],
  price: { net: 23614.17, gross: 29990, currency: "HUF", source: "acropora", at: "2026-12-24T10:00:00Z" },
  stock: { quantity: 37, source: "acropora", at: "2026-12-24T10:00:00Z" },
  lastSyncedAt: "2026-12-01T00:00:00Z",
  mirrorState: "MISSING",
  missingSince: "2026-11-01T00:00:00Z",
  supplierNote: "BELSO MEGJEGYZES",
  knowledge: [
    { field: "dosingMode", value: "FIXED", unit: null, source: "MANUFACTURER_PAGE", confirmed: true },
    { field: "dosing", value: "0.5 ml/100 L/day", unit: null, source: "MANUFACTURER_PAGE", confirmed: true },
    { field: "manufacturerClaims", value: "BELSO ALLITAS", unit: null, source: "MANUFACTURER_PAGE", confirmed: true },
    { field: "waterParameterEffects", value: "BELSO HATAS", unit: null, source: "MANUFACTURER_PAGE", confirmed: true }
  ]
};

const conversations: ConversationStore = {
  createConversation: async (owner) => (owners.push(owner), "6f1d0a2c-1b7e-4a3f-9c2d-8b5e4f7a1c30"),
  conversationBelongsToClient: async () => true,
  saveMessage: async (input) => (rows.push({ role: input.role, content: input.content }), "b2c4d6e8-0a1b-4c3d-8e5f-9a7b6c5d4e3f"),
  setMessageOutcome: async () => {},
  maskUserMessage: async () => {},
  getConversationMessages: async () => rows.map((row) => ({ role: row.role as "user", content: row.content }))
};
// a real pino, and no serializer of ours: what is read back is what Fastify writes in production, its own request line included
const logger = pino({ level: "trace" }, { write: (text: string) => void logged.push(text) }) as unknown as AppLogger;

let app: ReturnType<typeof buildApp>;
let answer: () => Promise<unknown>;
/** What the answer will be; `chat` sets the usual one back after each call. */
let next: (() => Promise<unknown>) | undefined;

before(async () => {
  Object.assign(process.env, {
    NODE_ENV: "test",
    OPENAI_API_KEY: "test-openai-key",
    API_ACCESS_TOKENS: `os-stage=${OS}`,
    SHOP_ACCESS_TOKENS: `shop-stage=${SHOP}`,
    SHOP_PRODUCT_SEARCH_URLS: "shop-stage=https://os-of-the-shop.test/",
    SHOP_PRODUCT_SEARCH_TOKENS: `shop-stage=${SEARCH}`,
    SHOP_OFFER_URLS: "shop-stage=https://the-shop.test/",
    ACROPORA_OS_BASE_URL: "https://os-of-the-service.test",
    ACROPORA_OS_PRODUCT_SEARCH_TOKEN: "service-wide-search-token"
  });
  delete process.env.API_ACCESS_TOKEN;
  delete process.env.AI_CHAT_PREFILTER;
  app = buildApp({
    conversations,
    logger,
    openai: {
      responses: { create: async (body: { instructions: string; input: Row[] }) => (asked.push(body), await answer()) }
    } as unknown as NonNullable<AppDependencies["openai"]>
  });
  await app.ready();
});
after(async () => {
  await app.close();
  process.env = saved;
});
afterEach(() => {
  globalThis.fetch = savedFetch;
});

async function chat(payload: Record<string, unknown>, headers: Record<string, string> = {}, hits: unknown[] = [AMIN]) {
  [rows, owners, asked, calls, logged] = [[], [], [], [], []];
  answer = next ?? (async () => ({ output_text: "A Fauna Marin AMIN 1000 ml ára 29 990 Ft." }));
  next = undefined;
  const shop = offers;
  offers = THE_SHOP;
  globalThis.fetch = (async (url: string | URL, init: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url) === "https://the-shop.test/sutyerak/offers") return shop(JSON.parse(String(init.body)).skus);
    return new Response(JSON.stringify({ query: "", hits, totalMatched: hits.length, projectionVersion: 1 }), { status: 200 });
  }) as typeof fetch;
  return app.inject({
    method: "POST",
    url: "/v1/chat",
    headers: { authorization: `Bearer ${SHOP}`, "x-client-key": "visitor-1", "content-type": "application/json", ...headers },
    payload
  });
}

describe("the shop's own price and availability", () => {
  const OF_THE_OS = ["29990", '"stock"', "\"quantity\"", "23614"];
  const ask = (extra: object = {}, hits: unknown[] = [AMIN]) => chat({ message: "Mennyibe kerül a Fauna Marin AMIN 1000ml?", history: [], ...extra }, { "x-client-key": "prices" }, hits);

  it("the model gets what the shop says, and nothing of the OS's price and stock (acrobot 80899: 19 000 Ft and \"Rendelhető\" on the page, \"nem látom, nincs raktáron\" in the answer)", async () => {
    offers = (skus) => Response.json({ offers: skus.map((sku) => ({ sku, variant: "Default", priceHuf: 19000, availability: "orderable" })) });
    const response = await ask({}, [{ ...AMIN, price: null, stock: { quantity: 0, source: "acropora", at: null } }]);
    const { instructions } = asked[0]!;
    assert.match(instructions, /"gross": 19000/);
    assert.match(instructions, /"inShop": "rendelhető"/);
    for (const os of OF_THE_OS) assert.equal(instructions.includes(os), false, os);
    assert.deepEqual(response.json().products, [{ name: AMIN.name, skus: ["AMIN1000"] }]);
  });

  it("it is asked of the shop's own address, once, with the token the shop called with and the article numbers alone", async () => {
    await ask();
    const [{ init }, ...more] = calls.filter(({ url }) => url === "https://the-shop.test/sutyerak/offers") as [(typeof calls)[number]];
    assert.equal(more.length, 0);
    assert.equal((init.headers as Record<string, string>).authorization, `Bearer ${SHOP}`);
    assert.deepEqual([init.method, init.redirect, init.body], ["POST", "error", '{"skus":["AMIN1000"]}']);
  });

  it("a product the shop does not show is not offered", async () => {
    offers = (skus) => Response.json({ offers: [{ sku: skus[0], variant: "", priceHuf: 19000, availability: "orderable" }] });
    await ask({}, [AMIN, { ...AMIN, productId: "p2", name: "Fauna Marin AMIN 250ml", sku: "AMIN250", variants: [{ sku: "AMIN250", name: null }] }]);
    assert.match(asked[0]!.instructions, /"totalMatched": 1/);
    assert.equal(asked[0]!.instructions.includes("AMIN250"), false);
  });

  it("when the shop does not say it, neither the price nor the availability is known, and the OS's do not stand in", async () => {
    for (const broken of [
      () => Response.json({ offers: [{ sku: "AMIN1000", variant: "", priceHuf: 777, availability: "orderable" }] }, { status: 401 }),
      () => Promise.reject(new Error("no connection")),
      () => Response.json({ offers: [{ sku: "AMIN1000", variant: "", priceHuf: "19000", availability: "orderable" }] }),
      () => Response.json({ offers: [{ sku: "AMIN1000", variant: "", priceHuf: 19000, availability: "toString" }] }),
      () => new Response("<html>")
    ]) {
      offers = broken;
      assert.equal((await ask()).statusCode, 200);
      assert.match(asked[0]!.instructions, /"price": null/);
      assert.equal(asked[0]!.instructions.includes('"inShop":'), false);
      for (const os of OF_THE_OS) assert.equal(asked[0]!.instructions.includes(os), false, os);
    }
  });

  it("variants at different prices carry their own, and the product then has none to mislead with", async () => {
    offers = () =>
      Response.json({
        offers: [
          { sku: "A", variant: "250 ml", priceHuf: 9000, availability: "unavailable" },
          { sku: "B", variant: "1000 ml", priceHuf: 19000, availability: "orderable" }
        ]
      });
    const variants = ["A", "B", "C"].map((sku) => ({ sku, name: null }));
    await ask({}, [{ ...AMIN, sku: "A", variants }]);
    const { instructions } = asked[0]!;
    assert.match(instructions, /"name": "250 ml",\s+"price": \{\s+"gross": 9000,\s+"currency": "HUF"\s+\},\s+"inShop": "most nem rendelhető"/);
    assert.match(instructions, /"name": "1000 ml",\s+"price": \{\s+"gross": 19000/);
    assert.doesNotMatch(instructions, /"price": null|"sku": "C"/);
    assert.equal(instructions.split('"gross":').length - 1, 2);
  });

  describe("a dose for a follow-up, and a pack the shop does not show (barracuda on #186)", () => {
    const pack = (ml: number, value: string) => ({
      ...AMIN,
      name: `Fauna Marin AMIN ${ml}ml - aminosav, koralltáp`,
      sku: `AMIN${ml}`,
      variants: [{ sku: `AMIN${ml}`, name: null }],
      knowledge: [
        { field: "dosing", value, source: "MANUFACTURER_PAGE" },
        { field: "dosingMode", value: "FIXED", source: "MANUFACTURER_PAGE" }
      ]
    });
    const HISTORY = [{ role: "user", content: "Mennyi a Fauna Marin AMIN 250ml?" }, { role: "assistant", content: "16 300 Ft." }];
    const only250 = (skus: string[]) => Response.json({ offers: skus.filter((sku) => sku === "AMIN250").map((sku) => ({ sku, variant: "", priceHuf: 16300, availability: "orderable" })) });
    const followUp = async (other: string) => {
      const packs = [pack(250, "0.5 ml/100 L/day"), pack(1000, other)];
      const named = (query: string) => (/250/.test(query) ? packs.slice(0, 1) : /amin/i.test(query) ? packs : []);
      const search = (async ({ query }: { query: string }) => ({ ok: true, result: { hits: named(query), totalMatched: named(query).length } })) as unknown as Parameters<typeof shopSearch>[1];
      globalThis.fetch = (async (_: unknown, init: RequestInit) => only250(JSON.parse(String(init.body)).skus)) as typeof fetch;
      return searchProductsForTurn("És hogyan adagoljam?", [HISTORY[0]!.content], shopSearch("shop-stage", search, { baseUrl: "https://the-shop.test", token: SHOP }));
    };
    it("the hidden pack says another dose: there is none", async () => {
      const turn = await followUp("5 ml/100 L/day");
      assert.equal(turn.dose, undefined);
      assert.equal(JSON.stringify(turn.outcome).includes("AMIN1000"), false);
    });
    it("the hidden pack says the same: it goes out", async () => {
      const turn = await followUp("0.5 ml/100 L/day");
      assert.equal(turn.dose?.value, "0.5 ml/100 L/day");
      assert.equal(JSON.stringify(turn.outcome).includes("AMIN1000"), false);
    });
  });

  it("a shop that did not answer is not asked again for the same question, one that did is", async () => {
    const search = (async () => ({ ok: true, result: { hits: [AMIN], totalMatched: 1 } })) as unknown as Parameters<typeof shopSearch>[1];
    for (const [status, times] of [[500, 1], [200, 3]] as const) {
      let asked = 0;
      globalThis.fetch = (async () => (asked++, Response.json({ offers: [] }, { status }))) as unknown as typeof fetch;
      const ofOneQuestion = shopSearch("shop-stage", search, { baseUrl: "https://the-shop.test", token: SHOP });
      for (const query of ["a", "b", "c"]) await ofOneQuestion({ query });
      assert.equal(asked, times);
    }
  });

  it("a sale is told as the page writes it, and none where the page writes none (acrobot 80962)", async () => {
    const offer = { sku: "AMIN1000", variant: "", priceHuf: 11900, availability: "orderable" };
    const told = async (previousPriceHuf?: unknown) => {
      offers = () => Response.json({ offers: [{ ...offer, previousPriceHuf, discountPercent: 13 }] });
      const body = { message: "Mennyibe kerül a Fauna Marin AMIN 1000ml?", history: [], viewing: AMIN.name, viewingOffers: [{ ...offer, previousPriceHuf }] };
      assert.equal((await chat(body, { "x-client-key": "sale" })).statusCode, 200);
      return asked[0]!.instructions;
    };
    const sale = await told(13800);
    assert.match(sale, /"gross": 11900,\s+"currency": "HUF",\s+"previousLowest": 13800/);
    assert.match(sale, /A lapon most ez áll: 11 900 Ft \(korábbi legalacsonyabb ár: 13 800 Ft\), rendelhető\./);
    // none, not sent yet, no lower than the price now, or unreadable: the price stands alone
    for (const none of [null, undefined, 11900, 9000, "13800"]) {
      const instructions = await told(none);
      assert.match(instructions, /"gross": 11900,\s+"currency": "HUF"\s+\}/, String(none));
      assert.match(instructions, /A lapon most ez áll: 11 900 Ft, rendelhető\./, String(none));
    }
    const text = shopInstructions({ history: [] }).replace(/\s+/g, " ");
    assert.match(text, /Ha van ott ár, de nincs mellette ilyen: a termék lapja nem jelöl árcsökkentést/);
    // the shop did not answer in time: no price, and no word that there is no sale (barracuda on #189)
    assert.match(text, /Ha ár sincs ott, azt se tudod, akciós-e: mondd, hogy most nem látod, és hogy a termék lapján látszik/);
  });

  it("a recommendation is chosen from thirty hits: what can be ordered, one pack of each (Balázs, 2026-12-24)", async () => {
    const hit = (name: string, sku: string) => ({ ...AMIN, name, sku, brand: name.split(" ")[0]!, variants: [{ sku, name: null }], knowledge: [] });
    const all = [hit("Aquaforest AF Amino Mix 10ml", "A10"), hit("Aquaforest AF Amino Mix 50ml", "A50"), hit("Nincs Amino 100ml", "N"), hit("Korallen-zucht Amino Acid 100ml", "K")];
    const seen = async (message: string) => {
      offers = (skus) => Response.json({ offers: skus.map((sku) => ({ sku, variant: "", priceHuf: 5000, previousPriceHuf: null, availability: sku === "N" ? "unavailable" : "orderable" })) });
      assert.equal((await chat({ message, history: [] }, { "x-client-key": "variety" }, all)).statusCode, 200);
      const { limit } = JSON.parse(String(calls[0]!.init.body)) as { limit?: string };
      return [limit, all.filter(({ name }) => asked[0]!.instructions.includes(`"name": "${name}"`)).map(({ sku }) => sku).join(" ")];
    };
    assert.deepEqual(await seen("Ajánlj egy másik aminosav tápot korallokhoz."), ["30", "A10 K"]);
    // a question about the product itself sees every pack, as before
    assert.deepEqual(await seen("Mennyibe kerül az Aquaforest AF Amino Mix?"), [undefined, "A10 A50 N K"]);
  });

  it("one variant on sale: each has its own line, though the prices now are the same", async () => {
    offers = () => Response.json({ offers: [{ sku: "A", variant: "fehér", priceHuf: 9000, previousPriceHuf: 12000, availability: "orderable" }, { sku: "B", variant: "fekete", priceHuf: 9000, previousPriceHuf: null, availability: "orderable" }] });
    await chat({ message: "Mennyibe kerül a Fauna Marin AMIN 1000ml?", history: [] }, { "x-client-key": "sale" }, [{ ...AMIN, sku: "A", variants: ["A", "B"].map((sku) => ({ sku, name: null })) }]);
    assert.equal(asked[0]!.instructions.split('"previousLowest"').length - 1, 1);
    assert.equal(asked[0]!.instructions.split('"gross": 9000').length - 1, 2);
  });

  it("the open page's price and mark are told with its name", async () => {
    const viewingOffers = [{ sku: "AMIN1000", variant: "", priceHuf: 19000, availability: "orderable" }];
    await ask({ message: "Mennyibe kerül?", viewing: AMIN.name, viewingOffers });
    assert.match(asked[0]!.instructions, /A lapon most ez áll: 19 000 Ft, rendelhető\./);
    // its own page is open, so an answer without its name still gets its card
    next = async () => ({ output_text: "Az ára 19 000 Ft, és rendelhető." });
    assert.equal((await ask({ message: "Mennyibe kerül?", viewing: AMIN.name })).json().products.length, 1);
    next = async () => ({ output_text: "Az ára 19 000 Ft, és rendelhető." });
    assert.equal((await ask({ message: "Mennyibe kerül?", viewing: "Tunze Osmolator" })).json().products.length, 0);
    await ask({ message: "Mennyibe kerül?", viewing: AMIN.name, viewingOffers: [{ ...viewingOffers[0], variant: "1 l", priceHuf: null, availability: "unavailable" }, { ...viewingOffers[0], sku: "X" }] });
    assert.match(asked[0]!.instructions, /változatonként ez áll:\n  - "1 l": nincs ára, most nem rendelhető\n  - "X": 19 000 Ft, rendelhető/);
    for (const wrong of ["19000", [{ sku: "A" }], [{ ...viewingOffers[0], priceHuf: -1 }], Array(21).fill(viewingOffers[0]), [{ ...viewingOffers[0], variant: "a".repeat(301) }]])
      assert.equal((await ask({ viewing: AMIN.name, viewingOffers: wrong })).statusCode, 400);
  });

  it("the model is told to say what the page says: orderable is never \"nincs raktáron\"", () => {
    const text = shopInstructions({ history: [] });
    assert.match(text, /"rendelhető": mondd azt, hogy rendelhető\. NE mondd, hogy nincs raktáron/);
    assert.match(text, /"raktáron": mondd azt, hogy raktáron van\. Darabszámot ne mondj/);
    assert.match(text, /"most nem rendelhető": mondd azt, hogy jelenleg nem rendelhető\. Ha erről a termékről kérdez,\s+ezt akkor is mondd ki, ha csak azt kérdezi, milyen/);
    assert.match(text, /Mindegyiket azzal a névvel írd, ahogy az adatblokkban a neve áll/);
    assert.match(text, /mennyi idő a beszerzése, ne ígérd/);
    // the words are the ones the hits carry
    for (const word of Object.values(IN_SHOP)) assert.ok(text.includes(`- "${word}":`), word);
  });

  describe("a recommendation with a dose in it (murena's picture v-1440-1d, acrobot 80964)", () => {
    const MIX = { ...AMIN, name: "Aquaforest AF Amino Mix 10ml - aminosav", sku: "MIX10", variants: [{ sku: "MIX10", name: null }], knowledge: [] };
    let visitor = 0;
    const QUESTION = "Ajánlj egy másik aminosav tápot korallokhoz.";
    const GOOD = "Az **Aquaforest AF Amino Mix 10ml** aminosav-koncentrátum, **3 300 Ft**.";
    const tell = async (texts: string[], message = QUESTION, hits = [MIX]) => {
      let call = 0;
      next = async () => ({ output_text: texts[Math.min(call++, texts.length - 1)]! });
      const body = (await chat({ message, history: [] }, { "x-client-key": `dose-${visitor++}` }, hits)).json();
      return { answer: body.answer as string, calls: call, guard: body.doseGuard as string | null, products: body.products as unknown[] };
    };
    it("goes out without that sentence, with its card, and the model is not asked again", async () => {
      for (const [dose, end] of [
        [" Naponta 1 cseppet adj 100 literhez.", " Rendelhető."],
        ["\n\n**Adagolás:** naponta 1 csepp 100 literre.", "\n\nRendelhető."],
        ["\n\n**Adagolás:**\n- naponta 1 csepp 100 literre", "\n\nRendelhető."],
        [" Hetente 5 ml elég belőle 200 literre. Naponta 1 csepp 100 literre.", ""]
      ] as const) {
        const { answer, calls, guard, products } = await tell([GOOD + dose + end]);
        assert.deepEqual([answer.replace(/\s+/g, " "), calls, guard, products.length], [(GOOD + end).replace(/\s+/g, " "), 1, null, 1], dose);
      }
    });
    it("a sentence that names the product as well is written again first, and left out only when that is refused too", async () => {
      const both = "Az **AF Amino Mix**-ből naponta 1 cseppet adj 100 literhez.";
      assert.deepEqual(await tell([`${both} Más nincs.`, GOOD]).then(({ answer, calls }) => [answer, calls]), [GOOD, 2]);
      assert.deepEqual(await tell([`${both} Más nincs.`, `${GOOD} Naponta 1 csepp 100 literre.`]).then(({ answer, calls }) => [answer, calls]), [GOOD, 2]);
      // one of two products would be lost: written again, and when nothing can be left out of that one, the first goes without it
      const two = [MIX, { ...MIX, name: "Red Sea Reef Energy 500ml", sku: "RE", variants: [{ sku: "RE", name: null }] }];
      const energy = "A Red Sea Reef Energy-ből naponta 1 ml-t adj 100 literhez.";
      const again = "A Red Sea Reef Energy is jó.";
      assert.deepEqual(await tell([`${GOOD} ${energy}`, `${GOOD} ${again}`], QUESTION, two).then(({ answer, calls }) => [answer, calls]), [`${GOOD} ${again}`, 2]);
      assert.deepEqual(await tell([`${GOOD} ${energy}`, "Naponta legfeljebb 1 ml-t adj 100 literhez."], QUESTION, two).then(({ answer, calls }) => [answer, calls]), [GOOD, 2]);
    });
    it("nothing is left out of an answer about dosing, of one that warns, or of one that would lose its product", async () => {
      for (const [text, message] of [
        [`${GOOD} Naponta 1 cseppet adj 100 literhez.`, "Mennyi az AF Amino Mix adagja?"],
        [`${GOOD} Naponta legfeljebb 1 cseppet adj 100 literhez.`, QUESTION],
        ...["karanténakváriumban", "korallok nélküli akváriumban", "garnéláktól mentes vízben", "kivéve ha garnélád van", "a garnéláknál kerülendő", "a rákok belehalnak", "toxikus a csigákra", "különben pusztulást okoz", "a túl sok algásodást okoz"].map(
          (condition) => [`${GOOD} Naponta 1 csepp 100 literre, ${condition}.`, QUESTION] as const
        ),
        ...["Egy kupak is elég.", "Nálad ez kettő lenne.", "Három cseppnél már sok.", "Kezdd a felével.", "Két hét után duplázd meg.", "Este ugyanennyi.", "Egy ml is elég.", "Fél ml elég.", "Egy pumpálás bőven elég.", "Kettőnél több sok.", "Hármat is bír."].map((rest) => [`${GOOD} Naponta 1 csepp 100 literre. ${rest}`, QUESTION] as const),
        ...["AF Amino Mix dózis?", "Mennyi cseppet tegyek az AF Amino Mixből?", "Az AF Amino Mixből mennyit kell naponta?", "Hogyan használjam az AF Amino Mixet?", "Hogy kell használni az AF Amino Mixet?", "AF Amino Mix dosage?", "How much AF Amino Mix do I need?"].map((asks) => [`${GOOD} Naponta 1 cseppet adj 100 literhez.`, asks] as const),
        ["Az AF Amino Mix-ből naponta 1 cseppet adj 100 literhez. Szívesen segítek.", QUESTION]
      ] as const) {
        const { answer, guard } = await tell([text], message);
        assert.equal(answer, DOSE_GUARD_FALLBACK, text);
        assert.ok(guard);
      }
    });
    it("a confirmed dose does not stay when its neighbour was left out", async () => {
      // the second one has no word that points at a dose: only the guard's own count holds it back
      for (const [value, confirmed] of [
        ["1 drop/100 L/day", "Az AF Amino Mix adagja naponta 1 csepp 100 literre."],
        ["0.5 ml/100 L/day", "Az AF Amino Mix adagja 0,5 ml / 100 liter / nap."]
      ] as const) {
        const known = { ...MIX, knowledge: [{ field: "dosing", value }, { field: "dosingMode", value: "FIXED" }] };
        const outcome = { ok: true as const, result: { hits: [known], totalMatched: 1 } };
        assert.deepEqual(guardAnswerDoses(confirmed, outcome), { ok: true, doseStatements: 1 });
        const second = "Hetente 5 ml elég 200 literre.";
        assert.equal(withoutDoseSentences(`${confirmed} ${second}`, outcome, false), null, confirmed);
        // the same sentence is left out where no confirmed dose stands beside it
        assert.deepEqual(withoutDoseSentences(`${GOOD} ${second}`, outcome, false), { answer: GOOD, leftOut: 1 });
      }
    });
    it("another caller's answer goes as before", async () => {
      let call = 0;
      next = async () => (call++, { output_text: `${GOOD} Naponta 1 cseppet adj 100 literhez.` });
      const body = (await chat({ message: QUESTION, customer: { id: "c1" } }, { authorization: `Bearer ${OS}` }, [MIX])).json();
      assert.deepEqual([body.answer, call], [DOSE_GUARD_FALLBACK, 2]);
    });
  });

  it("another caller keeps the OS's own price and stock, and the shop is not asked", async () => {
    await chat({ message: "Mennyibe kerül a Fauna Marin AMIN 1000ml?", customer: { id: "c1" } }, { authorization: `Bearer ${OS}` });
    assert.equal(calls.some(({ url }) => url.includes("the-shop")), false);
  });
});

describe("a shop's customer asks", () => {
  it("not a word of it reaches the database, the log or an address, and the model still gets all of it", async () => {
    const response = await chat({
      message: `Mennyibe kerül a Fauna Marin AMIN 1000ml? ${SECRET_WORD}`,
      history: [
        { role: "user", content: `Szia, ${SECRET_WORD} vagyok` },
        { role: "assistant", content: `Szia ${SECRET_WORD}!` }
      ]
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(rows, [{ role: "user", content: "" }, { role: "assistant", content: "" }]);
    assert.deepEqual(owners, ["shop-stage/no-text"]);
    assert.match(logged.join("\n"), /"url":"\/v1\/chat"/);
    assert.equal(logged.join("\n").includes(SECRET_WORD), false);
    assert.equal(calls.some((call) => call.url.includes(SECRET_WORD)), false);
    assert.deepEqual(asked[0]!.input.map((row) => [row.role, row.content.includes(SECRET_WORD)]), [["user", true], ["assistant", true], ["user", true]]);
  });

  it("a provider that quotes the question in its error puts no word in the log either", async () => {
    next = async () => {
      throw Object.assign(new Error(`Invalid prompt: ${SECRET_WORD}`), { status: 400, code: "invalid_prompt" });
    };
    const response = await chat({ message: `Mennyibe kerül az AMIN? ${SECRET_WORD}`, history: [] });

    assert.ok(response.statusCode >= 500);
    assert.deepEqual(rows, [{ role: "user", content: "" }]);
    assert.equal(logged.join("\n").includes(SECRET_WORD), false);
    assert.match(logged.join("\n"), /"aiProviderError":\{"name":"Error","status":400,"code":"invalid_prompt"\}/);
  });

  it("the one rewrite of a stopped answer is stored and logged without its text too", async () => {
    let call = 0;
    next = async () => ({ output_text: ++call === 1 ? `Adagolj naponta 77 ml-t belőle, ${SECRET_WORD}!` : `Nézd meg a flakon címkéjét, ${SECRET_WORD}!` });
    const response = await chat({ message: `Mennyit adagoljak az AMIN-ból? ${SECRET_WORD}`, history: [] });

    assert.equal(asked.length, 2);
    assert.equal(response.json().doseRewrite.outcome, "rewritten");
    assert.match(response.json().answer, /Nézd meg a flakon címkéjét, ametisztkek!/);
    assert.deepEqual(rows, [{ role: "user", content: "" }, { role: "assistant", content: "" }]);
    assert.equal(logged.join("\n").includes(SECRET_WORD), false);
    assert.match(logged.join("\n"), /a stopped answer: one rewrite/);
  });

  it("a page the customer named and the model repeats is only counted in the log", async () => {
    process.env.AI_LINK_RULE = "enforce";
    try {
      next = async () => ({ output_text: `Láttad itt: https://${SECRET_WORD}.hu/akcio` });
      await chat({ message: `A ${SECRET_WORD}.hu oldalon láttam`, history: [] });
      assert.match(logged.join("\n"), /"linkGuard":\{"mode":"enforce","reason":"[^"]+","hosts":1\}/);
      assert.equal(logged.join("\n").includes(SECRET_WORD), false);
    } finally {
      delete process.env.AI_LINK_RULE;
    }
  });

  it("the catalogue is the shop's own OS, asked in the body, with the shop's own token", async () => {
    await chat({ message: "Mennyibe kerül a Fauna Marin AMIN 1000ml?", history: [] });

    assert.ok(calls.length > 0);
    for (const { url, init } of calls.filter((call) => call.url.includes("product-search"))) {
      assert.equal(url, "https://os-of-the-shop.test/integrations/ai-product-search");
      assert.equal(init.method, "POST");
      assert.equal((init.headers as Record<string, string>).authorization, `Bearer ${SEARCH}`);
    }
    assert.match(String(calls.find((call) => call.url.includes("product-search"))!.init.body), /"q":"Mennyibe kerül a Fauna Marin AMIN 1000ml\?"/);
  });

  it("the model sees what a customer may see of a product, and nothing of ours", async () => {
    await chat({ message: "Mennyibe kerül a Fauna Marin AMIN 1000ml?", history: [] });
    const { instructions } = asked[0]!;

    assert.match(instructions, /"gross": 29990/);
    assert.match(instructions, /0\.5 ml\/100 L\/day/);
    assert.match(instructions, /"inShop": "raktáron"/);
    for (const ours of ["BELSO", "23614", ": 37", "MISSING", "missingSince", "lastSyncedAt"]) assert.equal(instructions.includes(ours), false, ours);
  });

  it("the shop's facts reach the model, and the answer names the product for the card", async () => {
    const response = await chat({
      message: "Mennyibe kerül a Fauna Marin AMIN 1000ml?",
      history: [],
      shopFacts: { openingHours: ["Kedd-Péntek 10-18"], shipping: [{ name: "GLS", feeHuf: 3500, freeFromHuf: 50000 }] }
    });

    assert.match(asked[0]!.instructions, /<<<BOLTADAT>>>[\s\S]*Kedd-Péntek 10-18[\s\S]*3500[\s\S]*50000/);
    assert.deepEqual(response.json().products, [{ name: AMIN.name, skus: ["AMIN1000"] }]);
  });

  it("on a product page a question that names nothing is about that product, its dose included", async () => {
    await chat({ message: "Mennyit adagoljak belőle?", history: [], viewing: AMIN.name });

    assert.match(asked[0]!.instructions, /0\.5 ml\/100 L\/day/);
    assert.match(asked[0]!.instructions, /ennek a terméknek az oldalát nézi: "Fauna Marin AMIN 1000ml/);
  });

  it("the pre-filter does not ask back on a product page, and does elsewhere", async () => {
    process.env.AI_CHAT_PREFILTER = "true";
    try {
      await chat({ message: "Mire jó?", history: [], viewing: AMIN.name });
      const onThePage = asked.length;
      await chat({ message: "Mire jó?", history: [] });
      assert.deepEqual([onThePage, asked.length], [1, 0]);
      assert.deepEqual(rows.map((row) => row.content), ["", ""]);
    } finally {
      delete process.env.AI_CHAT_PREFILTER;
    }
  });
});

describe("what a shop's token opens", () => {
  it("the chat, and no other route of the service, this one or a later one", async () => {
    const source = readFileSync(new URL("../apps/api/src/app.ts", import.meta.url), "utf8");
    const routes = [...source.matchAll(/app\.(get|post|put|patch|delete)(?:<[^(]*>)?\(\s*"(\/v1\/[^"]+)"/g)].map(([, method, path]) => ({ method: method!.toUpperCase(), path: path! }));
    assert.ok(routes.length >= 10, `only ${routes.length} routes were found`);
    assert.ok(routes.some(({ method, path }) => method === "PUT" && path === "/v1/glossary"));
    for (const { method, path } of routes.filter((route) => route.path !== "/v1/chat")) {
      const url = path.replace(/:\w+/g, "6f1d0a2c-1b7e-4a3f-9c2d-8b5e4f7a1c30");
      const as = (token: string) =>
        app.inject({ method: method as "GET", url, headers: { authorization: `Bearer ${token}`, "x-client-key": "k", "content-type": "application/json" }, ...(method === "GET" ? {} : { payload: {} }) });
      assert.equal((await as(SHOP)).statusCode, 401, `${method} ${path}`);
      assert.notEqual((await as(OS)).statusCode, 401, `${method} ${path} as the OS`);
    }
  });
});

describe("who gets the shop's mode", () => {
  it("another caller is stored and answered as before, from the service-wide catalogue", async () => {
    const response = await chat({ message: "Mennyibe kerül a Fauna Marin AMIN 1000ml?" }, { authorization: `Bearer ${OS}` });

    assert.equal(response.statusCode, 200);
    assert.equal(rows[0]!.content, "Mennyibe kerül a Fauna Marin AMIN 1000ml?");
    assert.deepEqual(owners, ["os-stage/visitor-1"]);
    const search = calls.find((call) => call.url.includes("product-search"))!;
    assert.match(search.url, /^https:\/\/os-of-the-service\.test\/.*\?q=/);
    assert.match(asked[0]!.instructions, /"quantity": 37/);
    assert.equal("products" in response.json(), false);
  });

  it("another caller's history is refused, because it would be stored", async () => {
    const response = await chat({ message: "Szia", history: [] }, { authorization: `Bearer ${OS}` });
    assert.equal(response.statusCode, 400);
    assert.deepEqual(rows, []);
  });

  it("a shop that sends no history, a conversation id or a customer is refused, before anything is written", async () => {
    for (const [payload, headers] of [
      [{ message: "Szia" }, {}],
      [{ message: "Szia", history: [], conversationId: "6f1d0a2c-1b7e-4a3f-9c2d-8b5e4f7a1c30" }, {}],
      [{ message: "Szia", history: [] }, { "x-acropora-user-id": "cus_1" }]
    ] as const) {
      const response = await chat({ ...payload }, { ...headers });
      assert.equal(response.statusCode, 400, JSON.stringify(payload));
      assert.deepEqual([rows, owners], [[], []]);
    }
  });

  it("a shop's crowd does not use up the ceiling of the OS on the same host", async () => {
    for (let visitor = 0; visitor < 7; visitor++)
      for (let i = 0; i < 20; i++) await chat({ message: "" }, { "x-client-key": `crowd-${visitor}` });
    assert.equal((await chat({ message: "Szia" }, { "x-client-key": "crowd-new" })).statusCode, 429);
    assert.notEqual((await chat({ message: "Szia" }, { authorization: `Bearer ${OS}`, "x-client-key": "os-user:1" })).statusCode, 429);
  });
});

describe("a shop's settings", () => {
  const LONG = "titkos-kulcs-ami-eleg-hosszu-0123456789";
  const env = (tokens?: string, urls?: string, searchTokens?: string, offerUrls?: string): NodeJS.ProcessEnv => ({
    SHOP_ACCESS_TOKENS: tokens,
    SHOP_PRODUCT_SEARCH_URLS: urls,
    SHOP_PRODUCT_SEARCH_TOKENS: searchTokens,
    SHOP_OFFER_URLS: offerUrls
  });
  const good = env(`shop-a=${LONG}`, "shop-a=https://a.test", "shop-a=titkos-kulcs", "shop-a=https://bolt.test/");

  it("the search is one shop's only, and there is no other to fall back to", () => {
    const both = { ...good, ACROPORA_OS_BASE_URL: "https://x.test", ACROPORA_OS_PRODUCT_SEARCH_TOKEN: "xxxx" };
    assert.deepEqual(shopSearchConfig("shop-a", both), { baseUrl: "https://a.test", token: "titkos-kulcs" });
    assert.equal(shopSearchConfig("shop-b", both), null);
  });

  it("the shop's prices are asked of that shop's address, with the token it called with", () => {
    assert.deepEqual(shopOfferSource("shop-a", `Bearer ${LONG}`, good), { baseUrl: "https://bolt.test", token: LONG });
    for (const none of [shopOfferSource("shop-b", `Bearer ${LONG}`, good), shopOfferSource("shop-a", undefined, good), shopOfferSource("shop-a", LONG, good)]) assert.equal(none, null);
  });

  it("all four or none: anything else stops the start, and no token is in the message", () => {
    assert.deepEqual(assertShopConfig(env()), []);
    assert.deepEqual(assertShopConfig(good), ["shop-a"]);
    for (const [bad, says] of [
      [{ ...good, SHOP_ACCESS_TOKENS: "" }, /missing from SHOP_ACCESS_TOKENS/],
      [{ ...good, SHOP_PRODUCT_SEARCH_URLS: "" }, /missing from SHOP_PRODUCT_SEARCH_URLS/],
      [{ ...good, SHOP_PRODUCT_SEARCH_TOKENS: "" }, /missing from SHOP_PRODUCT_SEARCH_TOKENS/],
      [{ ...good, SHOP_PRODUCT_SEARCH_URLS: "shop-a=a.test" }, /no http address/],
      [{ ...good, SHOP_OFFER_URLS: "" }, /missing from SHOP_OFFER_URLS/],
      [{ ...good, SHOP_OFFER_URLS: "shop-a=bolt.test" }, /SHOP_OFFER_URLS: "shop-a" has no http address/],
      [{ ...good, SHOP_PRODUCT_SEARCH_TOKENS: "titkos-kulcs" }, /expected shop-name=value/],
      [{ ...good, SHOP_PRODUCT_SEARCH_TOKENS: "shop-a=titkos-kulcs,shop-a=titkos-kulcs" }, /listed twice/],
      [{ ...good, SHOP_ACCESS_TOKENS: "shop-a=titkos-kulcs" }, /shorter than/]
    ] as [NodeJS.ProcessEnv, RegExp][])
      assert.throws(() => assertShopConfig(bad), (error: Error) => says.test(error.message) && !error.message.includes("titkos"));
  });

  it("a shop's token stands in its own list, a shop's name is refused in the other, and an OS's name in this one", () => {
    assert.equal(callerFor(`Bearer ${LONG}`, good)?.name, "shop-a");
    for (const bad of [{ API_ACCESS_TOKENS: `shop-a=${LONG}` }, { SHOP_ACCESS_TOKENS: `os-live=${LONG}` }]) {
      assert.throws(() => assertAccessTokenConfig(bad), /belongs in SHOP_ACCESS_TOKENS/);
      assert.equal(callerFor(`Bearer ${LONG}`, bad), null);
    }
  });

  it("a shop cannot share the OS's token, nor take over its conversations", () => {
    assert.throws(() => assertAccessTokenConfig({ ...good, API_ACCESS_TOKENS: `os-live=${LONG}` }), /same token as "os-live"/);
    assert.throws(() => assertAccessTokenConfig({ ...good, API_ACCESS_TOKEN_NAMESPACE_OF: "shop-a:default" }), /not a caller of API_ACCESS_TOKENS/);
  });

  it("both of its tokens are taken out of a log line", () => {
    assert.equal(redactSecrets(`x titkos-kulcs-2 y ${LONG} z`, env(`shop-b=${"b".repeat(32)},shop-a=${LONG}`, "", "shop-a=titkos-kulcs-1,shop-b=titkos-kulcs-2")), "x [redacted] y [redacted] z");
  });
});

describe("what a customer may see of a product", () => {
  it("an outage stays an outage", () => {
    const outage = { ok: false as const, error: "product_search_unavailable" as const, detail: "timeout" };
    assert.equal(forCustomers(outage), outage);
  });
});

describe("the earlier questions of a shop's customer", () => {
  const user = (content: string, viewing?: string) => ({ role: "user" as const, content, ...(viewing ? { viewing } : {}) });
  it("the page counts from when it was opened, and is not lost behind questions that name nothing", () => {
    assert.deepEqual(shopEarlierQuestions({ history: [], viewing: "Hydra 32" }, "Mire jó?"), ["Hydra 32"]);
    assert.deepEqual(shopEarlierQuestions({ history: [user("Mennyi a Vectra ára?", "Hydra 32")], viewing: "Hydra 32" }, "Kapható most?"), ["Mennyi a Vectra ára?", "Hydra 32"]);
    assert.deepEqual(shopEarlierQuestions({ history: [user("Mennyi a Vectra ára?")], viewing: "Hydra 32" }, "Kapható most?"), ["Hydra 32", "Mennyi a Vectra ára?"]);
    const four = ["Mire jó?", "Mennyi az ára?", "Van raktáron?", "Köszi!"].map((q) => user(q, "Hydra 32"));
    assert.deepEqual(shopEarlierQuestions({ history: four, viewing: "Hydra 32" }, "Mennyit adagoljak belőle?"), ["Hydra 32"]);
  });
  it("a question that names something is searched as if no page were open", () => {
    assert.deepEqual(shopEarlierQuestions({ history: [], viewing: "Hydra 32" }, "Van fehérjelehabzó?"), []);
  });
});

describe("what a shop may send", () => {
  const ok = { history: [{ role: "user", content: "Szia" }], shopFacts: { shipping: [{ name: "GLS", feeHuf: 3500, freeFromHuf: null }] } };
  it("a good request is read, unknown fields of the facts are left out", () => {
    const read = parseShopRequest({ ...ok, shopFacts: { ...ok.shopFacts, internal: "BELSO" } });
    assert.ok(read.ok);
    assert.equal(shopInstructions(read.value).includes("BELSO"), false);
  });
  it("a bad field is refused by its name, without its content", () => {
    for (const [bad, field] of [
      [{ history: "titok" }, "history"],
      [{ history: [{ role: "system", content: "titok" }] }, "history[0].role"],
      [{ history: [{ role: "user", content: " " }] }, "history[0].content"],
      [{ history: Array.from({ length: 41 }, () => ({ role: "user", content: "titok" })) }, "history"],
      [{ history: [], viewing: "titok".repeat(100) }, "viewing"],
      [{ history: [], shopFacts: { shipping: [{ name: "GLS", feeHuf: "titok", freeFromHuf: null }] } }, "shopFacts.shipping[0].feeHuf"],
      [{ history: [], shopFacts: { shipping: [{ name: "GLS", feeHuf: 3500 }] } }, "shopFacts.shipping[0].freeFromHuf"]
    ] as const)
      assert.deepEqual(parseShopRequest(bad), { ok: false, error: `invalid ${field}` });
  });
  it("a recommendation names products, and one that depends on the size of the tank only by our data (acrobot 80962)", () => {
    const text = shopInstructions({ history: [] }).replace(/\s+/g, " ");
    assert.match(text, /nevezz meg az adatblokk kérésére illő találataiból HÁRMAT, három különböző márkától, ha van annyi illő; .* azt, amelyikről eddig szó volt, ne ajánld\. Csak utána kérdezz vissza/);
    assert.match(text, /csak olyat ajánlj, amelyiknek a leírása vagy adata az adatblokkban KIMONDJA, mekkora akváriumhoz való/);
    assert.match(text, /A termék nevében álló szám nem ilyen adat/);
    assert.match(text, /a termék lapján vagy a kollégáinknál lehet megnézni/);
  });
  it("without facts the model is not told of any", () => {
    assert.equal(shopInstructions({ history: [] }).includes("BOLTADAT"), false);
    assert.equal(shopInstructions({ history: [] }).includes("boltadat"), false);
  });
});

describe("the products an answer is about", () => {
  const hit = (name: string) => ({ name, sku: name.slice(-4), variants: [] });
  const of = (names: string[], answer: string, asked?: string[]) =>
    productsOfAnswer({ outcome: { ok: true, result: { hits: names.map(hit) } }, ...(asked ? { asked } : {}) }, answer).map((product) => product.name);
  it("a product told by another name has its card when the name fits one and the price is that one's (acrobot 81076)", () => {
    const price: Record<string, number> = {
      "Ultra Reef Skimmer 140 lehabzó (100-400l)": 233990,
      "Ultra Reef Skimmer 160 lehabzó (200-600liter)": 299990,
      "Ultra Reef Akula Skimmer UKS-160 DC lehabzó (200-500l)": 274900,
      "Maxspect Jump Skimmer SK 200 lehabzó": 122000,
      "Maxspect Jump Skimmer SK 400 lehabzó": 122000,
      "Aquaforest Sea Salt - Tengeri só 22kg (vödör)": 32500,
      "Aquaforest Sea Salt - Tengeri só 10kg (doboz)": 17000,
      "Fauna Marin AMIN 250ml - aminosav, koralltáp": 16300,
      "Fauna Marin AMIN 500ml - aminosav, koralltáp": 21000,
      "Nyos Coral Nectar - koralltáp 50ml": 8000
    };
    const [u140, u160, akula160, sk200, , sea22] = Object.keys(price);
    const cards = (answer: string) =>
      productsOfAnswer({ outcome: { ok: true, result: { hits: Object.entries(price).map(([name, gross]) => ({ ...hit(name), price: { gross } })) } } }, answer).map(({ name }) => name);
    // the three answers of the test shop
    for (const [one, two, three] of [
      ["Ultra Reef Akula UKS-140 lehabzó —", "Maxspect Jump SK 200 lehabzó —", "Ultra Reef Akula UKS-160 lehabzó —"],
      ["Ultra Reef Akula 140 (UKS-140DC)** — **", "Maxspect Jump SK 200 (MJ-SK200)** — **", "Ultra Reef Akula 160 (UKS-160DC)** — **"],
      ["Ultra Reef Akula UKS-140 DC** — **", "Maxspect Jump SK 200 (MJ-SK200)** — **", "Ultra Reef Akula UKS-160 DC** — **"]
    ])
      assert.deepEqual(
        cards(`- **${one} 233 990 Ft.** Megadott tartomány: 100–400 liter.\n- **${two} 122 000 Ft**, rendelhető.\n- **${three} 274 900 Ft.** Tartomány: 200–500 liter.`),
        [u140, sk200, akula160],
        one
      );
    assert.deepEqual(cards("Az Ultra Reef 160 ára 299 990 Ft."), [], "two skimmers of 160");
    assert.deepEqual(cards("Az Ultra Reef Akula 160 ára 299 990 Ft."), [], "the name is one's, the price another's");
    assert.deepEqual(cards("Az Ultra Reef 140 ára 274 900 Ft."), []);
    assert.deepEqual(cards("Az Ultra Reef 190 ára 233 990 Ft."), [], "a model that was not found");
    assert.deepEqual(cards("A Tunze 140 ára 233 990 Ft."), [], "another maker");
    const foods = [["AquaForest AF LPS Food 30g", 5100], ["Aquaforest Pure Food 30g -koralltáp", 4200], ["AquaForest Zoa Food 30g", 5990]] as const;
    const ofFoods = (answer: string) => productsOfAnswer({ outcome: { ok: true, result: { hits: foods.map(([name, gross]) => ({ ...hit(name), price: { gross } })) } } }, answer).map(({ name }) => name);
    assert.deepEqual(ofFoods("Az Aquaforest LPS Food 30 g szemcsés koralltáp bruttó ára **5 100 Ft**, és rendelhető a webshopunkban."), [foods[0][0]]);
    // packs: the size and the price have to be of one
    assert.deepEqual(cards("Az Aquaforest tengeri sója, 22 kg: 32 500 Ft."), [sea22]);
    assert.deepEqual(cards("Az Aquaforest tengeri sója, 10 kg: 32 500 Ft."), []);
    assert.deepEqual(cards("Az Aquaforest tengeri sója 32 500 Ft."), []);
    assert.deepEqual(cards("A Fauna aminosavas szere, az Amin 16 300 Ft."), [], "the name fits two packs");
    assert.deepEqual(cards("Az Ultra Reef 140 jó választás."), [], "no price, no second sign");
    // what stands before one price is not said of the next
    assert.deepEqual(cards("Az Ultra Reef 140 ára 233 990 Ft, a másiké 274 900 Ft."), [u140]);
    assert.deepEqual(cards("Az Ultra Reef 140 ára 233 990 Ft, az Ultra Reef Akula 160 ára 274 900 Ft."), [u140, akula160]);
    assert.deepEqual(cards("Az Ultra Reef 160 (Akula) ára 274 900 Ft, a 200-600 literes 299 990 Ft."), [akula160], "a price without a maker of its own");
    assert.deepEqual(cards("Van egy Nyos szer is, 8 000 Ft."), [], "a maker and a price, no type");
    assert.ok(u160);
    // a short name that begins several found names tells none of them
    const flakes = ["Ocean Nutrition Spirulina Flakes - lemezes tengeri haleledel 34gr", "Ocean Nutrition Spirulina Flakes - lemezes tengeri haleledel 71gr"];
    assert.deepEqual(of(flakes, "- **Ocean Nutrition Spirulina Flakes — 2 800 Ft:** jó."), []);
    const trident = ["Neptune Systems Trident", "Neptune Systems Trident reagens szett (2 havi adag)"];
    assert.deepEqual(of(trident, "- **Neptune Systems Trident reagens — 32 500 Ft:** jó."), []);
    assert.deepEqual(of(trident, "A Neptune Systems Trident ára 335 000 Ft."), [trident[0]]);
    assert.deepEqual(of(trident, "A Neptune Systems Trident reagens szett (2 havi adag) a Neptune Systems Trident készülékhez való."), [trident[1], trident[0]]);
    const sea = ["Red Sea - NO3:PO4-X nitrát-foszfát kontroll 5000ml", "Red Sea Coral Pro Salt 20kg dobozos"];
    assert.deepEqual(of(sea, "- **Red Sea Coral Salt 20 kg — 38 000 Ft:** jó."), []);
  });
  it("the product the answer names, and not another one of the same maker (murena's picture 1440-21)", () => {
    const [amin, balls] = ["Fauna Marin AMIN 250ml - aminosav, koralltáp", "Fauna Marin - Bacto Reef Balls - baktériumkultúra 250ml"];
    const answer = "A **Fauna Marin AMIN 250 ml** koralloknak szánt aminosav- és vitamin-kiegészítő. Bruttó ára **16 300 Ft**.";
    assert.deepEqual(of([amin, balls], answer), [amin]);
    assert.deepEqual(of([balls], answer), []);
    assert.deepEqual(of([amin, balls], "A Fauna Marin Bacto Reef Balls ára 17 000 Ft."), [balls]);
    assert.deepEqual(of([amin, "Fauna Marin AMIN 1000ml - aminosav"], answer), [amin]);
  });
  it("a recommendation tells the sizes apart from the name: the packs it tells have their cards (test shop, 2026-12-24)", () => {
    const amino = ["Aquaforest AF Amino Mix 10ml - aminosav", "Aquaforest AF Amino Mix 50ml - aminosav"];
    const mins = ["Fauna Marin Min S 100ml - koralltáp", "Fauna Marin Min S 250ml - koralltáp"];
    const AMINO = "Az **Aquaforest AF Amino Mix** aminosav-koncentrátum. A 10 ml-es kiszerelés bruttó **3 300 Ft**, az 50 ml-es **8 500 Ft**; mindkettő rendelhető.";
    const MINS = "A **Fauna Marin Min S** összetett koralltáp. A 100 ml-es kiszerelés **8 700 Ft**, a 250 ml-es **14 990 Ft**.";
    const all = [...amino, ...mins];
    assert.deepEqual(of(all, AMINO), amino);
    // four packs of two products: one of each
    assert.deepEqual(of(all, `${AMINO}\n\n${MINS}`), [amino[0], mins[0]]);
    // a size belongs to the product it stands after
    assert.deepEqual(of([...all, "Fauna Marin Min S 50ml - koralltáp"], `${AMINO}\n\nA **Fauna Marin Min S** 100 ml-es kiszerelése 8 700 Ft.`), [...amino, mins[0]]);
    // near its expiry the same pack has another price; and 7,5 kg is not 5
    assert.deepEqual(of([amino[0]!, "Aquaforest AF Amino Mix 10ml - KÖZELI LEJÁRATÚ TERMÉK"], AMINO), []);
    const salts = ["Aquaforest Reef Salt - Tengeri só 5kg", "Aquaforest Reef Salt - Tengeri só 7,5kg"];
    assert.deepEqual(of([...salts, "Aquaforest Reef Salt - Tengeri só 25kg"], "Az Aquaforest Reef Salt 7,5 kg-os vödre 14 000 Ft."), [salts[1]]);
    // the size before the name, in the same sentence
    assert.deepEqual(of(salts, "Van ilyen. Az 5 kg-os, vödrös Aquaforest Reef Salt ára 9 000 Ft."), [salts[0]]);
    assert.deepEqual(of([...amino, "Fauna Marin Min S 50ml - koralltáp"], "Az Aquaforest AF Amino Mix 50 ml-es, a Fauna Marin Min S pedig több méretben van."), [amino[1]]);
    assert.deepEqual(of([...amino, "Fauna Marin Min S 50ml - koralltáp"], "Az 50 ml-es jó. A Fauna Marin Min S több méretben van."), []);
    const aquili = ["Aquili Absorbs 1000ml foszfátmegkötő 1000ml", "Aquili Absorbs 1000ml - foszfátmegkötő /100ml"];
    assert.deepEqual(of(aquili, "Az Aquili Absorbs 1000ml foszfátmegkötő 1000ml ára 9 000 Ft."), [aquili[0]]);
    const breeze = ["Fauna Marin Skim Breeze - granulátum 1000 ml (870 g)", "Fauna Marin Skim Breeze - granulátum 2000 ml (1,74 kg)"];
    assert.deepEqual(of(breeze, "A Fauna Marin Skim Breeze 1,74 kg-os zsákja 20 000 Ft."), [breeze[1]]);
    // between two names: the size right before the second is the second's (barracuda on #187)
    const min50 = "Fauna Marin Min S 50ml - koralltáp";
    for (const [answer, cards] of [
      ["A Fauna Marin Min S és az 50 ml-es Aquaforest AF Amino Mix is jó.", [amino[1]]],
      ["Az Aquaforest AF Amino Mix, illetve az 50 ml-es Fauna Marin Min S.", [min50]],
      ["Az Aquaforest AF Amino Mix 50 ml-es és a Fauna Marin Min S is jó.", [amino[1]]],
      ["Az Aquaforest AF Amino Mix 50 ml, Fauna Marin Min S 100 ml.", [amino[1], mins[0]]],
      ["Az Aquaforest AF Amino Mix 50 ml-es, Fauna Marin Min S 100 ml-es.", [amino[1], mins[0]]],
      ["A 100 ml-es Fauna Marin Min S 8 700 Ft, az 50 ml-es Aquaforest AF Amino Mix 8 500 Ft.", [mins[0], amino[1]]]
    ] as const)
      assert.deepEqual(of([...amino, min50, mins[0]!], answer), cards, answer);
    const rx = ["Blue Life Flatworm Rx 30ml - laposféreg elleni szer", "Blue Life - Coral Curry koralltáp 8g", "Blue life - Aiptasia Rx 15ml - üvegrózsa elleni szer"];
    assert.deepEqual(of(rx, "Laposféreg ellen a **Blue Life Flatworm Rx** való, a 30 ml-es 9 000 Ft."), [rx[0]]);
    // the three foods of the test AI's answer (2026-12-24): as many cards as products
    const foods = ["Blue Life - Coral Curry koralltáp 8g", "Polyp Lab - Reef Roids 37 g - prémium koralltáp", "Polyp Lab - Reef Roids 75 g - prémium koralltáp", "Aquaforest Growth Boost 35g -koralltáp"];
    for (const curry of ["Blue Life Coral Curry koralltáp 8 g", "Blue Life Coral Curry 8 g"])
      assert.deepEqual(of(foods, `- **Polyp Lab Reef Roids 37 g – 13 000 Ft:** planktonkeverék.\n- **${curry} – 5 000 Ft:** por.\n- **Aquaforest Growth Boost 35 g – 4 100 Ft:** dúsított koralltáp.`), [foods[1], foods[0], foods[3]], curry);
    const free = ["Maxspect Nano-Tech Phosphree 250 ml -foszfátmegkötő", "Maxspect Jump Skimmer SK 200 lehabzó"];
    assert.deepEqual(of(free, "- **Maxspect Nano-Tech Phosphree 250 ml – 9 000 Ft:** golyók."), [free[0]]);
    // a maker and the kind name no product
    assert.deepEqual(of(["Nyos koralltáp 50ml", "Nyos Coral Nectar - koralltáp 50ml"], "A Nyos 50 ml-es szere 8 000 Ft."), []);
    // no size, or one we did not find: no card
    assert.deepEqual(of(all, "Az Aquaforest AF Amino Mix jó választás."), []);
    assert.deepEqual(of(all, "Az Aquaforest AF Amino Mix 250 ml-es kiszerelése nincs a boltban."), []);
    assert.deepEqual(of(["Aquaforest Reef Salt 5kg", "Aquaforest Reef Salt+ 5kg"], "Az Aquaforest Reef Salt+ jó. Az 5 kg-os 9 000 Ft."), ["Aquaforest Reef Salt+ 5kg"]);
    for (const names of [["Triton Trace 5ml", "Triton Trace Pro 5ml"], ["Triton Trace Pro 5ml", "Triton Trace 5ml"]])
      assert.deepEqual(of(names, "A Triton Trace Pro kis kiszerelése, az 5 ml-es 900 Ft."), ["Triton Trace Pro 5ml"]);
    assert.deepEqual(of([...amino, "Fauna Marin Min S 50ml - koralltáp"], "Az Aquaforest AF Amino Mix 10 ml-es. A Fauna Marin Min S 50 ml-es."), [amino[0], "Fauna Marin Min S 50ml - koralltáp"]);
  });
  it("our own name, or a maker whose name is a word too, names no product", () => {
    const metal = "Acropora - Fém komplex 250ml";
    assert.deepEqual(of([metal, "Blue Life USA - Coral Rx"], "Az Acropora kollégái segítenek, a Blue Life USA termékeiről is."), []);
    assert.deepEqual(of([metal, "Acropora - Jód - Fluor komplex 250ml"], "Az Acropora - Fém komplex 250 ml ára 5 000 Ft."), [metal]);
  });
  it("another model or colour than the one the answer says has no card", () => {
    const xr15 = "Ecotech Marine Radion XR15 G6 PRO 95W";
    assert.deepEqual(of([xr15], "A Radion XR30 G6 ára 300 000 Ft."), []);
    assert.deepEqual(of([xr15], "A Radion XR15 ára 200 000 Ft."), [xr15]);
    assert.deepEqual(of([xr15], "A Radion lámpa ára 200 000 Ft."), [xr15]);
    const cubes = ["Neptunian Cube - fehér", "Neptunian Cube - fekete"];
    assert.deepEqual(of(cubes, "A Neptunian Cube - fekete ára 9 000 Ft."), [cubes[1]]);
    assert.deepEqual(of(cubes, "A Neptunian Cube fehér és fekete színben van."), [cubes[0]]);
    const dosers = ["Aqua Medic ReefDoser EVO - 1 csatornás", "Aqua Medic ReefDoser EVO 3 - 3 csatornás"];
    assert.deepEqual(of(dosers, "Az Aqua Medic ReefDoser EVO 3 ára 90 000 Ft."), [dosers[1]]);
    assert.deepEqual(of(dosers, "Az Aqua Medic ReefDoser EVO 3 drágább, mint az Aqua Medic ReefDoser EVO ."), [dosers[1], dosers[0]]);
    // the name fits two: neither, unless the customer asked about them (acrobot 81076)
    assert.deepEqual(of(cubes, "A Neptunian Cube két színben van."), []);
    assert.deepEqual(of(cubes, "A Neptunian Cube két színben van.", cubes), cubes);
  });
  it("those it names, else those the customer named, else the only one, else none", () => {
    const two = ["Reef Salt 22kg - só", "Reef Salt+ 22kg - só"];
    assert.deepEqual(of(two, "A Reef Salt+ 22kg ára 32 500 Ft."), [two[1]]);
    assert.deepEqual(of(two, "Az ára 32 500 Ft.", [two[0]!]), [two[0]]);
    assert.deepEqual(of([two[0]!], "A Reef Salt ára 32 500 Ft."), [two[0]]);
    // the only one found, and nothing says that the answer is about it
    assert.deepEqual(of([two[0]!], "Az ára 32 500 Ft."), []);
    assert.deepEqual(productsOfAnswer({ outcome: { ok: true, result: { hits: [hit(two[0]!)] } } }, "Az ára 32 500 Ft.", two[0]).length, 1);
    assert.deepEqual(of(two, "Melyikre gondolsz?"), []);
  });
});
