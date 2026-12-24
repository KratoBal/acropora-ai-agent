import assert from "node:assert/strict";
import { UNKNOWN_VALUE_RULES } from "./product-context.js";
import { readFileSync } from "node:fs";
import { after, afterEach, before, describe, it } from "node:test";

import { pino } from "pino";

import { assertAccessTokenConfig, callerFor } from "./access-tokens.js";
import { buildApp, type AppDependencies, type AppLogger, type ConversationStore } from "./app.js";
import { redactSecrets } from "./redact.js";
import {
  assertShopConfig,
  forCustomers,
  parseShopRequest,
  productsOfAnswer,
  shopEarlierQuestions,
  shopInstructions,
  shopSearchConfig
} from "./shop-channel.js";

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
  globalThis.fetch = (async (url: string | URL, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ query: "", hits, totalMatched: hits.length, projectionVersion: 1 }), { status: 200 });
  }) as typeof fetch;
  return app.inject({
    method: "POST",
    url: "/v1/chat",
    headers: { authorization: `Bearer ${SHOP}`, "x-client-key": "visitor-1", "content-type": "application/json", ...headers },
    payload
  });
}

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
    assert.match(instructions, /"quantity": "több"/);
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
  const env = (tokens?: string, urls?: string, searchTokens?: string): NodeJS.ProcessEnv => ({
    SHOP_ACCESS_TOKENS: tokens,
    SHOP_PRODUCT_SEARCH_URLS: urls,
    SHOP_PRODUCT_SEARCH_TOKENS: searchTokens
  });
  const good = env(`shop-a=${LONG}`, "shop-a=https://a.test", "shop-a=titkos-kulcs");

  it("the search is one shop's only, and there is no other to fall back to", () => {
    const both = { ...good, ACROPORA_OS_BASE_URL: "https://x.test", ACROPORA_OS_PRODUCT_SEARCH_TOKEN: "xxxx" };
    assert.deepEqual(shopSearchConfig("shop-a", both), { baseUrl: "https://a.test", token: "titkos-kulcs" });
    assert.equal(shopSearchConfig("shop-b", both), null);
  });

  it("all three or none: anything else stops the start, and no token is in the message", () => {
    assert.deepEqual(assertShopConfig(env()), []);
    assert.deepEqual(assertShopConfig(good), ["shop-a"]);
    for (const [bad, says] of [
      [{ ...good, SHOP_ACCESS_TOKENS: "" }, /missing from SHOP_ACCESS_TOKENS/],
      [{ ...good, SHOP_PRODUCT_SEARCH_URLS: "" }, /missing from SHOP_PRODUCT_SEARCH_URLS/],
      [{ ...good, SHOP_PRODUCT_SEARCH_TOKENS: "" }, /missing from SHOP_PRODUCT_SEARCH_TOKENS/],
      [{ ...good, SHOP_PRODUCT_SEARCH_URLS: "shop-a=a.test" }, /no http address/],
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

describe("what a customer may see of the stock", () => {
  const seen = (stock: unknown) => (forCustomers({ ok: true, result: { hits: [{ ...AMIN, stock }] } }) as { result: { hits: { stock: unknown }[] } }).result.hits[0]!.stock;
  it("none and one are said, more is some, and unknown stays unknown", () => {
    assert.deepEqual(
      [-3, 0, 1, 2, null].map((quantity) => seen({ quantity, source: "acropora" })),
      [0, 0, 1, "több", null].map((quantity) => ({ quantity, source: "acropora" }))
    );
    assert.equal(seen(null), null);
  });
  it("that it can be ordered with none in stock is passed on only as a plain yes", () => {
    const hit = (extra: object) => (forCustomers({ ok: true, result: { hits: [{ ...AMIN, ...extra }] } }) as { result: { hits: object[] } }).result.hits[0]!;
    assert.equal((hit({ orderableWhenOut: true }) as { orderableWhenOut?: unknown }).orderableWhenOut, true);
    for (const extra of [{}, { orderableWhenOut: false }, { orderableWhenOut: "igen" }, { orderableWhenOut: null }]) assert.equal("orderableWhenOut" in hit(extra), false);
  });
  it("the model is told to say both, and to promise no date", () => {
    const text = shopInstructions({} as Parameters<typeof shopInstructions>[0]);
    assert.match(text, /ahol ott áll, ott a rendelhetőséget kimondhatod[\s\S]*`quantity` 0, mondd ki mindkettőt[\s\S]*Most nincs raktáron, de rendelhető\.[\s\S]*Ha nincs ott `orderableWhenOut`, a rendelhetőségről ne állíts semmit[\s\S]*ne ígérd/);
    // the point it lifts, by its number: the general rule says the data does not speak of it
    assert.match(UNKNOWN_VALUE_RULES, /^2\. [\s\S]*azt\s+se állítsd, hogy rendelhető/);
  });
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
  it("without facts the model is not told of any", () => {
    assert.equal(shopInstructions({ history: [] }).includes("BOLTADAT"), false);
    assert.equal(shopInstructions({ history: [] }).includes("boltadat"), false);
  });
});

describe("the products an answer is about", () => {
  const hit = (name: string) => ({ name, sku: name.slice(-4), variants: [] });
  const of = (names: string[], answer: string, asked?: string[]) =>
    productsOfAnswer({ outcome: { ok: true, result: { hits: names.map(hit) } }, ...(asked ? { asked } : {}) }, answer).map((product) => product.name);
  it("those it names, else those the customer named, else the only one, else none", () => {
    const two = ["Reef Salt 22kg - só", "Reef Salt+ 22kg - só"];
    assert.deepEqual(of(two, "A Reef Salt+ 22kg ára 32 500 Ft."), [two[1]]);
    assert.deepEqual(of(two, "Az ára 32 500 Ft.", [two[0]!]), [two[0]]);
    assert.deepEqual(of([two[0]!], "Az ára 32 500 Ft."), [two[0]]);
    assert.deepEqual(of(two, "Melyikre gondolsz?"), []);
  });
});
