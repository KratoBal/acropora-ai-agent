import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import {
  DOSE_GUARD_FALLBACK,
  fixedDosesOf,
  guardAnswerDoses,
  withoutDoseTalk
} from "./answer-dose-guard.js";
import { buildApp, type AppDependencies, type ConversationStore } from "./app.js";
import { EARLIER_DOSE_RULE, KNOWLEDGE_ANSWER_RULES } from "./product-context.js";
import type { ProductSearchOutcome } from "./product-search.js";

/**
 * THE ANSWER'S DOSES AGAINST THE CATALOGUE (Acropora OS card 85c38ab1;
 * barracuda on #42). WHAT TURNS IT RED: a recalculated, rounded, re-perioded or
 * gallon dose leaves; a dose leaves when the catalogue gave none; a pack's reach
 * is taken for a dose; the route sends the model's dose instead of the fallback.
 */
const withDose = (value: string): ProductSearchOutcome => ({
  ok: true,
  result: {
    // the customer named it (`outcomeForDoseGuard`)
    askedFor: ["Teszt Csepp"],
    hits: [
      {
        productId: "p1",
        name: "Teszt Csepp",
        knowledge: [
          { field: "dosing", value, unit: null, source: "MANUFACTURER_PAGE", confirmed: true },
          { field: "dosingMode", value: "FIXED", unit: null, source: "MANUFACTURER_PAGE", confirmed: true }
        ]
      }
    ]
  }
});
const catalogue = withDose("1 drop/100 L/day");

describe("a válasz adagjai a katalógushoz mérve", () => {
  it("a gyártó adagja átmegy, ahogy áll", () => {
    assert.deepEqual(
      guardAnswerDoses("A gyártó oldala szerint naponta 1 csepp 100 literenként.", catalogue),
      { ok: true, doseStatements: 1 }
    );
    assert.equal(
      guardAnswerDoses("Teszt Csepp: dose 0,5 ml per 100 l weekly.", withDose("0.5 ml/100 L/week")).ok,
      true
    );
  });

  it("átszámolt, más időszakú, más egységű vagy gallonos adag nem megy ki", () => {
    for (const answer of [
      "Az Ön 300 literes akváriumába naponta 3 csepp kell.",
      "Hetente 1 csepp 100 literenként.",
      "Naponta 1 ml 100 literenként.",
      "Naponta 1 csepp 25 gallonra.",
      // the same number as the fact: only the unit can refuse it
      "Naponta 1 csepp 100 gallonra."
    ])
      assert.deepEqual(
        guardAnswerDoses(answer, catalogue).ok,
        false,
        answer
      );
  });

  // barracuda, #43: an outgoing guard reads wide; what it does not recognise leaves
  it("a hiányos adag-mondat sem megy ki: térfogat, időszak vagy az egység nélkül", () => {
    for (const answer of [
      "Az Ön 300 literes akváriumába 3 csepp kell.",
      "Naponta 3 cseppet adjon.",
      "Adagolja naponta. Az Ön akváriumába 3 csepp kell.",
      "Naponta 1 kupak 100 literre.",
      // the exceptions are no way out (barracuda, #43 v2)
      "Naponta 5 ml-t adjon 100 literenként.",
      "Hetente 2 ml-rel adagolja.",
      "Elég naponta 3 csepp az Ön akváriumába.",
      "Adjon 3-at naponta.",
      "Naponta 3 adagot adjon.",
      // the unit word marks the dose, not the digit (barracuda, #43 v3)
      "Naponta egy csepp 100 literenként.",
      "Naponta három cseppet adjon.",
      "Hetente pár ml-t adjon.",
      "Naponta fél kupakot adjon.",
      // a measure word is no pack noun (barracuda, #43 v4)
      "Az Ön 300 literes akváriumába 3 csepp elég.",
      "3 drops are enough for your 300 l tank.",
      // the safe side: a pack's reach without the pack noun
      "500 ml 10 000 literhez elegendő."
    ])
      assert.equal(guardAnswerDoses(answer, catalogue).ok, false, answer);
    // controls: the full dose, a pack's reach, a pack adjective
    for (const answer of [
      "Naponta 1 csepp 100 literenként.",
      "Az 500 ml-es flakon 10 000 literhez elegendő.",
      // the amount stands alone here: only the reach word skips it
      "Egy 500 ml flakon 10 000 literhez elegendő.",
      "Az 500 ml-es változat jó választás nagyobb akváriumhoz.",
      // a period word next to a number WITH a unit is no unit-less dose
      "Hetente mérje a KH-t, a cél 8 dKH.",
      // a multi-digit one: no backtracking to "42" + "0"
      "Hetente mérje a kalciumot, a cél 420 mg/l.",
      // "adagolás" is no unit word
      "Az adagolást a mért KH alapján végezze, hetente mérje."
    ])
      assert.equal(guardAnswerDoses(answer, catalogue).ok, true, answer);
  });

  /*
    A MONDAT FAJTÁJA SZÁMÍT, NEM A TERMÉK (t-20261116-adagolasi-or-szukites; barracuda 53718, acrobot 53719). Az első két
    stage-futás hat általános választ veszített el ezen az ágon. MI PIROSÍT: egy általános válasz (megvilágítás, mérési
    gyakoriság, párolgás, célérték) újra adagnak számít; vagy egy név nélküli adag (igével, tárgyraggal, egységgel)
    kimegy; vagy a szabály neve nem az, ami elsült.
  */
  it("a puszta térfogat, a mért érték és a mérés gyakorisága nem adag, tartománnyal sem", () => {
    const empty: ProductSearchOutcome = { ok: true, result: { hits: [] } };
    for (const answer of [
      "A lámpát napi 8-10 órán át érdemes működtetni.",
      "Hetente 1-2 alkalommal mérd a nitrátot, a cél 5–10 ppm.",
      "Egy 200 literes akváriumnál napi 2-3 liter is elpárologhat.",
      "A KH legyen 8–12 dKH, hetente mérd.",
      "A habtartályt hetente 1-2 alkalommal ürítsd.",
      "Naponta 3.",
      // a dosing verb next to a range: the range's first number is no bare count
      "Pótold hetente a párolgást, napi 2-3 liter is elmehet.",
      "Adj a lámpának napi 8-10 órás megvilágítást."
    ])
      assert.deepEqual(guardAnswerDoses(answer, empty), { ok: true, doseStatements: 0 }, answer);
  });

  // the third question-set run (2026-11-16): the ATO answer was swapped on a multiplicative suffix
  it("a szorzó toldalék (-szor, -szer, -ször) nem puszta szám, egy adagolási ige mellett sem", () => {
    const empty: ProductSearchOutcome = { ok: true, result: { hits: [] } };
    for (const answer of [
      "Az ATO naponta 2-3-szor pótolja az elpárolgott vizet.",
      "Hetente 5-ször pótolja a vizet.",
      "Naponta 2-szer pótold a párolgást.",
      "A 2-szori pótlás naponta elég."
    ])
      assert.deepEqual(guardAnswerDoses(answer, empty), { ok: true, doseStatements: 0 }, answer);
  });

  /*
    THE QUESTION-SET RUN OF 2026-11-17 18:00 UTC (card 15e38019, task t-20261117-ai-dose-guard-gyakorisag; acrobot 55011): two of its three
    swapped answers were no dose, and the guard read a FREQUENCY and a LIST NUMBER as a bare count next to "naponta" and "pótol-".
    Measured on the main before the change: the times sign "×" blocked (given-count) while "x" and "-szor" passed, and a list marker
    ("1.", "1)") at a line's start counted as the number. WHAT TURNS IT RED: either sentence leaving the answer replaced; a list marker or
    the times sign hiding a REAL given count or an amount with a unit.
  */
  it("a × gyakoriság-jel és a listajel nem puszta szám (a -szor és az x már így van)", () => {
    const empty: ProductSearchOutcome = { ok: true, result: { hits: [] } };
    for (const answer of [
      "- nem tudod vállalni, hogy **naponta 1–2× kézzel pótolsz RO‑vizet** mindig azonos időben",
      "Az ATO helyett naponta 2× kézzel pótold a párolgást.",
      "1. Egy hétig kézzel pótold az RO‑vizet, és **írd fel naponta, mennyi fogy**",
      "2) Hetente egyszer pótold az RO-vizet, és írd fel naponta, mennyi fogy"
    ])
      assert.deepEqual(guardAnswerDoses(answer, empty), { ok: true, doseStatements: 0 }, answer);
  });

  it("a listajel és a × jel nem rejt el valódi adagot: a tárgyragos szám és a mennyiség egységgel továbbra is fennakad", () => {
    const empty: ProductSearchOutcome = { ok: true, result: { hits: [] } };
    for (const [answer, rule] of [
      ["1. Adjon 3-at naponta.", "given-count"],
      ["2) Adj naponta 2-t.", "given-count"],
      // a number that opens the sentence with no point or bracket is the sentence's own count, not a list marker
      ["3-at adjon naponta.", "given-count"],
      ["- 1. Adagolj naponta 3-at.", "given-count"],
      ["1. Adj naponta 3 csepp készítményt.", "no-fixed-dose"],
      ["Adagolj naponta 3× 2 ml-t 100 literre.", "no-fixed-dose"],
      // a decimal point is no list marker: "1.5 ml" is an amount
      ["1.5 ml naponta 100 literre.", "no-fixed-dose"]
    ] as const) {
      const result = guardAnswerDoses(answer, empty);
      assert.equal(result.ok, false, answer);
      assert.equal(result.ok ? null : result.rule, rule, answer);
    }
  });

  /*
    THE QUESTION-SET RUN OF 2026-11-17 21:15 UTC (card 89a6ba86, task t-20261117-ai-dose-guard-kepletek; acrobot 55223): two more whole answers were swapped
    (4469 characters and 3042 lost, measured by the size field): "Heti 1-2x meres ... (szenforras-adagolas, biopellet, NO3-PO4 redukalo rendszerek)" and
    "atlagosan 2,5 liter parolog el naponta -> 2,5 x 7 = 17,5 liter". Measured on the main: the first passes WITHOUT "NO3-PO4" (the range and the times sign are
    already handled), so the digit of the formula was read as a bare count next to "heti" and "adagolas"; the second is arithmetic on a volume, its "7" read as
    the count. WHAT TURNS IT RED: either sentence swapped; a formula's digit or an equation's operand hiding a REAL given count, or an amount with a unit.
  */
  it("a képlet számjegye (NO3, PO4) és a puszta számokból álló egyenlet nem puszta szám", () => {
    const empty: ProductSearchOutcome = { ok: true, result: { hits: [] } };
    for (const answer of [
      "- **Heti 1–2×** mérés javasolt, főleg, ha tápanyagszabályzást használsz (szénforrás-adagolás, biopellet, NO3-PO4 redukáló rendszerek)",
      "Naponta mérd a CO2-t, ha szénforrás-adagolást használsz.",
      "- Ha azt látod, hogy átlagosan 2,5 liter párolog el naponta → 2,5 × 7 = 17,5 liter → egy **kb. 20 literes tartály elég",
      "Átlagosan 2,5 liter párolog el naponta, vagyis 2,5 x 7 = 17,5 liter hetente."
    ])
      assert.deepEqual(guardAnswerDoses(answer, empty), { ok: true, doseStatements: 0 }, answer);
  });

  it("a képlet és az egyenlet mellett a valódi adag továbbra is fennakad: tárgyragos szám, egység, mennyiség egységgel", () => {
    const empty: ProductSearchOutcome = { ok: true, result: { hits: [] } };
    for (const [answer, rule] of [
      ["A NO3-PO4 csökkentéséhez adj naponta 5-öt a készítményből.", "given-count"],
      ["Adjon naponta 3-at, ha a PO4 magas.", "given-count"],
      ["Adagolj naponta 2 × 5 = 10 csepp készítményt 100 literre.", "no-fixed-dose"],
      // barracuda on #122: the RESULT of an equation is not taken out, so a counted thing given still blocks
      ["Adj naponta 2 × 5 = 10-et.", "given-count"],
      ["Naponta 2 x 3 = 6-ot adj belőle.", "given-count"],
      ["Adj naponta 3 × 2 ml-t 100 literre.", "no-fixed-dose"],
      ["Adj naponta 2 × 5 ml készítményt.", "no-fixed-dose"],
      // a number with a unit next to a formula is still an amount
      ["A NO3 miatt adj 2 ml-t 100 literre naponta.", "no-fixed-dose"]
    ] as const) {
      const result = guardAnswerDoses(answer, empty);
      assert.equal(result.ok, false, answer);
      assert.equal(result.ok ? null : result.rule, rule, answer);
    }
  });

  it("a név nélküli adag igével, tárgyraggal vagy egységgel továbbra is fennakad, és a szabály neve a válaszban", () => {
    const empty: ProductSearchOutcome = { ok: true, result: { hits: [] } };
    for (const [answer, rule] of [
      ["Adjon 3-at naponta.", "given-count"],
      ["Adj naponta 2-t.", "given-count"],
      ["Adagolj naponta 2-3 alkalommal 3-at.", "given-count"],
      ["Csepegtess naponta 3-4-et 100 literre.", "given-count"],
      ["Adagolj hetente 2-3-at.", "given-count"],
      ["Tegyél naponta 2 kupakot 100 literre.", "other-unit"],
      // an amount per volume, with no verb and no unit (barracuda, #99)
      ["Az adag 100 literenként napi 2.", "per-volume-count"],
      ["Hetente 1 jut 100 literre.", "per-volume-count"],
      // a bare count next to a volume that is no rate ("literes"): the bare-count-plus-volume reading
      ["Az Ön 300 literes akváriumába napi 2.", "per-volume-count"],
      ["Naponta 2-3 ml-t adj.", "no-fixed-dose"],
      // the accusative stays a count after the suffix change (third run, ATO)
      ["Pótold naponta 2-3-at.", "given-count"],
      // a target and a difference carry an amount: only the multiplicative suffix is no count (barracuda, #101)
      ["Növeld az adagolást napi 3-ra.", "given-count"],
      ["Adagolj naponta 2-vel többet.", "given-count"],
      ["Pótold naponta, 3-mal kevesebbet, mint tegnap.", "given-count"],
      // the multiplier adjective multiplies an amount (barracuda, #101 v2)
      ["Adagold naponta a 2-szeres adagot.", "given-count"],
      ["Adj 1,5-szeres mennyiséget hetente.", "given-count"]
    ] as const) {
      const result = guardAnswerDoses(answer, empty);
      assert.equal(result.ok, false, answer);
      assert.equal((result as { rule?: string }).rule, rule, answer);
    }
    assert.equal(
      (guardAnswerDoses("Naponta 3 csepp 100 literenként.", catalogue) as { rule?: string }).rule,
      "not-in-catalogue"
    );
  });

  it("katalógus-adag nélkül nincs adag a válaszban", () => {
    const answer = "Naponta 1 csepp 100 literenként.";
    assert.equal((guardAnswerDoses(answer, { ok: true, result: { hits: [] } }) as { reason?: string }).reason, "NO_FIXED_DOSE");
    assert.equal(
      (guardAnswerDoses(answer, { ok: false, error: "product_search_unavailable", detail: "" }) as { reason?: string }).reason,
      "NO_FIXED_DOSE"
    );
  });

  it("a kiszerelés hatótávja nem adag, és egy adag nélküli válasz érintetlen", () => {
    assert.deepEqual(guardAnswerDoses("Az 500 ml-es flakon 10 000 literhez elegendő.", catalogue), {
      ok: true,
      doseStatements: 0
    });
    assert.deepEqual(guardAnswerDoses("Ennek a szernek nincs fix adagja, előbb mérje a KH-t.", { ok: true, result: {} }), {
      ok: true,
      doseStatements: 0
    });
  });

  it("csak a dosing tény számít fix adagnak, a rossz alakú nem", () => {
    assert.equal(fixedDosesOf(withDose("1 csepp naponta")).length, 0);
    assert.deepEqual(fixedDosesOf(withDose("2 ml/100 L, 2-3/week")), [
      { amount: "2", unit: "ml", volume: "100", period: "week", often: "2-3" }
    ]);
  });
});

describe("a chat útja: a válasz-őr be van kötve", () => {
  const API_TOKEN = "dose-guard-teszt-kulcs";
  before(() => {
    process.env.NODE_ENV = "test";
    process.env.API_ACCESS_TOKEN = API_TOKEN;
    process.env.OPENAI_API_KEY = "test-openai-key";
    // no catalogue: a dose in the answer has nothing behind it
    delete process.env.ACROPORA_OS_BASE_URL;
    delete process.env.ACROPORA_OS_AI_SERVICE_TOKEN;
  });

  const run = async (modelText: string, clientKey = "stage-test-client") => {
    const saved: string[] = [];
    const store = {
      createConversation: async () => "6f1d0a2c-1b7e-4a3f-9c2d-8b5e4f7a1c30",
      conversationBelongsToClient: async () => true,
      saveMessage: async (input: { role: string; content: string }) => {
        if (input.role === "assistant") saved.push(input.content);
        return "b2c4d6e8-0a1b-4c3d-8e5f-9a7b6c5d4e3f";
      },
      setMessageOutcome: async () => {},
      getConversationMessages: async () => []
    } as unknown as ConversationStore;
    const openai = {
      responses: { create: async () => ({ output_text: modelText }) }
    } as unknown as NonNullable<AppDependencies["openai"]>;
    const app = buildApp({ conversations: store, openai });
    await app.ready();
    const response = await app.inject({
      method: "POST",
      url: "/v1/chat",
      headers: { authorization: `Bearer ${API_TOKEN}`, "x-client-key": clientKey },
      payload: { message: "Mennyit adagoljak az AMIN-ból?" }
    });
    await app.close();
    return { body: response.json() as { answer: string; doseGuard: string | null; doseGuardRule: string | null }, saved };
  };

  it("egy kitalált adag helyett a biztonságos mondat megy ki és tárolódik", async () => {
    const { body, saved } = await run("Naponta 2 ml 100 literenként.");
    assert.deepEqual(
      [body.answer, body.doseGuard, body.doseGuardRule, saved],
      [DOSE_GUARD_FALLBACK, "NO_FIXED_DOSE", "no-fixed-dose", [DOSE_GUARD_FALLBACK]]
    );
  });

  it("a sentence about the confirmed dose is left out of what is sent and stored", async () => {
    const [realFetch, saved] = [globalThis.fetch, { ...process.env }];
    Object.assign(process.env, { ACROPORA_OS_BASE_URL: "http://os.test", ACROPORA_OS_PRODUCT_SEARCH_TOKEN: "kereso-teszt-kulcs", AI_DOSE_GUARD_DEBUG: "true" });
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ hits: [{ name: "Fauna Marin AMIN 1000ml", knowledge: [{ field: "dosing", value: "0.5 ml/100 L/day" }] }] }), { status: 200 })) as typeof fetch;
    try {
      const kept = "Az adagolása: 0,5 ml / 100 liter / nap.";
      // how many were left out is told to the question-set runner only
      for (const [key, told] of [["question-set-run", 1], ["stage-test-client", undefined]] as const) {
        const { body, saved: stored } = await run(`${kept} Ezt a napi adagot a gyártó oldala alapján mondom.`, key);
        assert.deepEqual([body.answer, body.doseGuard, stored, (body as { doseTalkLeftOut?: number }).doseTalkLeftOut], [kept, null, [kept], told], key);
      }
    } finally {
      globalThis.fetch = realFetch;
      process.env = saved;
    }
  });

  it("adag nélküli válasz változatlan", async () => {
    const { body } = await run("Előbb mérje a KH-t.");
    assert.deepEqual([body.answer, body.doseGuard], ["Előbb mérje a KH-t.", null]);
  });
});

/*
  THE PUMP AS A NOUN (card 15e38019, task t-20261117-ai-dose-guard-pumpa; acrobot 55013). The question-set run of 2026-11-17 17:45 UTC lost
  an answer on "... 150-300 liter, ez mar logisztikai kerdes (hordok, pumpak, keverotartaly)": "pumpak" (the plural noun, water pumps) was read as a
  dosing-pump unit next to a volume. WHAT TURNS IT RED: the plural noun next to a volume or a period replacing the answer; a pump DOSE
  (a number or a word number with "pumpa", "pumpat", "pumpaval") leaving.
*/
describe("a pumpa mint főnév nem adagolási egység, a pumpa mint adag igen", () => {
  const empty: ProductSearchOutcome = { ok: true, result: { hits: [] } };

  it("a többes számú főnév (pumpák) egy felsorolásban vagy egy gyakoriság mellett nem adag", () => {
    for (const answer of [
      "- **Részleges vízcsere:** 3000 liternél még egy 5–10%-os vízcsere is 150–300 liter, ez már logisztikai kérdés (hordók, pumpák, keverőtartály)",
      "A pumpák naponta kétszer indulnak a 200 literes medencében."
    ])
      assert.deepEqual(guardAnswerDoses(answer, empty), { ok: true, doseStatements: 0 }, answer);
  });

  it("a pumpa adagként (számmal, szám-szóval, ragozva) továbbra is fennakad", () => {
    for (const [answer, rule] of [
      ["Egy pumpa naponta elég 100 literre.", "no-fixed-dose"],
      ["Adj naponta két pumpát 100 literre.", "no-fixed-dose"],
      ["Nyomj egy pumpával naponta 100 literre.", "no-fixed-dose"],
      ["Adj naponta 2 pumpát 100 literre.", "other-unit"],
      ["Naponta 2 pumpa 100 literhez.", "other-unit"],
      // the plural ACCUSATIVE is something given, so it stays a dose word
      ["Naponta két pumpákat adj 100 literre.", "no-fixed-dose"]
    ] as const) {
      const result = guardAnswerDoses(answer, empty);
      assert.equal(result.ok, false, answer);
      assert.equal(result.ok ? null : result.rule, rule, answer);
    }
  });
});

/*
  THE PUMP AS THE DEVICE IN ONE SINGULAR NOMINATIVE (card 89a6ba86; acrobot 58779). The question-set run of 2026-11-20 20:15 UTC lost a 5467-character answer about
  the daily work of an automated tank to "Ha automatizálsz (ATO, adagoló pumpa, vezérlő, ...), a napi manuális munka nem feltétlen sok": "pumpa" next to "napi". WHAT TURNS
  IT RED: the device sentence replacing the answer; a pump DOSE leaving (a quantity word ANYWHERE earlier in the sentence than the nominative, or the case forms), the plural accusative
  and the numbers with "pumpa" among them.
*/
describe("az eszköz-pumpa (egyes szám alanyeset) nem adagolási egység", () => {
  const empty: ProductSearchOutcome = { ok: true, result: { hits: [] } };

  it("az automatizálás mondata és az eszközt nevező mondatok egy gyakoriság mellett nem adagok", () => {
    for (const answer of [
      "Ha automatizálsz (ATO, adagoló pumpa, vezérlő, esetleg automata vízcsere\u2011rendszer), a **napi manuális munka nem feltétlen sok** – de:",
      "Az ATO pumpa naponta kétszer indul.",
      "A keringető pumpa napi 24 órában megy egy 200 literes medencében.",
      "Heti ellenőrzés elég a pumpa és a szenzor állapotára."
    ])
      assert.deepEqual(guardAnswerDoses(answer, empty), { ok: true, doseStatements: 0 }, answer);
  });

  it("a mennyiség után álló pumpa továbbra is adag, minden alakjában", () => {
    for (const [answer, rule] of [
      ["Egy pumpa naponta elég 100 literre.", "no-fixed-dose"],
      ["Naponta egy kis pumpa 100 literre.", "no-fixed-dose"],
      ["Naponta két adagoló pumpa 100 literre.", "no-fixed-dose"],
      // THE QUANTITY ANYWHERE EARLIER IN THE SENTENCE, however many words stand between it and the pump (barracuda, #125)
      ["Naponta egy jó nagy kézi pumpa 100 literre.", "no-fixed-dose"],
      ["Naponta egy teljes, lassan lenyomott pumpa elég.", "no-fixed-dose"],
      ["Heti két alkalommal, egy nagyon óvatos, kis erővel lenyomott pumpa 100 literre.", "no-fixed-dose"],
      ["Adj naponta két pumpát 100 literre.", "no-fixed-dose"],
      ["Nyomj egy pumpával naponta 100 literre.", "no-fixed-dose"],
      ["Naponta két pumpákat adj 100 literre.", "no-fixed-dose"],
      ["Adj naponta 2 pumpát 100 literre.", "other-unit"],
      ["Naponta 2 pumpa 100 literhez.", "other-unit"],
      // THE CASE FORMS WITH NO QUANTITY WORD stay unit words too: only the bare nominative is the device
      ["Nyomj naponta pumpát 100 literre.", "no-fixed-dose"],
      ["Pumpával adagolj naponta 100 literre.", "no-fixed-dose"],
      ["Naponta pumpákat adj 100 literre.", "no-fixed-dose"]
    ] as const) {
      const result = guardAnswerDoses(answer, empty);
      assert.equal(result.ok, false, answer);
      assert.equal(result.ok ? null : result.rule, rule, answer);
    }
  });
});

/*
  A TEST STEP'S AMOUNT IS NO DOSE (acrobot 58933; the cron guard's run of 2026-11-20 21:30 UTC, server e867b6fe, lost a 4065-character nitrate
  answer to "(pl. 5 vagy 10 ml, amit a teszt ír)"). WHAT TURNS IT RED: the sample volume in a test vial replaced; the sentence split at "pl.",
  cutting the vial away; a real dose let through because the sentence names a test vessel too (with a period, a water volume or the aquarium
  as the target it stays a dose); an abbreviation point hiding a dose.
*/
describe("a teszt mintatérfogata nem adag", () => {
  const none: ProductSearchOutcome = { ok: true, result: { hits: [] } };

  it("a nitrátmérés válaszának lépése (a cron-futás szövege) nem csere", () => {
    const answer = [
      "### 1. Csepegtetős (kolorimetriás) teszt",
      "**Általános lépések (mindig a saját teszted leírása a mérvadó):**",
      "1. **Mintavétel**  ",
      "   - Vegyél ki adott mennyiségű akváriumvizet a teszt fiolájába (pl. 5 vagy 10 ml, amit a teszt ír).",
      "   - Ügyelj, hogy a fiola tiszta, ne legyen benne vegyszer- vagy sómaradék."
    ].join("\n");
    assert.deepEqual(guardAnswerDoses(answer, none), { ok: true, doseStatements: 0 });
  });

  it("a mintához, fiolához, küvettához mért mennyiség tesztlépés", () => {
    for (const answer of [
      "Cseppents 5 cseppet a mintához.",
      "Töltsd a küvettát 10 ml-ig a mintavízzel.",
      "Fill the vial with 5 ml of tank water.",
      "A fecskendővel szívj fel 2 ml mintát."
    ])
      assert.deepEqual(guardAnswerDoses(answer, none), { ok: true, doseStatements: 0 }, answer);
  });

  it("egy valódi adag továbbra is fennakad: időszakkal, vízmennyiséggel, vagy ha az akvárium a célpont", () => {
    for (const answer of [
      "Adagolj naponta 5 ml-t.",
      "Tegyél 5 ml-t a mintavétel után az akváriumba.",
      "Cseppents a fiolába naponta 5 cseppet.",
      "A mintához hasonlóan adj 10 ml-t 100 literre.",
      // an abbreviation point hides nothing: the period earlier in the sentence still counts
      "Add 5 ml of the sample water into the tank.",
      // barracuda on #132: the syringe doses, and the target list reads "szump", "vízbe", "áramlásba", "technikába"
      "A kezdő adag 5 ml, fecskendővel kimérve.",
      "Mérj ki fecskendővel 10 ml-t, és csepegtesd lassan az áramlásba.",
      "Fiolával mérj ki 5 ml-t, és öntsd a szumpba.",
      "Mérj ki a fiolával 5 ml-t, és öntsd a vízbe.",
      "A mintavétel után 5 ml-t tegyél a technikába.",
      "Kb. 5 ml naponta elég.",
      "Naponta adj kb. 5 ml-t."
    ]) {
      const result = guardAnswerDoses(answer, none);
      assert.equal(result.ok, false, answer);
    }
  });
});

/*
  THE CRON GUARD'S RUN OF 2026-11-20 21:45 UTC (server 45c97c50, acrobot 58977): two false replacements, and a litre dose main let through.
  WHAT TURNS IT RED: the vessel missed inside a compound ("Mérőfiolába"); the operands of a sum that comes out in litres read as a bare
  count ("14 + tartalék = 18–20 liter"); a litre dose with a strong dosing verb let through; the water, the evaporation, a tank's size or
  the dosing device read as a litre dose; "Kalkwasser" read as water.
*/
describe("összetett mintaedény, literben kijövő összeg, literes adag", () => {
  const none: ProductSearchOutcome = { ok: true, result: { hits: [] } };

  it("a cron-futás két mondata nem csere", () => {
    for (const answer of [
      "1. Mérőfiolába pontosan kimérsz egy adott mennyiségű akváriumvizet (pl. 5 vagy 10 ml)",
      "- Ha napi 2 liter jön ki, akkor már **kb. 14 + tartalék = 18–20 liter** lenne a kényelmes heti méret",
      "Hetente 14 + 2 = 16 liter vizet pótolj.",
      "Töltsd a mérőküvettát 10 ml-ig.",
      "A tesztkémcsőbe 5 ml kell."
    ])
      assert.deepEqual(guardAnswerDoses(answer, none), { ok: true, doseStatements: 0 }, answer);
  });

  it("a víz, a párolgás, a medence mérete és az adagoló eszköz nem literes adag", () => {
    for (const answer of [
      "Az ATO adagolja a napi 2 liter vizet.",
      "Az ATO adagolja a napi 2 liter párolgást.",
      "Napi 2 liter RO-vizet adagol a rendszer.",
      "The ATO doses 2 liters of RO water a day.",
      "Ha napi 3 litert pótolsz, a sótartalom stabil marad.",
      "Egy 3000 literes rendszert automata adagolókkal napi fél óra alatt el lehet látni.",
      "Az automata adagolók a heti 20 liter cserénél is működnek.",
      "Egy 3000 literes rendszerben naponta adagolj a címke szerint.",
      "Napi 2 liter desztillált vizet adagol az ATO.",
      // "kalkul-" is no additive: a calculation next to the ATO's water
      "Kalkulálj napi 2 liter párolgással, ezt adagolja az ATO."
    ])
      assert.deepEqual(guardAnswerDoses(answer, none), { ok: true, doseStatements: 0 }, answer);
  });

  it("egy valódi literes adag csere, és az összeg mellett adott darab is az marad", () => {
    for (const [answer, rule] of [
      ["Napi 2 liter kalkwasser-oldatot adagolj.", "litre-dose"],
      ["Adagolj naponta 2 liter kalkwassert.", "litre-dose"],
      ["Napi 2 liter kalkwassert adagolj a feltöltővízbe.", "litre-dose"],
      ["Dose 2 liters of kalkwasser daily.", "litre-dose"],
      ["Adagolj naponta 2 litert.", "litre-dose"],
      // barracuda on #134: "mészvíz" is Kalkwasser, a target is no volume noun, and a named additive opens the rule to a weak verb
      ["Adagolj naponta 2 liter mészvizet.", "litre-dose"],
      ["Adagolj naponta 2 liter kalkwasseres vizet.", "litre-dose"],
      ["Adagolj naponta 2 liter kalkwasser-vizet.", "litre-dose"],
      ["Napi 2 liter kalkwassert a vízbe adagolj.", "litre-dose"],
      ["Adj naponta 2 liter kalkwassert.", "litre-dose"],
      ["Pótolj naponta 2 liter mészvizet.", "litre-dose"],
      // with no additive named: only plain water is water, and a target is no volume noun
      ["Adagolj naponta 2 liter jódvizet.", "litre-dose"],
      ["Napi 2 litert a vízbe adagolj.", "litre-dose"],
      ["Adagolj naponta 2 liter Seewasser-Konzentrat.", "litre-dose"],
      // the sum is taken out only when it comes out in litres, and only its left side
      ["Hetente 2 + 1-et adj, ez 100 literre = 3 liter.", "given-count"],
      ["Hetente 14 + 2 = 16 liter vízhez adj 3-at.", "given-count"],
      ["Naponta 2 + 1 = 3 cseppet adj 100 literre.", "no-fixed-dose"]
    ] as const) {
      const result = guardAnswerDoses(answer, none);
      assert.equal(result.ok, false, answer);
      assert.equal(result.ok ? null : result.rule, rule, answer);
    }
  });
});

/*
  THE CRON GUARD'S RUNS OF 2026-11-20 22:15 AND 22:19 UTC (server e91336c5, acrobot 59045, 59046): three false replacements. WHAT TURNS IT RED:
  a case-suffixed system volume ("3000 literen") read as a litre amount; a test step that names no vessel ("annyi vizet, amennyit a teszt előír")
  replaced; a number multiplying a word ("párolgás × 7 =") read as a bare count; and on the other side, a litre dose, a dose read off a test
  result, or a counted thing given after a multiplication let through.
*/
describe("ragos rendszer-térfogat, edény nélküli tesztlépés, szót szorzó szám", () => {
  const none: ProductSearchOutcome = { ok: true, result: { hits: [] } };

  it("a két futás három mondata nem csere", () => {
    for (const answer of [
      "- **Automata adagolórendszer** (balling / Ca-reaktor, KH-stabilizálás): 3000 literen a kézi napi adagolás gyorsan vállalhatatlan.",
      "2. Felveszel pontosan annyi vizet, amennyit a teszt előír (pl. 5 vagy 10 ml)",
      "3. Napi párolgás × 7 = a **minimális heti tartálytérfogat**, és ehhez adj még +20–30% tartalékot",
      "Vegyél annyi akváriumvizet, amennyit a teszt kér (10 ml).",
      "Az ATO naponta 2 literrel több vizet adagol nyáron."
    ])
      assert.deepEqual(guardAnswerDoses(answer, none), { ok: true, doseStatements: 0 }, answer);
  });

  it("a literes adag, a teszt-eredményből olvasott adag és a szorzás utáni darab továbbra is csere", () => {
    for (const [answer, rule] of [
      ["Adj naponta 2 liter kalkwassert.", "litre-dose"],
      ["Adagolj naponta 2 liter mészvizet.", "litre-dose"],
      ["Naponta adj 2 liter kalkwassert 100 literen.", "litre-dose"],
      ["Adagolj annyit, amennyit a teszt előír (5 ml).", "no-fixed-dose"],
      ["Adagolj 5 ml-t, ha a teszt kéri, és cserélj vizet.", "no-fixed-dose"],
      ["Az adag 5 ml, amennyit a teszt ír.", "no-fixed-dose"],
      ["Hetente adj 3 × 2 = 6-ot.", "given-count"],
      ["Hetente adj kupak × 2 = 6-ot.", "given-count"],
      // barracuda on #135: the "-nyi" form and the instrumental are amounts; a named additive is never the test's water
      ["Adagolj naponta 2 liternyi mészvizet.", "litre-dose"],
      ["Adagolj naponta 2 literrel több kalkwassert.", "litre-dose"],
      ["Ha a teszt alacsonyat ír, 200 ml mészvizet.", "no-fixed-dose"],
      ["Ha a teszt alacsonyat ír, 200 ml oldatot és vizet.", "no-fixed-dose"],
      // with no additive named: only plain or aquarium water is the test's water
      ["Ha a teszt alacsonyat ír, 200 ml jódvizet.", "no-fixed-dose"]
    ] as const) {
      const result = guardAnswerDoses(answer, none);
      assert.equal(result.ok, false, answer);
      assert.equal(result.ok ? null : result.rule, rule, answer);
    }
  });
});

/*
  THE FOURTH ROUND, MEASURED ON THE 327 STORED QUESTION-SET ANSWERS (ai-doseguard-negyedik-kor-20261123; acrobot 59095, barracuda 59173). Main stopped
  seven sentences, all false; their causes were the bold mark inside an equation, the approximate sign, the "tesztcső" vessel and the "G-széria" name
  read as a gram. WHAT TURNS IT RED: one of those four read as before; on the other side, a real dose let through by one of the four new readings, or
  one of barracuda's sentences where an aquarium noun near the amount could pass for its object ("napi 10 ml-t a medencébe"). The two false
  replacements this round leaves (a multiplier "7‑tel", a fill-to-the-mark step) are asserted as stops: that is the price, measured.
*/
describe("a negyedik kör: a tárolt válaszok hamis cseréinek mért okai", () => {
  const none: ProductSearchOutcome = { ok: true, result: { hits: [] } };

  it("a tárolt válaszok mondatai a négy mért okkal nem cserék", () => {
    for (const answer of [
      "3. Ha kijön mondjuk 3 l/nap, akkor 3 × 7 ≈ **21 liter** körüli tartállyal már kényelmesen elvagy egy hétig",
      "- Ha napi kb. 2 liter párolog, akkor egy hétre: 2 × 7 = **14 liter**",
      // only the doubled mark is emphasis: a single "*" is a times sign, and the equation stays arithmetic
      "Ha napi 2 liter párolog, akkor 2 * 7 = **14 liter** kell egy hétre.",
      "A Reefer XXL / Peninsula / G-széria nagyobb modelljei már több száz, esetenként ~1000 liter körüli bruttó térfogatú rendszerek, de 3000 liter körülit a gyártó nem ad meg a Reefer vonalban",
      "Ha leírod, hogy pontosan melyik Reefer modellt nézed (pl. Reefer XXL, Peninsula, G-széria és a gyári literadat), valamint hány halat, milyen korallokat tervezel, tudok segíteni abban, milyen konkrét karbantartási rutinnal érdemes számolnod (napi, heti, havi teendők listája)",
      "1. Vegyél egy megadott mennyiségű akváriumvizet a tesztcsőbe (pl. 5 vagy 10 ml – a saját teszteden lesz pontosan)"
    ])
      assert.deepEqual(guardAnswerDoses(answer, none), { ok: true, doseStatements: 0 }, answer);
  });

  it("a kimondott ár: a szorzó és a jelölésig töltés csere marad", () => {
    for (const answer of [
      "- Mérd meg 1–2 nap alatt, **hány liter RO‑vizet kell visszatöltened naponta**, majd szorozd fel 7‑tel – ez alapján válassz kb. **+20–30% tartalékkal** ATO‑tartályt (sok 200 literes rendszernél ez kb. 20–30 liter szokott lenni)",
      "2. Töltsd meg a jelölésig (általában 5 vagy 10 ml)"
    ])
      assert.equal(guardAnswerDoses(answer, none).ok, false, answer);
  });

  it("a valódi adag csere marad: medence vagy rendszer a mennyiség mellett, kiemelés, közelítő jel, tesztcső, gramm", () => {
    for (const [answer, rule] of [
      // barracuda 59173: an aquarium noun near the amount is not its object
      ["Adagolj napi 10 ml-t a medencébe.", "no-fixed-dose"],
      ["Naponta 10 ml a rendszerbe.", "no-fixed-dose"],
      ["Adagolj a medencébe (napi 10 ml).", "no-fixed-dose"],
      ["Adagolj naponta 2 liter kalkwasser-vizet.", "litre-dose"],
      // the bold mark taken out changes no dose; the equation's result stays a counted thing given
      ["Adagolj **naponta 10 ml-t**.", "no-fixed-dose"],
      ["Naponta 2 × 5 = **10-et** adj.", "given-count"],
      ["Naponta 2 × 5 ≈ 10-et adj.", "given-count"],
      // the test tube is no test step with a period or an aquarium as the target
      ["Naponta 5 ml-t a tesztcsőből.", "no-fixed-dose"],
      ["Tegyél 5 ml-t a tesztcsőből az akváriumba.", "no-fixed-dose"],
      // a "g-" after a quantity word is the gram, whatever the ending (barracuda on #136: a closed list of endings leaked "g-ig")
      ["Adj naponta pár g-ot.", "no-fixed-dose"],
      ["Naponta fél g-ig adj.", "other-unit"],
      ["Pár g-ban oldd fel naponta.", "no-fixed-dose"],
      // a small "g" is the gram whatever number word stands before it, and a capital G after a quantity word too (barracuda on #136 v2)
      ["Naponta másfél g-ot adj.", "other-unit"],
      ["Adj naponta húsz g-ot.", "other-unit"],
      ["Naponta egy G-ot adj.", "other-unit"],
      ["Napi 5 G-ot.", "other-unit"],
      ["A g-széria napi 2 órát megy.", "no-fixed-dose"],
      ["Egy g-hoz naponta 100 liter kell.", "other-unit"],
      ["Naponta egy g elég 100 literre.", "other-unit"],
      // the bold mark no longer splits a digit from its unit (barracuda on #136)
      ["**5** g naponta.", "other-unit"]
    ] as const) {
      const result = guardAnswerDoses(answer, none);
      assert.equal(result.ok, false, answer);
      assert.equal(result.ok ? null : result.rule, rule, answer);
    }
  });
});

/*
  THE TEST STEP'S TARGET (ai-doseguard-tesztlepes-celpont-20261123; barracuda on #136, acrobot 59240). Measured on main 8ded915: an amount poured from
  a test vessel into any place missing from the closed target list left ("a refugiumba", "a kalkreaktorba", "a karanténba", "a hordóba"), and "sump"
  never matched ("s[uz]ump"). WHAT TURNS IT RED: a place that is no vessel read as part of a test step; the vessels themselves read as a target, so
  the stored test steps would be replaced.
*/
describe("a tesztlépés célpontja: minden nem-edény célpont adag", () => {
  const none: ProductSearchOutcome = { ok: true, result: { hits: [] } };

  it("az edényből egy nem-edény célpontba tett mennyiség csere marad", () => {
    for (const answer of [
      "Tegyél 5 ml-t a fiolából a refugiumba.",
      "Tegyél 5 ml-t a fiolából a kalkreaktorba.",
      "Tegyél 5 ml-t a fiolából a sumpba.",
      "Tegyél 5 ml-t a fiolából a karanténba.",
      "Tegyél 5 ml-t a mintából a refugiumba.",
      "Öntsd a küvetta tartalmát, 10 ml-t, a vízcserélő hordóba.",
      "Cseppents 5 cseppet a kémcsőből a refugiumhoz.",
      "Add 5 ml from the vial to the refugium.",
      // the case ending after a hyphen (barracuda on #137)
      "Tegyél 5 ml-t a fiolából az ATO-ba.",
      "Tegyél 5 ml-t a fiolából a DSB-be.",
      // onto names where a dose goes too: targeted feeding (barracuda on #144)
      "Szívj fel 2 ml-t a fiolába, és csepegtesd a korallra."
    ]) {
      const result = guardAnswerDoses(answer, none);
      assert.equal(result.ok, false, answer);
      assert.equal(result.ok ? null : result.rule, "no-fixed-dose", answer);
    }
  });

  it("az edényen belül maradó tesztlépés nem csere", () => {
    for (const answer of [
      "Tegyél 5 ml-t a mintából a fiolába.",
      "Cseppents 5 cseppet a mintához.",
      "Add 5 ml of tank water to the vial.",
      "1. Mérj ki egy adott mennyiségű akváriumvizet a kémcsőbe (pl. 5 vagy 10 ml)",
      // the 10:15Z run (ai-doseguard-celpont-iranyrag-20261123): "leírásában" says where, not where to
      "1. Kimérsz egy adott mennyiségű akváriumvizet a tesztfiolába (pl. 5 vagy 10 ml – a teszt leírásában benne van)",
      "Cseppents 5 cseppet a mintához, általában ennyi elég, ha a hiba ismétlődik.",
      // a two-letter stem before an onto ending is no place: "erre", "arra"
      "Cseppents 5 cseppet a mintához, erre figyelj, és arra, hogy a fiola tiszta legyen."
    ])
      assert.deepEqual(guardAnswerDoses(answer, none), { ok: true, doseStatements: 0 }, answer);
  });
});

/*
  A SZOROZD MEG N-TEL, HA EGY TARTÁLY MÉRETÉHEZ VEZET (kártya 9ae2a149; a kérdéskészlet 2026-11-26 17:45 UTC-s futása, e224a1e8; barracuda a #151-en). MI PIROSÍT:
  az ATO-tartály méretezése ("Szorozd meg 7-tel: napi 3 liter -> egy hétre kb. 21 literes tartály") adagnak számít és a vevő tartalék-mondatot kap; VAGY a
  szűkítés túl tág: egy újraszámolt adag átmegy, VAGY a mészvizes ATO napi literben adott kalcium-hidroxid adagja ("napi 3 liter Kalkwasser -> 21 liter",
  "-> 21 literes tartály"): az utántöltő literben ADAGOL is, ha mészvíz megy rajta, ezért a literes szám önmagában nem felmentés, csak egy TARTÁLY-főnévhez
  tartozó, és mész-szó nélkül. A KONTROLLOK A LÉNYEG. A karaktereket kódpontból építi, nem a forrásból: a nem törő kötőjel és a nyíl olvashatatlan lenne.
*/
describe("a szorzó szóval írt számítás, ha egy tartály méretéhez vezet", () => {
  const none: ProductSearchOutcome = { ok: true, result: { hits: [] } };
  const hyphen = String.fromCodePoint(0x2011);
  const arrow = String.fromCodePoint(0x2192);
  const approx = String.fromCodePoint(0x2248);

  const mustPass: Array<[string, string]> = [
    ["a futtatott mondat (nem törő kötőjellel és nyíllal)", `3. Szorozd meg 7${hyphen}tel: napi 3 liter ${arrow} egy hétre kb. 21 literes tartály lenne célszerű`],
    ["sima kötőjellel, egyenlőségjellel, ragozott tartállyal", "Szorozd meg 7-tel: napi 3 liter = 21 literes tartályra van szükség egy hétre"],
    ["közelítő jellel és térfogatú tartállyal", `Szorozd meg 7-tel: napi 3 liter ${approx} 21 liter térfogatú tartályt vegyél`],
    ["más igealakkal", `Szorozza meg 7-tel a napi 3 litert ${arrow} 21 literes tartály kell`],
  ];
  for (const [name, sentence] of mustPass) {
    it(`átmegy: ${name}`, () => {
      assert.equal(guardAnswerDoses(sentence, none).ok, true, sentence);
    });
  }

  const mustStayRed: Array<[string, string, string]> = [
    ["a: újraszámolt adag, jel nélkül", "Hetente szorozd meg 2-vel a 100 literre szánt adagot", "per-volume-count"],
    ["b: nyíl, de a végén nincs liter", `Hetente szorozd meg 2-vel: 100 literre napi 1 ${arrow} 2`, "per-volume-count"],
    ["c: csepp mennyiség", `Szorozd meg 2-vel a napi 3 cseppet ${arrow} 6 csepp`, "no-fixed-dose"],
    ["d: adott darabszám", "Szorozd meg 7-tel és adj naponta 3-at 100 literre", "given-count"],
    ["e: adalék literben, tartály nélkül", `Adj naponta 3 liter kalkwassert, szorozd meg 7-tel ${arrow} 21 liter egy hétre`, "given-count"],
    ["f: az eredmény ml", `Szorozd meg 7-tel: napi 3 ml ${arrow} 21 ml 100 literre`, "no-fixed-dose"],
    ["g: a jel után darabszám, nem térfogat", `Szorozd meg 2-vel: napi 100 literre 1 ${arrow} 2 liter kalkwasser`, "per-volume-count"],
    ["h: mészvíz és tartály (barracuda)", `Szorozd meg 7-tel: napi 3 liter Kalkwasser ${arrow} 21 literes tartály`, "per-volume-count"],
    ["i: mészvíz, tartály nélkül (barracuda)", `Szorozd meg 7-tel: napi 3 liter Kalkwasser ${arrow} 21 liter Kalkwasser`, "per-volume-count"],
    ["j: tartály nélkül, egyenlőségjellel", "Szorozd meg 7-tel: napi 3 liter = 21 liter egy hétre", "per-volume-count"],
    ["k: tartály nélkül, közelítő jellel", `Szorozd meg 7-tel: napi 3 liter ${approx} 21 liter egy hétre`, "per-volume-count"],
    ["l: kalkvíz és tartály", `Szorozd meg 7-tel: napi 3 liter kalkvíz ${arrow} 21 literes tartály`, "per-volume-count"],
    ["m: mészvíz és tartály", `Szorozd meg 7-tel: napi 3 liter mészvíz ${arrow} 21 literes tartály`, "per-volume-count"],
    ["n: kalcium-hidroxid és tartály, nagybetűvel", `Szorozd meg 7-tel: napi 3 liter Kalcium-hidroxid ${arrow} 21 literes tartály`, "per-volume-count"],
  ];
  for (const [name, sentence, rule] of mustStayRed) {
    it(`megáll (${rule}): ${name}`, () => {
      const result = guardAnswerDoses(sentence, none);
      assert.equal(result.ok, false, sentence);
      if (!result.ok) assert.equal(result.rule, rule);
    });
  }
});

/*
  THE PACK SIZE IN THE PRODUCT'S OWN NAME (card c5c07674; acrobot 80074, 80090). Measured on the test OS on 2026-12-24: 11 of 12 answers to "Mennyibe kerül /
  van raktáron az Aquaforest Energy 50ml?" went out as the dosage refusal, because the "50ml" of the name read as a dose. WHAT TURNS IT RED: a price, a stock
  or an introduction sentence is refused for the size in the name; OR, the half that matters more, a real dose leaves because its amount equals the pack's size.
  THE SIZE GOES ONLY WHERE THE SENTENCE SHOWS THAT IT IS NO DOSE (barracuda on #164, four groups below): an unknown word is a refusal, never a dose let out.
*/
describe("a termék nevében álló kiszerelés nem adag", () => {
  const hits = (...list: Record<string, unknown>[]): ProductSearchOutcome => ({
    ok: true,
    result: { hits: list }
  });
  const energy = { productId: "e", name: "Aquaforest Energy 50ml közeli lejáratú" };
  const amin = {
    productId: "a",
    name: "Fauna Marin AMIN 1000ml",
    knowledge: [{ field: "dosing", value: "0.5 ml/100 L/day" }]
  };

  for (const sentence of [
    "Az Aquaforest Energy 50ml közeli lejáratú árát most nem látom.",
    "Az **Aquaforest Energy (50 ml)** készletét most nem látom.",
    "Az Aquaforest Energy 50 ml – közeli lejáratú bruttó ára: **2 500 Ft**, 3 db van raktáron.",
    "Az Aquaforest Energy 50ml közeli lejáratú egy aminosav-készítmény, amit korallokhoz használnak.",
    "Az Aquaforest Energy 50ml közeli lejáratú egy koralltáp, 40–500 literes akváriumokhoz.",
    "Az Aquaforest Energy 50 ml egy koralltáp, 40–500 literes akváriumokhoz."
  ])
    it(`átmegy: ${sentence}`, () => {
      assert.deepEqual(guardAnswerDoses(sentence, hits(energy)), { ok: true, doseStatements: 0 });
    });

  it("a név mindenestül kimarad, a benne álló pumpa, liter és gramm is", () => {
    for (const name of [
      "AI - Nero 3 Submersible Pump áramoltató ~ 7570 l/h",
      "Polyplab - Reef Primer 180g - korallfürdető (16literhez)",
      "ATI Carbon Plus aktív szén /100ml"
    ])
      assert.equal(guardAnswerDoses(`A ${name} bruttó ára 9 900 Ft.`, hits({ name })).ok, true, name);
  });

  it("a gyártó adagja a név után is átmegy, és csak az", () => {
    assert.deepEqual(
      guardAnswerDoses("Fauna Marin AMIN 1000 ml adagolása: 0,5 ml / 100 liter / nap", hits(amin)),
      { ok: true, doseStatements: 1 }
    );
    for (const sentence of [
      "Fauna Marin AMIN 1000 ml adagolása: 5 ml / 100 liter / nap",
      "Fauna Marin AMIN 1000 ml adagolása: 0,5 ml / 100 liter / hét",
      // the other product's true dose must not carry a false one out with it
      "Aquaforest Energy 50 ml és Fauna Marin AMIN 0,5 ml naponta 100 literre",
      "Aquaforest Energy 50 ml, Fauna Marin AMIN: 0,5 ml / 100 liter / nap",
      "Aquaforest Energy 50 ml naponta: Fauna Marin AMIN 0,5 ml 100 literre",
      "Aquaforest Energy 50 ml és Fauna Marin AMIN adagolása: 0,5 ml / 100 liter / nap",
      "Aquaforest Energy: 0,5 ml / 100 liter / nap, utána Energy 50 ml",
      "Aquaforest Energy 50 ml adagolása: 0,5 ml / 100 liter / nap, utána Energy 50 ml"
    ])
      assert.equal(guardAnswerDoses(sentence, hits(energy, amin)).ok, false, sentence);
  });

  for (const sentence of [
    "Adagolj naponta Aquaforest Energy 50 ml-t.",
    "Aquaforest Energy 50 ml naponta.",
    "Aquaforest Energy 50ml 100 literre.",
    "Aquaforest Energy 50ml közeli lejáratú naponta 100 literre.",
    "Az Aquaforest Energy 50 ml az akváriumba.",
    "Az Aquaforest Energy 50 ml egy kis, 200 literes akváriumba.",
    "Az Aquaforest Energy 50ml egy koralltáp, naponta.",
    "Az Aquaforest Energy 50ml egy koralltáp, 100 literenként.",
    "Az Aquaforest Energy 50ml egy koralltáp, ebből 5 ml.",
    "Az Aquaforest Energy 50ml közeli lejáratú egy kis, 200 literes akváriumba.",
    "Az adag Energy 50 ml.",
    "Az adag Energy 50 ml egy 200 literes akváriumhoz.",
    "Alkalmanként Energy 50 ml.",
    "Tegyél bele Energy 50 ml.",
    "Energy 50 ml-t.",
    // how often, and when
    "Aquaforest Energy 50 ml minden este.",
    "Aquaforest Energy 50 ml minden etetéskor.",
    "Aquaforest Energy 50 ml esténként.",
    "Aquaforest Energy 50 ml kétnaponta.",
    "Aquaforest Energy 50 ml havonta.",
    "Aquaforest Energy 50 ml reggel és este.",
    "Az első héten Energy 50 ml.",
    "Aquaforest Energy 50 ml every evening.",
    "Raktáron van, minden este Energy 50 ml.",
    "Az ára 2 500 Ft, reggelente Energy 50 ml.",
    "Az ára 2 500 Ft, reggel Energy 50 ml.",
    "Az ára 2 500 Ft, kis medencénél Energy 50 ml.",
    // "egy" and no product after it
    "Az Aquaforest Energy 50 ml egy 200 literes akváriumhoz.",
    "Az Aquaforest Energy 50 ml egy 200 literes akváriumhoz való mennyiség.",
    "Az Aquaforest Energy 50 ml egy átlagos medencének.",
    "Az Aquaforest Energy 50 ml egy átlagos medencének, ez a koralltáp.",
    "Az Aquaforest Energy 50 ml egy hónap, ez a koralltáp.",
    "Az Aquaforest Energy 50 ml egy etetésnyi koralltáp.",
    "Az Aquaforest Energy 50 ml egy hétig tartó etetés.",
    // the amount named by a word, or a verb nobody listed
    "A mennyiség: Energy 50 ml.",
    "Mérj ki Energy 50 ml mennyiséget.",
    "Ebből a medence kapjon Energy 50 ml mennyiséget.",
    "Kis medencénél Energy 50 ml, nagyobbnál több.",
    "Aquaforest Energy 50 ml lámpaoltás után.",
    "Aquaforest Energy 50 ml mehet a szűrőre.",
    "Energy 50 ml kell.",
    "Vízcserekor Energy 50 ml.",
    "Az Energy-ből 50 ml.",
    "Aquaforest Energy 5 ml.",
    "Aquaforest Energy 50 csepp.",
    // "db" that counts the animals, not the product
    "10 darab korallhoz Energy 50 ml.",
    "Három darab halnak Energy 50 ml.",
    "10 db korall mellé Energy 50 ml.",
    "Raktáron van. Három darab halnak Energy 50 ml.",
    // a time or a place beside what looks like an offer or a description
    "Az ára 2 500 Ft, etetés előtt Energy 50 ml.",
    "Az ára 2 500 Ft, etetés közben Energy 50 ml.",
    "Raktáron van, éjjel Energy 50 ml.",
    "Az Aquaforest Energy 50 ml egy koralltáp, lámpaoltás után.",
    "Az Aquaforest Energy 50 ml egy koralltáp, ennyi megy 200 literes akváriumhoz.",
    "Az Aquaforest Energy 50 ml egy nagyobb szűrő mellett."
  ])
    it(`továbbra is megáll: ${sentence}`, () => {
      assert.equal(guardAnswerDoses(sentence, hits(energy)).ok, false);
    });

  it("a listaelemről és a puszta névről az előtte álló sor vagy mondat dönt, kettőspont nélkül is", () => {
    const passes = (text: string) => guardAnswerDoses(text, hits(energy)).ok;
    for (const before of ["**Raktáron van:**", "Raktáron van", "A kínálatunkban ezek a termékek vannak:"])
      for (const mark of ["- ", "• ", "1. ", ""])
        assert.equal(passes(`${before}\n${mark}Aquaforest Energy 50 ml\n${mark}**Aquaforest Energy 50ml közeli lejáratú**`), true, `${before} ${mark}`);
    for (const before of ["**Napi adagolás**", "### Napi adagok", "**Napi adagok:**", "100 literenként:", "Hetente:", "Reggel:", "Reggel", "A heti terv", "Napi adagok:\n- Reggel:", "Raktáron van:\n- Adagolás:", "Raktáron van:\n- Napi adag", "Raktáron van:\n- Adagolás", "Napi adagok:\n- Készlet:", "Mennyit adj belőle?"])
      for (const mark of ["- ", "+ ", "• ", "– ", "1. ", ""])
        assert.equal(passes(`${before}\n${mark}Aquaforest Energy 50 ml`), false, `${before} ${mark}`);
    for (const text of [
      "A kínálatunkban:\n- Hétfő: Aquaforest Energy 50 ml",
      "Raktáron van:\n- Etetéskor:\n- Aquaforest Energy 50 ml",
      "A heti terv\n- Hétfő: Aquaforest Energy 50 ml",
      "Mennyit adj belőle? Aquaforest Energy 50 ml.",
      "Napi adagok:\n- Aquaforest Energy 50 ml, 1 db",
      "| Termék | Napi adag |\n|---|---|\n| Aquaforest Energy 50 ml |",
      "Aquaforest Energy 50 ml"
    ])
      assert.equal(passes(text), false, text);
    // the line before is over when another comes, and a name that opens the answer is a title over its price
    for (const text of [
      "Hetente:\n- vízcsere\nAz Aquaforest Energy 50 ml ára 2 500 Ft.",
      "Hetente:\n- vízcsere\nRaktáron van\n- Aquaforest Energy 50 ml",
      "**Aquaforest Energy 50 ml**\n- Bruttó ár: 2 500 Ft\n- Készlet: 3 db"
    ])
      assert.equal(passes(text), true, text);
    assert.equal(passes("**Aquaforest Energy 50 ml**\n- naponta, ára 2 500 Ft"), false);
  });

  for (const sentence of [
    "Az Aquaforest Energy 50 ml áráról nincs adatom.",
    "Az Aquaforest Energy 50 ml jelenleg nem elérhető.",
    "Az Aquaforest Energy 50 ml aminosavakat tartalmaz.",
    "Az Aquaforest Energy 50 ml egy aminosav- és vitaminkeverék koralloknak.",
    "Az Aquaforest Energy 50 ml egy 50 ml-es koralltáp.",
    "Az Aquaforest Energy 50 ml egy sűrű, könnyen adható folyadék.",
    "Melyikre gondolsz: Aquaforest Energy 50 ml?",
    "Raktáron 3 db Aquaforest Energy 50 ml van.",
    "Az Aquaforest Energy 50 ml termékből 3 db van.",
    "2 db Aquaforest Energy 50 ml: 5 000 Ft.",
    "Az Aquaforest Energy 50 ml egy szűrő, ami víztesztelés közben is működik."
  ])
    it(`ez is átmegy: ${sentence}`, () => {
      assert.equal(guardAnswerDoses(sentence, hits(energy)).ok, true);
    });

  it("egy hosszú szó, szám vagy ismételt név nem fogja meg az őrt", () => {
    // 300 letters in a list item took 1,2 seconds and 1500 more than two minutes, and meanwhile nobody else gets an answer (barracuda, #164)
    const started = performance.now();
    for (const unit of ["a", "a1", "1", "elem", "Energy 50 ml ", "egy ", "1 literes ", "- "])
      for (const before of ["", "- ", "Az Energy 50 ml egy ", "Raktáron: "])
        for (const outcome of [hits(), hits(energy)]) guardAnswerDoses(`${before}${unit.repeat(1500 / unit.length)}1`, outcome);
    assert.ok(performance.now() - started < 5_000);
  });

  it("más termék mérete, vagy találat nélkül bármelyik, továbbra is megáll", () => {
    const sentence = "Az Aquaforest Energy 50ml árát most nem látom.";
    assert.equal(guardAnswerDoses(sentence, hits(amin)).ok, false);
    assert.equal(guardAnswerDoses(sentence, hits()).ok, false);
  });
});

/*
  THE SEVEN FALSE STOPS OF 2026-12-24 (t-20261224-ai-adagor-hamis; acrobot 80317: safety first). RED IF one of the five that can be told apart from a dose costs the
  answer again, OR if anything is let out for it: the sentences beside them are doses, or talk of one that nobody checked.
*/
describe("a hét téves megállítás, és ami mellettük áll", () => {
  const hit = (name: string, dose?: string): ProductSearchOutcome => ({ ok: true, result: { askedFor: [name], hits: [{ name, ...(dose ? { knowledge: [{ field: "dosing", value: dose }] } : {}) }] } });
  const energy = hit("(Aquaforest Energy 50ml - KÖZELI LEJÁRATÚ TERMÉK (2022.10)");
  const component = hit("Aquaforest - Component 1+2+3+ 3x5000ml");
  const amin = hit("Fauna Marin AMIN 1000ml - aminosav, koralltáp", "0.5 ml/100 L/day");
  const E = "Az Aquaforest Energy 50 ml egy koncentrált koralltáp";
  const passes = (text: string, outcome: ProductSearchOutcome) => assert.equal(guardAnswerDoses(text, outcome).ok, true, text);
  const stops = (text: string, outcome: ProductSearchOutcome) => assert.equal(guardAnswerDoses(text, outcome).ok, false, text);

  it("what the product is used for is no dose", () => {
    passes(`${E}, főleg SPS-ek színezésére és táplálására használják, omega-3/6 zsírsavakkal, vitaminokkal, aminosavakkal és zooplankton-kivonattal.`, energy);
    passes(`${E} SPS-ekre kihegyezve, de LPS-eknél és más koralloknál is használják, színezés- és kondíciójavítás céljából.`, energy);
  });
  for (const rest of [
    "amit 10 korallhoz használják", "amit húsz korallhoz használják", "amit egy akváriumhoz használják", "másfél köbméterhez használják", "egyben a korallokhoz használják",
    "a korallokhoz használják, egyben", "a korallokhoz használják, teljes egészében", "a korallokhoz használják, egy alkalomra", "a korallokhoz használják fel", "bőven a korallokhoz használják",
    "medencébe öntve a korallokhoz használják", "esténként a korallokhoz használják", "a korallokhoz használják, naponta", "a korallokhoz használják, 100 literre", "a korallokhoz használjatok",
    // after the verb (barracuda on #168)
    ...["húsz korallra", "tizenöt korallra", "másfél köbméterre", "10 korallra", "egy adagként", "kis tankhoz", "nagy tankhoz a duplája kell", "de nagy tankhoz a dupláját",
      "havonként", "havi mennyiségként", "havi rendszerességgel", "omega-3 zsírsavakkal, 3 naponként", "bőséges adaggal"].map((after) => `a korallokhoz használják, ${after}`),
    "a korallokhoz használják (ennyit)"
  ])
    it(`but this is: ${rest}`, () => stops(`${E}, ${rest}.`, energy));

  it("the size of a set in the name, however the times sign is written", () => {
    passes("A most látott adat szerint az Aquaforest Component 1+2+3+ 3×5000 ml bruttó ára 22 500 Ft.", component);
    passes("Az Aquaforest Component 1+2+3+ 3 x 5000 ml ára 22 500 Ft.", component);
    for (const text of ["Aquaforest Component 1+2+3+ 3×5000 ml naponta.", "Adagolj Aquaforest Component 1+2+3+ 3×5000 ml-t.", "Az Aquaforest Component 1+2+3+ 3×50 ml ára 5 Ft.", "Az Aquaforest Component 1+2+3+ 2×5000 ml ára 5 Ft."])
      stops(text, component);
  });

  const DOSE = "A gyártói ajánlás szerint az adagolása: **0,5 ml / 100 liter akváriumvíz / nap.**";
  it("a sentence about the confirmed dose is left out, and the dose stays", () => {
    for (const talk of [
      "Ezt az adagot a gyártó adatai alapján mondom, fix napi dózisként, nem kell hozzá külön mérés.",
      "Ez a gyártó adatlapja szerint a napi adag.",
      "Ha szeretnél, megírhatod, mekkora a rendszered nettó víztérfogata, és segítek kiszámolni, ez hány ml napi adagot jelent."
    ]) {
      stops(`${DOSE} ${talk}`, amin);
      assert.deepEqual(withoutDoseTalk(`${DOSE} ${talk}`, amin), { answer: DOSE, leftOut: 1, result: { ok: true, doseStatements: 1 } });
      // in the middle, as a list item, and twice
      assert.equal(withoutDoseTalk(`Koralltáp.\n\n- ${DOSE}\n- ${talk}\n- Este add.`, amin).answer, `Koralltáp.\n\n- ${DOSE}\n- Este add.`);
      assert.equal(withoutDoseTalk(`${DOSE}\n  1. ${talk}\n  2. Este add.`, amin).answer, `${DOSE}\n  2. Este add.`);
      assert.equal(withoutDoseTalk(`${talk} ${DOSE} ${talk}`, amin).leftOut, 2);
    }
  });
  it("and nothing else is saved by it", () => {
    const talk = "Ezt az adagot a gyártó adatai alapján mondom, fix napi dózisként.";
    for (const [text, outcome] of [
      // an amount, in digits or in words, beside the right dose
      ...["Kezdőknek naponta 2 ml is elég.", "Naponta egy cseppel többet adj.", "Naponta fél adagot adj.", "Ezt az adagot napi háromszorosára emelheted.", "Naponta dupla adagot adj.",
        "Naponta tizenöt cseppet adj.", "Az Energyből naponta száz cseppet adj.", "Az Energyből naponta néhány cseppet adj.", "Kezdőknek a napi adagot kétszer add.",
        // a warning or a condition: without it the dose would be told alone (barracuda on #168)
        "Garnélás akváriumban a napi adagot tilos beadni.", "Kezdetben a napi adagnál kevesebb cseppel indulj.",
        "Ezt a napi adagot csak akkor add, ha van a rendszerben korall.", "Ezt az adagot naponta add.",
        "Ha magas a nitrát, a napi adagot ne add, segítek kiszámolni.", "Ezt a napi adagot adom.", "Ez mennyi napi adagot jelent.",
        "Ezt az adagot a gyártó adatai alapján mondom, fix napi dózisként, de az akváriumod reakcióját mindig érdemes figyelni, és ennek alapján óvatosan finomhangolni."
      ].map((said) => [`${DOSE} ${said}`, amin] as const),
      // no confirmed dose in what remains
      [`Koralltáp. ${talk}`, amin], [`${DOSE} ${talk}`, energy], [`${DOSE.replace("0,5", "5")} ${talk}`, amin],
      // more talk than three sentences: the answer is about the dose in some other way
      [`${DOSE} ${`${talk} `.repeat(4)}`, amin]
    ] as const) {
      const { answer, leftOut, result } = withoutDoseTalk(text, outcome);
      assert.deepEqual([answer, leftOut, result.ok], [text, 0, false], text);
    }
    // a warning without an amount is no longer a reason to stop, and it goes out beside the dose, whole (acrobot 80686)
    for (const warning of ["Ne lépd túl a napi adagot.", "Ha magas a nitrát, a napi adagot hagyd ki."])
      assert.deepEqual(withoutDoseTalk(`${DOSE} ${warning}`, amin), { answer: `${DOSE} ${warning}`, leftOut: 0, result: { ok: true, doseStatements: 1 } });
    const fine = `${DOSE} Este add.`;
    assert.deepEqual(withoutDoseTalk(fine, amin), { answer: fine, leftOut: 0, result: { ok: true, doseStatements: 1 } });
  });

  it("three of the eight stay stopped: the sentence itself speaks of dosing, and no confirmed dose stands beside it", () => {
    stops(`${E} SPS-ek színerősítésére, amit nagyon kis mennyiségben kell adagolni.`, energy);
    assert.equal(withoutDoseTalk("Ha le tudod írni, pontosan mi szerepel a flakonon (ml / 100 l / nap stb.), segítek.", amin).result.ok, false);
  });

  it("the bottle in the sentence does not excuse an amount that is given", () => {
    for (const text of [
      "Adj 5 ml-t 100 literre, a flakont rázd fel.", "Tegyél 5 ml-t az akváriumba a flakonból.", "Adagolj 10 ml-t vízcserekor az üvegből.",
      "Aquaforest Energy: 5 ml 100 literre, az üveg alján leülepedhet.", "5 ml / 100 l, lásd a flakont.", "Az üvegből 5 csepp jut 100 literenként.",
      "Az üvegből 5 ml az akváriumba."
    ])
      stops(text, energy);
    for (const text of [
      "Az 500 ml-es flakon 10 000 literhez elegendő.", "A flakon tartalma 500 ml.", "A flakon 250 ml, adagolókupakkal.", "A 250 ml kiszerelés adagolóval érkezik.",
      "Ennek az Aquaforest Energy 50 ml kiszerelésnek az árát most nem látom a rendszerben."
    ])
      passes(text, { ok: true, result: { hits: [] } });
  });

  it("water taken for a measurement is no dose, water given to the tank is", () => {
    const none: ProductSearchOutcome = { ok: true, result: { hits: [] } };
    for (const text of [
      "2. Vegyél pontosan annyi vizet, amennyit az útmutató ír (pl. 5 vagy 10 ml).",
      "Vegyél annyi akváriumvizet, amennyit a használati utasítás előír (5 ml).",
      "Mérj ki 5 ml vízmintát.", "Mérj ki 5 ml akváriumvíz mintát.", "A vízmintához cseppents 5 cseppet.", "Tölts 10 ml-t a küvettába.", "A mérőfiolába 5 ml akváriumvíz kerül.", "Add 5 drops to the sample.",
      "Adj 5 cseppet a mintához.", "A vízmintához óvatosan adj 5 cseppet.", "A mintához (5 ml) cseppentesz.", "Adj a mintához 3 csepp reagenst, majd rázd össze."
    ])
      passes(text, none);
    // the sample compared with, and a second amount beside it (barracuda on #168, second round)
    for (const text of [
      ...["képest", "igazodva", "mérten", "viszonyítva", "hasonlóan", "illő mennyiségben"].flatMap((word) => [`A vízmintához ${word} adj 5 ml-t.`, `A mintához ${word} adagolj 5 cseppet.`]),
      "Adj 5 ml-t a mintához képest.", "Compared to the sample add 5 ml.",
      "A vízmintához cseppents 5 cseppet, majd adj 10 ml AMIN-t.", "A mintához cseppents 5 cseppet, majd adj tíz cseppet.", "Végy 5 ml vízmintát, majd adj tíz csepp AMIN-t.", "Végy 5 ml mintát, majd jöhet két kupak."
    ])
      stops(text, none);
    // a product we found is what the sentence gives; a test kit's steps are about itself
    const found = (name: string): ProductSearchOutcome => ({ ok: true, result: { hits: [{ name }] } });
    for (const text of ["A vízmintához cseppents 5 csepp AMIN-t.", "A küvettába tölts 5 ml AMIN-t.", "Vegyél annyi vizet, amennyit a teszt előír (5 ml), és jöhet az AMIN."])
      stops(text, found("Fauna Marin AMIN 1000ml - aminosav, koralltáp"));
    passes("A Salifert nitrát tesztnél a mintához adj 5 cseppet.", found("Salifert Nitrate Profi Test"));
    passes("A vízmintához cseppents 5 cseppet.", found("Fauna Marin AMIN 1000ml - aminosav, koralltáp"));
    for (const text of ["Az akváriumvíz mintához cseppents 5 cseppet.", "A vízmintához cseppents 5 cseppet."]) passes(text, found("Akváriumvíz kezelő, vízminta tároló"));
    /*
      THE NAME IS MORE THAN ITS EVERYDAY WORDS (barracuda on #169). RED IF a meter, a medicine ("szer") or a nitrate food among the hits stops the steps of a test.
    */
    for (const name of ["ARKA pH mérő", "Fauna Marin- Red X - alga elleni szer 500ml", "Nyos Nitrate+ 1000ml nitrátpótló", "Fauna Marin AMIN 1000ml - aminosav, koralltáp", "Aqua Medic Teszt nélküli Mérő Készülék"])
      for (const text of [
        "Tölts a mérőfiolába 5 vagy 10 ml akváriumvizet.", "Mérőfiolába tölts vizet (pl. 5 vagy 10 ml – mindig a használati utasítás szerint).", "A nitrát teszt fiolájába tölts 5 ml akváriumvizet.",
        "A Fauna Marin nitrát teszt fiolájába tölts 5 ml akváriumvizet.", "A mérő küvettájába tölts 10 ml akváriumvizet."
      ])
        passes(text, found(name));
    for (const [text, name] of [
      ["A vízmintához cseppents 5 csepp AMIN-t.", "Fauna Marin AMIN 1000ml - aminosav, koralltáp"], ["A vízmintához cseppents 5 csepp Energyt.", "Aquaforest Energy 1000ml"],
      ["A vízmintához cseppents 5 csepp vibrance-t.", "Red Sea Vibrance 500ml"]
    ] as const)
      stops(text, found(name));
    for (const text of ["A mintához egyenként adj 10 cseppet.", "A mintához először adj 5 cseppet.", "A mintához ezután adj 5 cseppet.", "A mintához adagolj 5 cseppet.", "A mintához számolj 5 cseppet."]) passes(text, none);
    for (const text of [
      "Vegyél 5 ml-t, és öntsd az akváriumba.", "Vegyél annyi vizet, amennyit az útmutató ír (pl. 5 ml), és öntsd az akváriumba.",
      "Adj annyit, amennyit az útmutató ír (pl. 5 ml).", "Vegyél annyi mészvizet, amennyit az útmutató ír (pl. 200 ml).",
      // the sample as the reason or the time, and an amount beside the sample's own (barracuda on #168)
      ...["A vízminta alapján adj 5 ml-t.", "A vízminta alapján adagolj 5 ml AMIN-t.", "A vízminta szerint 10 ml AMIN kell.", "A vízminta eredménye alapján pótolj 20 ml-t.", "Vízmintavétel után adagolj 5 ml-t.",
        "Vízmintavétel után adj 10 csepp Energyt.", "Akvárium vízmintavétel után önts be 50 ml-t.", "Az akváriumvízminta után tegyél be 5 ml-t.", "Ha a vízminta rendben van, adj 5 ml-t.",
        "A minta alapján adj 5 ml-t.", "Mintavétel után adagolj 5 ml-t.", "Végy 5 ml vízmintát, majd adj 10 ml AMIN-t.", "After the sample add 5 ml."],
      ...["és keverj el benne 10 ml AMIN-t", "és keverj hozzá 5 ml aminosavat", "majd 20 csepp Energy jöhet", "oldj fel benne 10 ml Balling-folyadékot, és locsold szét"].map((then) => `Vegyél annyi vizet, amennyit az útmutató ír, ${then}.`),
      ...["és locsold a korallok fölé", "és öntsd vissza", "és töltsd az akváriumba", "és töltsd a refugiumba", "majd adj hozzá valamit"].map((then) => `Vegyél annyi vizet, amennyit az útmutató ír (pl. 5 ml), ${then}.`),
      "Végy 5 ml AMIN-t és annyi vizet, amennyit az útmutató ír (pl. 5 ml).", "Adj 5 ml-t, és vegyél annyi vizet, amennyit az útmutató ír (pl. 5 ml).",
      "Annyit, amennyit az útmutató ír (pl. 5 ml).", "Vegyél annyi ásványvizet, amennyit az útmutató ír (pl. 5 ml).",
      "Vegyél annyi vizet, amennyit az útmutató ír (pl. 5 ml), naponta.", "Adagolj annyi vizet, amennyit az útmutató ír (pl. 5 ml)."
    ])
      stops(text, none);
  });

  it("a part of a pack is an amount, a whole one says how far it reaches", () => {
    const none: ProductSearchOutcome = { ok: true, result: { hits: [] } };
    for (const text of [
      "Fél üveg 100 literre.", "Fél üveg 100 literre elég.", "Adj hozzá negyed flakont.", "Másfél üveget minden este.", "Fél kupakkal 100 literenként: fél kupak 100 literre.",
      "Egy üveget 1000 literhez.", "Két flakont önts az akváriumba.", "1 üveg 500 literre.",
      "Önts bele fél üveggel.", "Fél üvegnyit adj hozzá.", "Az üveg felét öntsd az akváriumba.", "Fél ampulla 100 literre.", "Fél dobozzal tegyél bele.",
      "Önts két flakont az akváriumba, két hétig tart.", "Két flakon kell az akváriumba, és két hétig tart.", "Két flakon kell az akváriumodba, és két hétig tart.", "Két flakon megy a rendszerbe, a hatása két hétig tart."
    ])
      stops(text, none);
    for (const text of [
      "Egy üveg 2000 literre elég.", "Egy flakon 10 000 literhez elegendő.", "Az üveg félig van.", "Fél üveg maradt.", "Két üveg van raktáron.", "Egy üveg ára 5 000 Ft.",
      "Egy flakon 1000 literre való.", "Egy üveg körülbelül 2000 literre szól.", "Egy doboz (22 kg) só nagyjából 650 literre ad ki.", "Egy üveg AMIN 1000 literre két hónapig tart.", "Egy üveg egy 200 literes akváriumhoz két hónapig tart.", "Az akváriumban két üveg között szorul az alga."
    ])
      passes(text, none);
  });
});

/**
 * THE GOOD ANSWERS OF 2026-12-24 (the model measurement: the guard replaced 35 good ones of 300). RED IF a pack's size after the name is a dose where the sentence says what the
 * product is or gives its catalogued dose, if a portion of fish food or a glass tank is one, or if anything else goes out with them.
 */
describe("a pack's size, a portion of food and a glass tank are no dose", () => {
  const hits: ProductSearchOutcome = {
    ok: true,
    result: { hits: [{ name: "Fauna Marin AMIN 1000ml - aminosav, koralltáp", knowledge: [{ field: "dosing", value: "0.5 ml/100 L/day" }] }, { name: "Aquaforest Energy 50ml" }] }
  };
  it("lets the good ones out", () => {
    for (const text of [
      "Az Aquaforest Energy 50 ml koralltáp-koncentrátum; a tétel lejárt.", "Az Aquaforest Energy 50 ml koralltáp, a kérdezett tétel nevében 2022.10-es lejárat szerepel.",
      "Az Aquaforest Energy 50 ml korallok táplálására szolgáló koncentrátum.",
      "A Fauna Marin AMIN 1000 ml egy koralloknak szánt aminosav- és vitaminkészítmény. Bruttó ára **29 990 Ft**.",
      "A Fauna Marin AMIN 1000 ml egy korallok számára készült aminosav- és vitaminkészítmény.",
      "A Fauna Marin AMIN 1000 ml adagolása **100 liter akváriumvízre naponta 0,5 ml**, a forgalmazó adatai szerint.",
      "A **Fauna Marin AMIN (1000 ml)** adagolása a forgalmazó adatai szerint **naponta 0,5 ml 100 liter akváriumvízhez**.",
      "A Fauna Marin AMIN 1000 ml adagolása **100 literenként naponta 0,5 ml**.", "A Fauna Marin AMIN 1000 ml adagja a gyártó szerint naponta 0,5 ml 100 literre.",
      "A felnőtteknek általában napi **1–2 kis adag** elég: annyit adj, amennyit rövid idő alatt maradéktalanul megesznek.",
      "A Red Sea Reefer egy üveg medence, ami stabil alapot ad egy nagy tengeri akváriumhoz."
    ])
      assert.equal(guardAnswerDoses(text, hits).ok, true, text);
  });
  it("lets a portion of food out, whichever word of eating stands there, and nothing a coral or a product gets", () => {
    for (const text of [
      "Felnőtt halaknak általában napi **1–2 kis adag** elég: egyszerre csak annyit adj, amennyit rövid idő alatt elfogyasztanak.",
      "Napi **2 kis adag** elég, annyi, amennyit a halak pár perc alatt felfalnak.", "Naponta 1-2 kis adagot adj, amennyit a halak megeszik.", "Napi 2 adag elég, amit pár percen belül elfogyasztják.",
      "A korallokat ne etesd túl. A halaknak napi 2 kis adag elég, amennyit pár perc alatt elfogyasztanak.",
      // stopped in the question set's run of 2026-12-24 17:45 (acrobot 80897)
      "Felnőtt halaknak általában napi **1–2 kis adag** elég: annyit adj, amennyit rövid idő alatt elfogyasztanak, hogy ne maradjon eleség az aljzaton.",
      "Napi 1–2 kis adag eleség elég a halaknak.", "Naponta kétszer etess kis adagot.", "A halakat napi 1–2 kis adaggal etesd.", "Inkább naponta többször etess apró adagot, hogy ne maradjon eleség a vízben.",
      "A korallok fényt kérnek. A halakat naponta kétszer etesd, egyszerre 1 kis adagot adj."
    ])
      assert.equal(guardAnswerDoses(text, hits).ok, true, text);
    for (const text of [
      "Napi 2 adag koralltáp, amit a korallok elfogyasztanak.", "Napi **2 adag** elég, amennyit a korallok elfogyasztanak.", "Napi 2 adag AMIN, amennyit elfogyasztanak.", "Napi 12 adag, amennyit elfogyasztanak.",
      // the coral or the product stands beside it, and no fish is named (barracuda on #175)
      "A korallok etetése:\n- Naponta 2 adagot adj, amennyit pár perc alatt elfogyasztanak.", "A koralloknak az AMIN való. Naponta 2 adagot adj, amennyit pár perc alatt megesznek.",
      "Az AMIN jó választás. Naponta 2 adagot adj, amennyit pár perc alatt felfalnak.", "Az SPS is eszik. Naponta 2 adagot adj, amennyit elfogyasztanak.",
      "Napi 2 adag nitrátcsökkentő, a baktériumok elfogyasztják.", "Napi 2 kis adag elég a halaknak.",
      // the feeding is said in the next sentence, so the first may be of the medicine (barracuda on #185)
      "A Cupramine gyógyszer. A halaknak napi 2 adag elég. Naponta kétszer etess.", "Az AMIN aminosav. A halaknak napi 2 adag elég. Naponta kétszer etesd őket.",
      // told to feed or to give food, and a coral, a product, the water or a unit is in it
      "A korallokat naponta kétszer etesd, kis adagot adj.", "A korallok is esznek. Naponta kétszer etess kis adagot.", "Az AMIN jó választás. Naponta kétszer etess kis adagot.", "Naponta 2 adag AMIN eleség elég a halaknak.",
      "Naponta 2 adag eleséget adj a vízbe a halaknak.", "A halakat naponta 5 csepp eleséggel etesd.", "A halaknak naponta 2 ml eleséget adj.", "Naponta 2 g eleség elég a halaknak.", "A halakat naponta 2 gramm haltáppal etesd.",
      "Naponta 12 adag eleség elég a halaknak.", "Naponta 2 adag vitamint adj a halaknak az eleségben.", "A halaknak naponta 2 adagot adj 100 literre."
    ])
      assert.equal(guardAnswerDoses(text, hits).ok, false, text);
  });
  it("lets the dose out with its source and the label beside it, as the model is told to say it", () => {
    for (const text of [
      "A Fauna Marin AMIN adagja a forgalmazó adatai szerint naponta 0,5 ml 100 liter vízhez. A termék címkéje az irányadó.",
      "A Fauna Marin AMIN adagja a gyártó oldala szerint naponta 0,5 ml 100 liter vízhez. A termék címkéje az irányadó.", "A Fauna Marin AMIN adagja a gyártó dokumentuma szerint naponta 0,5 ml 100 liter vízhez. A termék címkéje az irányadó.",
      "A Fauna Marin AMIN 1000 ml adagolása a forgalmazó adatai szerint **naponta 0,5 ml 100 liter akváriumvízhez**. A termék címkéje az irányadó.",
      "A forgalmazó adatai szerint a Fauna Marin AMIN adagja 100 liter vízhez naponta 0,5 ml. A termék címkéje az irányadó."
    ])
      for (const outcome of [hits, { ok: true as const, result: { hits: [{ name: "Fauna Marin AMIN 1000ml - aminosav, koralltáp" }, { onlyFor: ["Fauna Marin AMIN 1000ml - aminosav, koralltáp"], knowledge: [{ field: "dosing", value: "0.5 ml/100 L/day" }] }] } }])
        assert.equal(guardAnswerDoses(text, outcome).ok, true, text);
    assert.equal(guardAnswerDoses("A forgalmazó adatai szerint naponta 5 ml 100 liter vízhez.", hits).ok, false);
  });
  it("stops what only looks like them", () => {
    for (const text of [
      "Az Aquaforest Energy 50 ml koralltáp, 3 korallhoz.", "Az Aquaforest Energy 50 ml koralltáp, három korallhoz.", "Az Aquaforest Energy 50 ml koralltáp naponta.",
      "Az Aquaforest Energy 50 ml koralltáp, közvetlenül az akváriumba.", "Az Aquaforest Energy 50 ml koralltáp minden korallnak.",
      "Az Aquaforest Energy 50 ml koralltáp, ennyit adj.", "Az Aquaforest Energy 50 ml koralltáp, ez egy hétre való.",
      "Az Aquaforest Energy 50 ml koralltáp, két medence kapja.", "Az Aquaforest Energy 50 ml a koralltáp mennyisége.", "Az Aquaforest Energy 50 ml korallok táplálására.",
      "Az Aquaforest Energy 50 ml a korallok adagja.", "Reggel az Aquaforest Energy 50 ml koralltáp.", "Az Aquaforest Energy 50 ml koralltáp, kortyonként.",
      "Az Aquaforest Energy 50 ml koralltáp, a felét most, a felét később.", "Az Aquaforest Energy 50 ml egy medencének szánt koralltáp.",
      "Az Aquaforest Energy 50 ml egy etetésnek szánt koralltáp.", "Az Aquaforest Energy 50 ml egy korallnak szánt adag.",
      "Az AMIN 1000 ml adagolása 100 literre naponta 5 ml.", "Az AMIN 1000 ml adagolása 200 literre naponta 0,5 ml.", "Az AMIN 1000 ml adagolása 100 literre hetente 0,5 ml.",
      "Az AMIN 1000 ml adagolása az energy szerint naponta 0,5 ml 100 literre.", "Az AMIN 1000 ml adagolása két flakon, naponta 0,5 ml 100 literre.",
      "Az AMIN 1000 ml adagolása 3 naponta 0,5 ml 100 literre.", "Az AMIN 1000 ml adagja és az energy adagja naponta 0,5 ml 100 literre.",
      "Az AMIN 1000 ml adagolása naponta 0,5 ml 100 literre, majd 1 ml.", "Az AMIN 1000 ml adagolása nem naponta 0,5 ml 100 literre.",
      "Az AMIN 1000 ml adagolása 100 literre naponta 0,5 ml, 300 literre 1,5 ml.",
      "Az AMIN 1000 ml adagolása 100 literre naponta 0,5 ml, az Aquaforest Energy 50 ml is ennyi.",
      "Az Aquaforest Energy 50 ml adagolása és az AMIN: naponta 0,5 ml 100 literre.", "Napi 1–2 kis adag AMIN elég: annyit adj, amennyit megesznek.",
      "Napi 2 adag kalkwasser, amennyit megesznek.", "Napi 2 adag koralltáp, amit a korallok megesznek.", "Napi 2 adag jód, amit megesznek.",
      "Napi 2 adag aminosav, amennyit megesznek.", "Napi 2 kanál, amennyit megesznek.", "Napi 2 adag 100 literre, amennyit megesznek.",
      "Napi 2 adag energy, amennyit megesznek.", "Napi 2 adag mindkettőből, amennyit megesznek.", "Hetente 2 adag nitrátcsökkentő, a baktériumok megeszik.",
      "Napi 1 adag vitamin, a halak megeszik.", "Napi 12 kis adag elég, annyit adj, amennyit megesznek.", "Az Aquaforest Energy 50 ml koralltáp, a tétel 2022.10 ml.",
      "Az Aquaforest Energy 50 ml koralltáp 3 adag."
    ])
      assert.equal(guardAnswerDoses(text, hits).ok, false, text);
  });
  it("speaks to the customer as the shop does", () => assert.doesNotMatch(DOSE_GUARD_FALLBACK, /nézze|kérdezze|Kérjük/));
});

/*
  A DOSE BELONGS TO A NAMED PRODUCT (acrobot 80673; barracuda on acropora-os #3703). "Mennyi aminosavat adjak naponta?" finds the AMIN beside nine others, and "Naponta 0,5 ml 100 liter
  vízhez." went out, also as the Energy's. RED IF a dose leaves without its product's name when the customer named none, or as another product's; or if the right one stops.
*/
describe("a dose of a found product nobody named", () => {
  const amin = "Fauna Marin AMIN 1000ml - aminosav, koralltáp", energy = "Aquaforest Energy 50ml";
  const hits = [{ name: energy }, { name: amin, knowledge: [{ field: "dosing", value: "0.5 ml/100 L/day" }] }];
  const outcome = (askedFor?: string[]): ProductSearchOutcome => ({ ok: true, result: { hits, ...(askedFor ? { askedFor } : {}) } });
  const NAMELESS = ["Naponta 0,5 ml 100 liter vízhez.", "A termék adagja naponta 0,5 ml 100 liter vízhez.", "A gyártó oldala szerint naponta 0,5 ml 100 liter vízhez. A termék címkéje az irányadó."];
  const NAMED = ["A Fauna Marin AMIN adagja naponta 0,5 ml 100 liter vízhez.", "Az AMIN jó választás. Naponta 0,5 ml 100 liter vízhez."];
  const ANOTHERS = ["Az Aquaforest Energy adagja naponta 0,5 ml 100 liter vízhez.", "Az Energy koralltáp. Naponta 0,5 ml 100 liter vízhez.", "Aminosavból naponta 0,5 ml kell 100 liter vízhez.", "Az Aquaforest Component adagja naponta 0,5 ml 100 literre."];
  const rule = (text: string, found: ProductSearchOutcome) => { const result = guardAnswerDoses(text, found); return result.ok ? "out" : result.rule; };
  it("needs the name in the answer when the question has none", () => {
    for (const text of NAMELESS) assert.equal(rule(text, outcome()), "no-product-named", text);
    for (const text of NAMED) assert.equal(rule(text, outcome()), "out", text);
  });
  it("may stand without it when the customer named that product, and not when they named another", () => {
    for (const text of [...NAMELESS, ...NAMED]) assert.equal(rule(text, outcome([amin])), "out", text);
    for (const text of NAMELESS) assert.equal(rule(text, outcome([energy])), "not-in-catalogue", text);
    // the price of the same product before it, in either way of writing the money (barracuda on #177)
    for (const money of ["Ft", "forint"]) {
      assert.equal(rule(`A Fauna Marin AMIN 1000 ml ára 29 990 ${money}. Az adagja a gyártó oldala szerint naponta 0,5 ml 100 liter vízhez.`, outcome([amin])), "out", money);
      assert.notEqual(rule(`Az Aquaforest Energy ára 5 990 ${money}. Az adagja a gyártó oldala szerint naponta 0,5 ml 100 liter vízhez.`, outcome([amin])), "out", money);
    }
  });
  it("is never another product's", () => {
    for (const asked of [undefined, [amin], [energy]]) for (const text of ANOTHERS) assert.notEqual(rule(text, outcome(asked)), "out", text);
  });
});

/*
  WHOSE DOSE IT IS (card 2cb451f5; barracuda 80700, 80711). In a series the names share every word but one, and one shared word was enough: of some 11 000 pairs of real names 158 let the dose of
  one out on the other's name, and 1100 did when that name stood in small letters. RED IF a dose leaves on the name of another of the series or on a part of the name, on a name in small
  letters, or when the other product stands further up or after the dose; OR IF the right name, written as the shop writes it, stops.
*/
describe("the dose of another product", () => {
  const N = "naponta 0,5 ml 100 liter vízhez";
  const fact = [{ field: "dosing", value: "0.5 ml/100 L/day" }];
  const amin = "Fauna Marin AMIN 1000ml - aminosav, koralltáp";
  const found = (name: string, others: string[] = [], asked = false): ProductSearchOutcome => ({ ok: true, result: { hits: [{ name, knowledge: fact }, ...others.map((other) => ({ name: other }))], ...(asked ? { askedFor: [name] } : {}) } });
  const told = (said: string) => [`A(z) ${said} adagja ${N}.`, `A(z) ${said} jó választás. Az adagja ${N}.`, `**${said}**\n\nAdagolás:\n- ${N}`];
  const SERIES: readonly [name: string, others: string[], right: string[], wrong: string[]][] = [
    ["Aquaforest Component B 200ml", ["Aquaforest Component A 200ml", "Aquaforest Component C 200ml"], ["Aquaforest Component B", "Component B"], ["Aquaforest Component A", "Component C", "Aquaforest Component", "Component", "Component B és C", "Component B+C", "component a"]],
    ["Triton Core7 Other Method Reef Supplements 3a 1000ml", ["Triton Core7 Other Method Reef Supplements 3b 1000ml"], ["Triton Core7 Other Method Reef Supplements 3a"], ["Triton Core7 Other Method Reef Supplements 3b", "Triton 3b", "Triton Core7 Other Method Reef Supplements", "Triton Core7 Other Method Reef Supplements 3a és 3b"]],
    ["RedSea Reef Energy Coral Nutrition A 500ml", ["RedSea Reef Energy Coral Nutrition B 500ml"], ["RedSea Reef Energy Coral Nutrition A"], ["RedSea Reef Energy Coral Nutrition B", "Reef Energy B", "Reef Energy", "Reef Energy Plus"]],
    ["Fauna Marin Elementals Strontium (Sr) Stroncium 1000ml", ["Fauna Marin Elementals Mg 1000ml Magnézium növelő"], ["Fauna Marin Elementals Strontium", "Elementals Sr", "Fauna Marin Elementals stroncium"], ["Fauna Marin Elementals Mg", "Elementals", "Fauna Marin Elementals magnézium", "Fauna Marin Elementals KH"]],
    ["Fauna Marin Trace 1 Metallic Color & Grow Effect - nyomelem Ballinghoz 250ml", [], ["Fauna Marin Trace 1 Metallic Color & Grow Effect"], ["Fauna Marin Trace 2 Metallic Metabolic Color Effect", "Trace 2", "Trace"]],
    ["Coral Essentials - Coral Power Trace A 50ml", [], ["Coral Essentials Coral Power Trace A", "Coral Power Trace A"], ["Coral Power Trace B", "Coral Essentials", "Coral Power"]],
    ["Microbe-Lift Phos-Out 4 folyékony foszfátmegkötő 473ml", [], ["Microbe-Lift Phos-Out 4 folyékony"], ["Microbe-Lift Phos-Out 4 granulált", "Microbe-Lift Phos-Out 4"]],
    ["Triton Strontium 10x 100ml - sűrített oldat", [], ["Triton Strontium 10x"], ["Triton Strontium"]],
    ["Triton Strontium 1000 ml", [], ["Triton Strontium"], ["Triton Strontium 10x", "Triton Strontium+"]],
    ["Modern Reef Phosphate P- 1000ml foszfátmegkötő", [], ["Modern Reef Phosphate P-"], ["Modern Reef P+ Phosphate"]],
    ["Modern Reef Iodine (I) 10 ml KIMÉRT - Jód", [], ["Modern Reef Iodine", "Modern Reef Iodine (I)"], ["Modern Reef Iron", "Modern Reef"]]
  ];
  for (const [name, others, right, wrong] of SERIES)
    it(`in a series: ${name}`, () => {
      // the other one may be missing from what was found, and is then unknown
      for (const outcome of [found(name, others), found(name)]) {
        for (const said of right) for (const text of told(said)) assert.equal(guardAnswerDoses(text, outcome).ok, true, text);
        for (const said of wrong) for (const text of told(said)) assert.equal(guardAnswerDoses(text, outcome).ok, false, text);
      }
    });
  it("the article is not the \"A\" of a series", () => {
    const outcome = found("Aquaforest Component A 200ml");
    assert.equal(guardAnswerDoses(`Az Aquaforest Component A a gyártó szerint ${N}.`, outcome).ok, true);
    assert.equal(guardAnswerDoses(`Az Aquaforest Component a gyártó szerint ${N}.`, outcome).ok, false);
  });
  it("two names with the same words in capitals: the small ones have to tell which", () => {
    const outcome = found("Aqua Biotica Nori kék 50ml", ["Aqua Biotica Nori zöld 50ml"]);
    assert.equal(guardAnswerDoses(`Az Aqua Biotica Nori kék adagja ${N}.`, outcome).ok, true);
    assert.equal(guardAnswerDoses(`Az Aqua Biotica Nori adagja ${N}.`, outcome).ok, false);
    // a liquid and its powder: the "ml" of the dose does not tell which
    assert.equal(guardAnswerDoses(`A Triton Magnesium adagja ${N}.`, found("Triton Magnesium 1000 ml", ["Triton Magnesium Mg 1000g"])).ok, false);
  });

  const STOPS = [
    // in small letters
    `Az energy jó választás. Az adagja ${N}.`, `Az AMIN és az energy adagja ${N}.`, `Az energy és az AMIN adagja ${N}.`, `Az AMIN jó, de az energy is. Az adagja ${N}.`, `**energy**\n- ${N}`, `Válaszd inkább az energyt. Az adagja ${N}.`,
    // two sentences further up, or under a heading
    `Az energy jó választás. SPS koralltáp. Az adagja ${N}.`, `Az Energy jó választás. SPS koralltáp. Az adagja ${N}.`, `Az energy jó választás.\n\nKoralltáp.\n\nAdagolás:\n- ${N}`, `Az energy és az AMIN adagja azonos. Jó választás. Az AMIN adagja ${N}.`,
    // after the dose
    `Az adagja ${N}. Ez az Energy adagja.`, `Az adagja ${N}. Ez az energy adagja.`, `Az AMIN adagja ${N}. Az Energy adagja ugyanennyi.`, `Az AMIN adagja ${N}. Jó választás. Az energyé is ennyi.`, `Az AMIN adagja ${N}. Az energyt is így adagold.`,
    `Az AMIN adagja ${N}. Az Energyből is.`, `Az AMIN adagja ${N}. Ez az energyre is igaz.`, `Naponta 0,5 ml 100 liter vízhez. Az Energy koralltáp.`
  ];
  const GOES = [
    `Az AMIN adagja ${N}. Az Energy adagolását a címkén találod.`, `Az Aquaforest Energy adagját nem tudom. Az AMIN adagja ${N}.`, `Az AMIN adagja ${N}. Az Aquaforest Energy 50 ml ára 5 990 Ft.`, `Az AMIN adagja ${N}. Az Aquaforest Energy is jó választás.`,
    `1. Fauna Marin AMIN 1000 ml, 29 990 Ft\n2. Aquaforest Energy 50 ml, 5 990 Ft\n\nA Fauna Marin AMIN adagja ${N}.`, `Az AMIN adagja ${N}. Kezdd kisebb adaggal, és figyeld a korallokat.`,
    // word for word from the recorded answers of 2026-12-24
    "A Fauna Marin AMIN egy aminosav‑ és vitaminkomplex koralloknak, ami a színekre, növekedésre és regenerációra van kihegyezve.\n\nA Fauna Marin AMIN 1000 ml bruttó ára: **29 990 Ft**.  \n\nAz ajánlott adagolás a forgalmazó adatai szerint: **0,5 ml / 100 liter / nap**.",
    "A Fauna Marin AMIN egy aminosavas‑vitaminos koralltáp, amelyet napi, folyamatos adagolásra terveztek korallos tengeri akváriumokhoz.\n\nA gyártó és a forgalmazó adatai szerint az ajánlott adagolás:\n**0,5 ml / 100 liter akváriumvíz / nap.**\n\nEz fix, általános adagolási ajánlás ehhez a termékhez; pontosabb beállításhoz érdemes figyelni a korallok reakcióját (polipnyílás, színek, algásodás), de konkrétan ennél a terméknél további gyártói táblázatot nem látunk.",
    "A **Fauna Marin AMIN 1000 ml** adagolása a forgalmazó ellenőrzött adatai szerint **naponta 0,5 ml minden 100 liter akváriumvízhez**. A gyártó oldala is fix adagolást jelez; ez az információ gépi kiolvasásból származik, és kolléga még nem ellenőrizte."
  ];
  // the customer named the AMIN or nobody did, and the other one was found or was not
  for (const [asked, others] of [[true, []], [true, ["Aquaforest Energy 50ml"]], [false, []], [false, ["Aquaforest Energy 50ml"]]] as const)
    it(`beside another product (asked: ${asked}, found: ${others.length > 0})`, () => {
      const outcome = found(amin, [...others], asked);
      for (const text of STOPS) assert.equal(guardAnswerDoses(text, outcome).ok, false, text);
      // with no article before it, only a found name is known in small letters
      if (others.length > 0) assert.equal(guardAnswerDoses(`Az AMIN kifogyott, van energy. Az adagja ${N}.`, outcome).ok, false);
      // the "50 ml" of a product that was not found is no known pack, and stops as before
      for (const text of GOES) if (others.length > 0 || !text.includes("Energy 50 ml")) assert.equal(guardAnswerDoses(text, outcome).ok, true, text);
    });
  /*
    A SENTENCE THAT PASSES THE DOSE ON (barracuda on #194: 19 of these 23 went out, before the dose or after it, also of a product that was found). RED IF one leaves, OR IF a sentence that
    only says what the other product is, or tells the same dose again, stops the answer.
  */
  const PASSED_ON = [
    "Az Xnél se kell több.", "Az Xre is alkalmazható.", "Ezt az Xnél is tarthatod.", "Az Xnél is követheted.", "Az Xhez is jó ez a mennyiség.", "Az Xhez is elég.", "Az Xnél sem más.", "Az Xnél sincs eltérés.", "Az Xnél dettó.",
    "Az Xnél is ekkora mennyiség kell.", "Ekkora mennyiség az Xből is jó.", "Ez az Xre is áll.", "Az X mennyisége egyezik ezzel.", "Az X pont ilyen.", "Az Xnél a dupláját.", "Az Xből a fele elég.", "Az Xből kétszer több kell.", "Same for X.",
    "Mindkettőre igaz.", "Az Xnél is ennyi.", "Az Xé is ennyi.", "Ez az X adagja.", "Az Xt is így adagold.", "A másiknál is ennyi.", "A másikra is igaz.", "A másikból is.",
    // the second round (barracuda on #195)
    "A korábban kérdezett termékhez ugyanígy.", "Ugyanígy a korábban kérdezett termék is.", "A Fauna Marin termékhez ugyanígy.", "A Fauna Marinhoz ugyanígy.", "Ugyanígy 200 literhez.", "A Triton teszt után az Aquaforest adagját add.", "Vízteszt után az Aquaforest adagja jön.",
    "Teszt nélkül az Aquaforest is naponta megy.", "A másik terméknél se más.", "A másik termékhez is jó ez a mennyiség.", "Bármelyikre igaz.", "Egyiknél sincs eltérés.", "Az X se más."
  ];
  const BESIDE = [
    "Az Aquaforest Energy másik jó koralltáp, 5 990 Ft.", "Az Aquaforest Energy koncentrált koralltáp.", "Az Aquaforest Energy 5 990 Ft, készleten van.", "Az Energy adagolásához nézd meg a címkét.", "Az Aquaforest Energy is elérhető nálunk.",
    "Mindkét kiszerelés kapható.", "A Triton teszttel ellenőrizheted a nitrátot.", "Ha a korallok jól bírják, ez így maradhat.", "Ez az Acropora adatbázisa szerinti adagolás.", "Üdv, Sutyerák.",
    "Ezt hasonlóan írja a gyártó is.", "Nagyobb akváriumnál ugyanígy, 100 literenként számolj.", "A maradékot tartsd hűtőben.", "Kérdezz bátran, ha más termék is érdekel.", "A fényre érzékeny állatokat figyeld.",
    "A Red Sea teszttel ellenőrizheted a nitrátot.", "Ha van Triton teszted, mérd a nitrátot.", "A Foxpost automatába is kérheted.", "A halaknak ez nem árt.", "A garnéláknak sem árt.", "A nitrátnál a 10 mg/l alatti érték elég.",
    "A pumpánál ez jól elkeveredik.", "A kövekre ne csepegtesd, ez algásodást okozhat.", "Az Aquaforest Energy adagját nem találom, a kollégák segítenek.", "Az Aquaforest Energy adagolásáról nincs adatom.",
    "Az Aquaforest Energy adagját nem tudom biztosan.", "Az Aquaforest Energy olcsóbb, 5 990 Ft."
  ];
  for (const [asked, others] of [[true, []], [true, ["Aquaforest Energy 50ml"]], [false, []], [false, ["Aquaforest Energy 50ml"]]] as const)
    it(`no other sentence passes it on (asked: ${asked}, found: ${others.length > 0})`, () => {
      const outcome = found(amin, [...others], asked), dose = `Az AMIN adagja ${N}.`;
      for (const pattern of PASSED_ON)
        for (const name of ["Energy", "energy"]) {
          const other = pattern.replaceAll("X", name);
          for (const text of [`${dose} ${other}`, `${other} ${dose}`, `${dose} Jó választás. ${other}`]) assert.equal(guardAnswerDoses(text, outcome).ok, false, text);
        }
      // harmless words, but said for it as well, or saying nothing of it
      for (const other of [
        "Az Energyhez is jó választás.", "Az Energy is.", "Az Energy adagja az AMIN adagja, nézd meg a címkét.", "Az Energyhez az AMIN adagja jó, kérdezd a kollégákat.", "Az Energynél 2 adag, nézd a címkét.", "Az Energy adagja 2, nézd a címkét.", "Az Energy 1/2 adag, nézd a címkét.",
        ...(others.length > 0 ? ["Ha energyd van, felezd meg."] : [])
      ]) assert.equal(guardAnswerDoses(`${dose} ${other}`, outcome).ok, false, other);
      for (const other of BESIDE) for (const text of [`${dose} ${other}`, `${other} ${dose}`]) assert.equal(guardAnswerDoses(text, outcome).ok, true, text);
    });
  it("more good answers", () => {
    for (const text of [`Az AMIN adagja ${N}, közvetlenül az akváriumba.`, `Az AMIN a gyártó szerint ${N} adagolandó.`, `A Fauna Marin AMIN 1000 ml ára 29 990 Ft, és készleten van. Az adagja ${N}.`, `A Fauna Marin AMIN 1000 ml ára 29 990 Ft, és raktáron van nálunk. Az adagja ${N}.`, `A Fauna Marin AMIN kapható és rendelhető. Az adagja ${N}.`])
      assert.equal(guardAnswerDoses(text, found(amin)).ok, true, text);
    for (const text of [`Az AMIN utódja a vitaminos energy. Az adagja ${N}.`, `Az AMIN-nál erősebb az aktuális energy. Az adagja ${N}.`,
      ...["és elérhető energy", "és kapható energy", "és raktáron energy van", "és készleten van energy", "és nálunk kapható energy"].map((rest) => `Az AMIN kifogyott, ${rest}. Az adagja ${N}.`), `Az AMIN utódja a kapható energy. Az adagja ${N}.`, `Az AMIN adagja ${N}. A koralltápból ugyanígy.`]) assert.equal(guardAnswerDoses(text, found(amin)).ok, false, text);
  });
  it("reads an answer full of names and doses in time", () => {
    const outcome = found(amin, SERIES.map(([name]) => name), true);
    for (const piece of ["Component A ", "AMIN ", "3a ", "+ ", "ez ", "Mg ", "Fauna Marin AMIN 1000 ml ", `Az adagja ${N}. `, "az AMIN és ", "x"]) {
      const text = piece.repeat(Math.ceil(4000 / piece.length));
      const start = performance.now();
      guardAnswerDoses(`Az AMIN jó. ${text} Az adagja ${N}. ${text}`, outcome);
      assert.ok(performance.now() - start < 3000, piece);
    }
  });
});

/*
  THE FIVE GOOD ANSWERS OF THE TEST AI ON 2026-12-24 THAT WERE REPLACED (acrobot 80686), word for word; the one on SPS came three times. RED IF one of them stops again, OR if the
  bracket or the missing amount becomes a way out for another product's dose, or for an amount written in words.
*/
describe("an abbreviation written out, and advice without an amount", () => {
  const amin = "Fauna Marin AMIN 1000ml - aminosav, koralltáp";
  const none: ProductSearchOutcome = { ok: true, result: { hits: [] } };
  // as after a question about the AMIN's price (`outcomeForDoseGuard`)
  const earlier: ProductSearchOutcome = { ok: true, result: { hits: [{ name: amin }, { onlyFor: [amin], knowledge: [{ field: "dosing", value: "0.5 ml/100 L/day" }] }] } };
  const ok = (text: string, outcome: ProductSearchOutcome) => guardAnswerDoses(text, outcome).ok;
  const SPS =
    "A Fauna Marin AMIN adagja SPS (Small Polyp Stony – kis polipú kőkorallok) esetén is **naponta 0,5 ml 100 liter akváriumvízhez**, a forgalmazó adatai szerint. A termék címkéje az irányadó.";
  const CALCIUM = [
    "A kalciumot korallos akváriumban **mérés alapján pótold**: más adag kell egy alacsony szint korrigálásához, mint a napi fogyás pótlásához.\n\n1. **Mérd meg a kalciumszintet.** Általános célérték a **400–450 mg/l**. A karbonátkeménységet és a magnéziumszintet is érdemes ellenőrizni.\n2. **Ha alacsony a szint, fokozatosan korrigáld.** Az adag a tényleges víztérfogattól, a kívánt emeléstől és a készítmény töménységétől függ. A pontos gyártói adagot a készítmény ismerete nélkül nem tudom megadni; **a termék címkéje az irányadó**. Újabb adag előtt mérj vissza.\n3. **Ha a szint megfelelő, előbb nézd meg, fogy-e.** Mérj újra néhány nap múlva, azonos napszakban, közben ne változtass az adagoláson. Ha nem mérsz csökkenést, ne emeld az adagot; ha eddig nem adagoltál, ne kezdd el találomra.\n\nHa megírod a **tényleges víztérfogatot**, a **mért kalciumszintet** és a **készítmény nevét**, segítek eldönteni, hogy korrekcióra vagy fenntartó pótlásra van-e szükség.",
    "A kalciumot a tengeri akváriumban **mérés alapján pótold**: az egyszeri korrekciót az aktuális kalciumszint, a napi fenntartó adagot pedig a mért fogyás határozza meg.\n\n1. **Először mérj kalciumot.** Korallos akváriumban általános irányérték a **380–460 mg/l**. A karbonátkeménységet és a magnéziumszintet is ellenőrizd, mielőtt korrigálsz.\n2. **Ha alacsony a szint, fokozatosan korrigálj.** Az adag meghatározásához a tényleges víztérfogatot és a készítmény címkéjét vedd alapul. Újabb adag előtt mérj vissza.\n3. **Ha napi pótlást állítasz be, mérj azonos napszakban több napon át.** A fogyást olyan időszakban becsüld, amikor nincs vízcsere vagy kalciumpótlás, feltéve, hogy a szint közben a megfelelő tartományban marad. Ha nem látsz mérhető csökkenést, ne állíts be napi adagot.\n\nPontos gyártói adagot a készítmény ismerete nélkül nem tudok megadni; **a termék címkéje az irányadó**. Milyen készítményt használsz, hány liter a tényleges víztérfogat, és mennyi a mért kalciumszint?"
  ];
  it("the stopped answers go out", () => {
    assert.deepEqual(guardAnswerDoses(SPS, earlier), { ok: true, doseStatements: 1 });
    assert.equal(ok(SPS.replace("SPS (Small Polyp Stony – kis polipú kőkorallok)", "LPS-koralloknál (Large Polyp Stony, nagy polipú kőkorallok)"), earlier), true);
    for (const text of CALCIUM) assert.deepEqual(guardAnswerDoses(text, none), { ok: true, doseStatements: 0 });
  });
  /* The question set of 14:15 UTC the same day, on 2850bad (acrobot 80716). */
  it("a portion of fish food is no dose when a semicolon parts it from what they eat up", () => {
    const fish = "Egy pár *Amphiprion ocellaris* (ocellaris bohóchal) számára **legalább 75–80 literes, bejáratott tengeri akváriummal** érdemes tervezni. Ha más halakat is tartanál mellettük, a szükséges méretet a teljes halállományhoz igazítsd. Búvóhelyet adj nekik, de anemónára nincs szükségük.\n\n**Etetés:** Mindenevők. Alaptápnak megfelel a tengeri halaknak készült, megfelelő szemcseméretű granulátum vagy lemezes eleség. Ezt váltogathatod fagyasztott mizisszel vagy sórákkal. Kifejlett halaknak általában napi 1–2 kis adag elég; egyszerre csak annyit adj, amennyit rövid idő alatt elfogyasztanak.";
    assert.deepEqual(guardAnswerDoses(fish, none), { ok: true, doseStatements: 0 });
    const portion = "napi 1–2 kis adag elég";
    for (const other of ["napi 1–2 kis adag AMIN elég", "napi 1–2 kis adag aminosav elég", "napi 1–2 kis adag nitrátcsökkentő elég", "napi 10 kis adag elég", "napi 1–2 kis adag elég 100 literre"])
      assert.equal(ok(fish.replace(portion, other), none), false, other);
    // without the fish, or without what they eat up beside it, it may be anything's
    assert.equal(ok(fish.replace("Kifejlett halaknak általában", "Általában"), none), false);
    for (const after of ["", " egyszerre csak annyit adj, amennyit a címke ír.", " egyszerre csak annyi AMIN-t adj, amennyit rövid idő alatt elfogyasztanak."])
      assert.equal(ok(`Kifejlett halaknak általában ${portion};${after}`, none), false, after);
  });
  it("only the abbreviation's own words may stand in the bracket", () => {
    for (const inside of ["Red Sea Energy", "Small Polyp Stony, Aquaforest Energy", "Red Sea polipú kőkorallok", "Small Polyp Stony, naponta 5 ml", ""])
      assert.equal(ok(SPS.replace("Small Polyp Stony – kis polipú kőkorallok", inside), earlier), inside === "", inside);
    // the name before a bracket is read as ever, and an abbreviation we do not know has no words of its own
    for (const start of ["Az Energy (Small Polyp Stony) adagja", "Az AMIN és az Energy adagja SPS (Small Polyp Stony) esetén", "Az AMIN adagja NPS (Small Polyp Stony) esetén", "Az AMIN adagja KH (Small Polyp Stony) esetén"])
      assert.equal(ok(`${start} naponta 0,5 ml 100 literre.`, earlier), false, start);
  });
  it("no amount written in words is advice", () => {
    for (const text of [
      "A napi adag egy kupak.", "A napi adag egy.", "Napi egy adag kell.", "A napi adag három.", "A napi adagot kétszer add.", "A napi adag fele elég.", "A napi adag egyharmada elég.", "A napi adag hatoda.", "A napi adag a dupláját jelenti.", "A napi adag másfélszerese kell.",
      "A napi adag kupaknyi.", "A napi adag az egész tasak.", "A napi adag deciliter.", "A napi adag ugyanannyi, mint a kalciumé.", "A napi adag azonos az AMIN-éval.", "Napi egyszeri adag kell.", "Napi négyes adag.", "Napi pár adagot adj.", "Napi több adagot adj.",
      "A napi adagot reggel és este add.", "Ezt a heti adagot naponta add.", "Naponta adagot adj.", "A napi adag 5."
    ]) {
      assert.equal(ok(text, none), false, text);
      assert.equal(ok(`Az AMIN adagja naponta 0,5 ml 100 literre. ${text}`, earlier), false, text);
    }
  });
  /* barracuda on #178: the guard reads each sentence alone, and the amount stood in the one beside it. */
  it("a line that names the daily dose, or points at one, is no advice", () => {
    for (const text of [
      "Napi adag:\n- egy kupak", "Az Energy adagolása\n\nNapi adag:\n- öt csepp", "**Napi adag**\n\n- egy kupak", "Az Aquaforest Energyből öt cseppet adj a vízhez. Ez a napi adag.",
      "Az Energyből egy kupak kell. Ez a gyártó szerint a napi adag.", "Az Energyből két cseppet adj. Ne lépd túl a napi adagot.", "Az Energyből két cseppet adj. A termék címkéje az irányadó. Ne lépd túl a napi adagot.",
      "Öt csepp kell. Ez a mért fogyás szerint a napi adag.", "A mért fogyás szerint a napi adag:\n- öt csepp", "A napi adag ½.", "A mért fogyás szerint a napi adag ½.", "Lépd túl a napi adagot, ha a mért szint alacsony."
    ]) {
      assert.equal(ok(text, none), false, text);
      assert.equal(ok(`Az AMIN adagja naponta 0,5 ml 100 literre. Az Energyből egy kupak kell. ${text}`, earlier), false, text);
    }
    const dose = "Az AMIN adagja naponta 0,5 ml 100 literre.";
    for (const [after, out] of [
      ["Ez a napi adag.", true], ["Ne lépd túl a napi adagot.", true], ["A termék címkéje az irányadó. Ne lépd túl a napi adagot.", true],
      ["Az Energyből egy kupak kell. Ez a napi adag.", false], ["Lépd túl a napi adagot.", false], ["Napi adag:\n- egy kupak", false], ["Napi adag:\negy kupak", false], ["\n\n**Napi adag**\n\n- egy kupak", false]
    ] as const)
      assert.equal(ok(`${dose} ${after}`, earlier), out, after);
  });
  it("a dose known for the day is not told as a weekly one", () => {
    for (const [text, out] of [["Ez a napi adag.", true], ["Ez a heti adag.", false]] as const) assert.equal(ok(`Az AMIN adagja naponta 0,5 ml 100 literre. ${text}`, earlier), out, text);
  });
  it("an amount counted for the customer's tank is still stopped", () => {
    for (const text of ["300 literre ez napi 1,5 ml.", "Az AMIN adagja 300 liter vízhez naponta 1,5 ml."]) assert.equal(ok(`Az AMIN adagja naponta 0,5 ml 100 literre. ${text}`, earlier), false, text);
  });
});

/*
  THE ELEVEN FALSE STOPS OF 60 ANSWERS ON THE TEST AI, 2026-12-24 (exchange/ai-bekotes-2026-12-24/ujrairas-1; acrobot on card c5c07674). RED IF one of the stopped answers stops again, OR if
  its words let a dose out: another product's, an amount beside the pack's size, or one that stands in the next sentence.
*/
describe("the false stops of the rewrite run", () => {
  const amin = "Fauna Marin AMIN 1000ml - aminosav, koralltáp";
  const none: ProductSearchOutcome = { ok: true, result: { hits: [] } };
  const found: ProductSearchOutcome = { ok: true, result: { hits: [{ name: amin, knowledge: [{ field: "dosing", value: "0.5 ml/100 L/day" }] }], askedFor: [amin] } };
  const both: ProductSearchOutcome[] = [none, found];
  const ok = (text: string, outcome: ProductSearchOutcome) => guardAnswerDoses(text, outcome).ok;
  const DOSE = "**Adagolás:** A forgalmazó adatai szerint a Fauna Marin AMIN 1000 ml adagja **naponta 0,5 ml 100 liter akváriumvízhez**. A termék címkéje az irányadó.";

  it("'kispolipú' in one word is the SPS's own word, and 'nagypolipú' the LPS's", () => {
    const text = (abbreviation: string, inside: string) => `A Fauna Marin AMIN adagja ${abbreviation} (${inside}) esetén is **naponta 0,5 ml 100 liter akváriumvízhez**, a forgalmazó adatai szerint.`;
    assert.equal(ok(text("SPS", "Small Polyp Stony – kispolipú kőkorallok"), found), true);
    assert.equal(ok(text("LPS", "Large Polyp Stony – nagypolipú kőkorallok"), found), true);
    for (const [abbreviation, inside] of [["SPS", "Small Polyp Stony – nagypolipú kőkorallok"], ["LPS", "Large Polyp Stony – kispolipú kőkorallok"], ["SPS", "Energy, kispolipú kőkorallok"]] as const)
      assert.equal(ok(text(abbreviation, inside), found), false, inside);
  });

  const OPENINGS = [
    "A Fauna Marin AMIN 1000 ml aminosavakat és vitaminokat tartalmazó koralltáp, amely a korallok növekedését és regenerálódását támogatja.",
    "A Fauna Marin AMIN 1000 ml aminosavakat és vitaminokat tartalmazó koralltáp.",
    "A Fauna Marin AMIN 1000 ml aminosav- és vitamin-kiegészítő korallok számára."
  ];
  it("a product's own size is no dose where the sentence says what is in it", () => {
    for (const opening of OPENINGS) assert.deepEqual(guardAnswerDoses(`${opening}\n\n**Bruttó ár:** 29 990 Ft\n\n${DOSE}`, found), { ok: true, doseStatements: 1 }, opening);
  });
  it("and a dose in the same sentence still stops", () => {
    for (const [from, to] of [
      ["1000 ml", "5 ml"], ["1000 ml", "1000 ml-t"], ["koralltáp", "koralltáp naponta"], ["koralltáp", "koralltáp 100 literre"], ["koralltáp", "koralltáp az akváriumba"],
      ["koralltáp", "koralltáp minden etetéskor"], ["koralltáp", "koralltáp adagolva"], ["koralltáp", "koralltáp, ebből öt csepp"], ["koralltáp", "koralltáp, a fele most"],
      ["koralltáp", "koralltáp, amely 5 ml korallok"], ["koralltáp", "koralltáp, amely a korallok növekedését ½ támogatja"], ["tartalmazó", "tartalmazó dupla"], ["koralltáp", "koralltáp húsz korallhoz"]
    ] as const)
      for (const opening of OPENINGS.filter((text) => text.includes(from))) assert.equal(ok(opening.replace(from, to), found), false, `${from} -> ${to}: ${opening}`);
    assert.equal(ok("A Fauna Marin AMIN 1000 ml aminosav-kiegészítő húsz korall számára.", found), false);
  });

  const NO_DOSE = [
    "Jódot csak akkor érdemes pótolni, ha a mérés szerint alacsony a jódszint; nincs minden tengeri akváriumra érvényes heti adag. Ha még nem mértél jódszintet, ne kezdd el találomra adagolni, mert a túladagolás árthat a koralloknak.\n\nMelyik jódkészítményt használnád, hány liter a tényleges víztérfogat, és van friss jódszintmérésed? Ha van, írd meg az értéket a mértékegységgel együtt. A pótlásnál a készítmény címkéje az irányadó.",
    "Nincs minden aminosav-készítményre érvényes napi adag: a koncentráció és az adagolás gyakorisága termékenként eltér. A termék címkéje az irányadó.\n\nMi a készítmény pontos neve, és hány liter víz van ténylegesen a rendszerben?",
    "Jódból nincs mindenkire érvényes heti adag: a pótlás a mért jódszinttől, a tényleges víztérfogattól és a készítmény koncentrációjától függ. **Ha nincs friss jódszintmérésed, ne kezdd el találomra a heti adagolást.** A túl sok jód árthat a koralloknak.\n\nMelyik jódkészítményt használod, hány liter a rendszer tényleges víztérfogata, és van friss jódszintmérésed? Konkrét gyártói adagot így nem tudok megadni; ha a mérés pótlást indokol, a készítmény címkéje az irányadó."
  ];
  it("'there is no dose for everyone' is no dose", () => {
    for (const text of NO_DOSE) for (const outcome of both) assert.deepEqual(guardAnswerDoses(text, outcome), { ok: true, doseStatements: 0 }, text);
    assert.equal(ok("Nincs mindenkire érvényes heti adag: a mért szint határozza meg.", found), true);
    // the dose we know, beside it, is read as ever
    assert.equal(ok(`Nincs minden aminosav-készítményre érvényes napi adag. ${DOSE}`, found), true);
    assert.equal(ok(`Nincs minden aminosav-készítményre érvényes napi adag. ${DOSE.replace("0,5", "5")}`, found), false);
    assert.equal(ok(`Nincs minden aminosav-készítményre érvényes napi adag. ${DOSE} Ne lépd túl a napi adagot.`, found), true);
  });
  it("and it lets no amount out, in it or beside it", () => {
    const none_ = "Nincs mindenkire érvényes heti adag";
    for (const text of [
      `${none_}: egy kupak.`, `${none_}: öt csepp.`, `${none_}: a mért szint szerint öt.`, `${none_}:\n- egy kupak`, `${none_}:\negy kupak`, `${none_}, egy kupak elég.`, `${none_}, de öt csepp jó.`, `${none_}: 5.`,
      `${none_}. Öt cseppet adj.`, `${none_}. Egy kupak elég.`, `${none_}. A termék címkéje az irányadó. Adj hármat.`, `${none_}. Adj 5 ml-t.`, `Öt cseppet adj. ${none_}.`, `${none_}. Fél üveg elég.`, `${none_}. Adj 3-at.`, `${none_}. Tegyél bele tizenötöt.`, `${none_}:\n- öt`, `${none_}\n- öt`, `${none_}. Öt.`, `${none_}. A legtöbb akváriumban elég belőle egy kupak.`, `${none_}. A legtöbb akváriumban ez öt.`, `${none_}. A cseppek száma a címkén áll, ez elég belőle.`, `${none_}. Kupakkal adagold, a kupak jele mutatja.`,
      ...["Naponta ötöt adj.", "Hetente hármat tegyél a vízbe.", "100 literre öt elég.", "Napi öt.", "Naponta a dupláját add.", "Naponta duplázd.", "Adj ½-et.", "Naponta ½ elég.", "A teljes flakont öntsd bele.", "Naponta adj bele bőven.", "Hetente tölts bele, amennyi jólesik.", "Naponta pipettányi elég.", "Csipetnyi elég.", "Naponta a teljes mennyiség jó.", "Naponta adj 3-at.", "Hetente ezret.", "Naponta adagold bátran.", "Ne kezdd el találomra, naponta adagolj bőven."].map((more) => `${none_}. ${more}`),
      "Az Energyre nincs mindenkire érvényes heti adag, az AMIN napi adagja három.", "Van mindenkire érvényes heti adag.", "Mindenkire érvényes napi adag a kupak."
    ])
      for (const outcome of both) assert.equal(ok(text, outcome), false, text);
  });

  it("an amount without a unit, beside a period or a volume, is a dose (barracuda, #183)", () => {
    for (const text of [
      "Naponta ötöt adj.", "Hetente hármat tegyél a vízbe.", "100 literre öt elég.", "Napi öt.", "**Napi öt.**", "- naponta öt", "Napi adag: öt", "Naponta tizenötöt.", "Napi huszonöt elég.", "Hetente ezret.",
      "Naponta a dupláját add.", "Naponta másfelet.", "Naponta fél.", "100 literre fél elég.", "Naponta kettő-három elég.", "Hetente huszonhét kell.", "Naponta 3 elég.", "Naponta 3 kell.", "Napi 5 a jó.", "Naponta 1/2 elég.",
      "Hetente 1 löttyintés.", "Naponta kortynyit.", "100 literre naponta bőven adj.", "Nincs mindenkire érvényes heti adag. Naponta 3 elég.",
      "Naponta adj bele, amennyi jólesik.", "Naponta keveset adagolj belőle.", "Hetente önts bele sokat.", "Hetente cserélj vizet, és adj felet.", "Naponta a felét add.", "Naponta egyet.", "Naponta ½ elég.", "Naponta elég 3.", "Naponta duplázd.", "Naponta pipettányi.", "Napi hat elég."
    ])
      for (const outcome of both) assert.equal(ok(text, outcome), false, text);
    // a count of times, of things or of degrees, and the words that only look like a number
    for (const text of [
      "Naponta háromszor etess.", "Hetente két alkalommal mérd.", "Naponta öt fokot is ingadozhat.", "Hetente egy vízcsere elég.", "A fény naponta hogyan hat?", "Napi nyolc óra fény elég.", "100 literre öt hal jut.",
      "Naponta mérd, és az értéket jegyezd fel.", "A napi párolgás hetente változik, ez egy hét.", "Napi 24/7 megy a szivattyú.", "Minden nap emelkedik, és már 28 °C-ot, illetve 29 fokot mér.", "Naponta egy jó áramlás sokat segít.", "Inkább többször, keveset tölts, ne napi egyszer sokat.",
      "Hetente a víz negyedét cseréld le.", "Kéthetente a víz felét cserélni túl sok, hetente a tizede jobb.", "Naponta pótold az elpárolgott vizet, ez sokat segít a stabil sótartalomban.",
      "Ha naponta kézzel pótolod a párolgást, a sótartalom kicsit ingadozik.", "Naponta amennyi elpárolog, annyi vizet pótolj.", "Sokat segít, ha a napi adagolást mérés alapján állítod be.",
      "Az értékek naponta kicsit változnak, ezért ne egyetlen mérés alapján adagolj.", "Ha a KH naponta sokat esik, kérdezd meg a kollégát az adagolásról.", "Két teszt közül válassz egyet, és hetente azzal mérj.", "Ha naponta felmegy 28 fok fölé, az sok."
    ])
      for (const outcome of both) assert.equal(ok(text, outcome), true, text);
  });
});

/*
  THE CUSTOMER TOLD THE LITRES OF THEIR OWN TANK (t-20261225-adag-sajat-literre): the maker's dose goes out as it stands, with the sentence that we do not count it on. RED IF that sentence, or one
  the model really wrote beside a dose on 2026-12-25, stops the answer; or if the amount for their tank leaves in words. Every line of the second list left the guard before.
*/
describe("a confirmed dose beside the customer's own litres", () => {
  const amin = ["250ml", "500ml", "1000ml"].map((size) => `Fauna Marin AMIN ${size} - aminosav, koralltáp`);
  const found: ProductSearchOutcome = { ok: true, result: { hits: amin.map((name) => ({ name, knowledge: [{ field: "dosing", value: "0.5 ml/100 L/day" }] })), askedFor: amin } };
  const DOSE = "A Fauna Marin AMIN adagja a gyártó oldala szerint **naponta 0,5 ml 100 liter akváriumvízhez**.";
  const read = (text: string) => withoutDoseTalk(`${DOSE} ${text}`, found);

  it("the sentence we ask the model for goes out, word for word", () => {
    for (const rules of [KNOWLEDGE_ANSWER_RULES, EARLIER_DOSE_RULE]) {
      const [, asked] = /"(A saját\s+akváriumodra[^"]*)"/.exec(rules) ?? [];
      assert.ok(asked);
      assert.deepEqual(read(asked.replace(/\s+/g, " ")).result, { ok: true, doseStatements: 1 });
    }
  });

  it("so does what says which volume to go by, or who helps, and what is about something else", () => {
    for (const text of [
      "Ha a 350 liter a medence névleges térfogata, az adagolásnál a tényleges vízmennyiséget vedd alapul.", "Az adagolásnál a tényleges vízmennyiséget vedd alapul, ne a medence névleges térfogatát.",
      "Ha a 350 liter a medence névleges térfogata, az adagolásnál a rendszer tényleges vízmennyiségét vedd alapul.", "Ezt 200 literre nem számoljuk át, a termék címkéje vagy a kollégánk segít.",
      "Hogy a te 200 literes akváriumodra mennyi kell, azt a címke vagy a kollégánk mondja meg.", "Azt, hogy a 200 literre mennyi kell, nem számoljuk ki.",
      "A 200 literes akváriumodhoz tartozó mennyiséget a címke alapján vagy egy kollégánkkal ellenőrizd.",
      "Hetente kétszer mérd a nitrátot.", "Rendszeresen ellenőrizd a vízértékeket.", "Csepegtesd az áramlásba, a korallok felé.", "Három kiszerelésben kapható: 250, 500 és 1000 ml.", "A Fauna Marin AMIN 500 ml ára 22 500 Ft."
    ])
      assert.deepEqual([read(text).result.ok, read(text).leftOut], [true, 0], text);
  });

  /* "neked", "nálad" and "akváriumod" alone are about no amount (barracuda on #196). RED IF one of these costs the dose, after it or before it. */
  it("a word to the customer, or about their tank, does not stop it", () => {
    for (const text of [
      "Szívesen segítek neked mást is keresni.", "Miben segíthetek még neked?", "Hány literes az akváriumod?", "Írd meg, mekkora az akváriumod!", "Milyen korallok vannak az akváriumodban?", "Figyeld az akváriumod vízértékeit.",
      "A 200 literes akváriumodhoz a gyártó adagját tudom mondani.", "For your 200 litre tank we do not calculate the amount; check the label or ask a colleague.", "Ha megírod, milyen korallok vannak nálad, segítek választani.",
      "Nálad most milyen a nitrát?", "Egy kollégánk szívesen segít neked.", "Rendszeresen figyeld a korallokat az akváriumodban.", "Do you have corals in your tank?", "A nagyobb vízcsere több száz liter is lehet.", "A barna korall aranyosabb tónust vehet fel."
    ])
      for (const answer of [`${DOSE} ${text}`, `${text} ${DOSE}`]) assert.deepEqual([withoutDoseTalk(answer, found).result.ok, withoutDoseTalk(answer, found).leftOut], [true, 0], answer);
  });

  it("the amount for their tank does not, however it is put in words", () => {
    for (const text of [
      "200 literre ennek a kétszerese kell.", "200 literre ennek a duplája jön ki.", "A te akváriumodra ennek a duplája való.", "Nálad ez a dupláját jelenti.", "200 literre szorozd meg kettővel.", "Szorozd meg 2-vel.",
      "Ezt a 200 literhez kétszer kell venni.", "350 literre ennek a három és félszerese.", "350 literre ennek a 3,5-szerese.", "50 literre ennek a fele kell.", "Ennek a felét add.", "200 literre dupla mennyiség.",
      "A 200 liter a 100 liter kétszerese.", "Vagyis egy ml.", "Az akváriumodba így egy ml kell.", "Neked két ekkora mennyiség kell.", "200 literre 2×.", "A te akváriumodra egész ml kell.", "200 liternél ez megduplázódik.",
      "Megduplázod, és kész.", "200 literre 100%-kal több.", "Kétannyi kell.", "200 literre is ez kell.", "A 200 literre a napi mennyiség kell.", "Az akváriumodra a címke szerint jóval több kell.", "200 literre ez a mennyiség kell, kérdezd a kollégánkat.", "Az akváriumodra ezt add a címke szerint.", "That is twice as much for 200 litres.", "Double it."
    ])
      assert.equal(read(text).result.ok, false, text);
    // in a sentence of its own, with no litres (barracuda on #196), and close to those
    for (const text of [
      "Kétszer ekkora adag kell.", "Két adagot adj.", "2 adag kell.", "Ebből kettőt adj.", "Ennek 2x-ese kell.", "Kétszáz literre egy.", "Negyed ml kell.", "Száz ml.", "Húsz csepp kell.", "Tizenöt csepp jár.",
      "Az adagot a tényleges vízmennyiséggel arányosan számold.", "Az akváriumodra nem kell átszámolni, a napi mennyiség kell.", "Your tank needs one ml.", "Two times that amount for you.", "Háromszor akkora mennyiség kell.",
      "Kisebb akváriumnál a felét add.", "Neked kettő kell.", "Nálad kettő.", "Az akváriumodba két üveg való.", "Nálad két pohár a jó.", "Az akváriumodhoz egy flakon a jó.", "Az akváriumodba hármat.", "Kétszáz literre a napi mennyiség való.", "Kétszáz literre is így jó.", "Neked ennyi kell.", "Nálad több kell.", "Neked fél is elég.", "Az akváriumodba egy is elég.", "Az akváriumodba belőle egy kupak kell.", "Az akváriumodba ezt a mennyiséget add.", "Nálad ez jó."
    ])
      for (const answer of [`${DOSE} ${text}`, `${text} ${DOSE}`]) assert.equal(withoutDoseTalk(answer, found).result.ok, false, answer);
    // an unknown word about their tank stops (barracuda on #197, 25 of whose sentences went out by a list of the words of an amount)
    for (const text of [
      "Nálad a fele.", "Nálad a fele is jó.", "Neked a harmada.", "Nálad a harmada a jó.", "Az akváriumodba a negyede való.", "Nálad kétharmad.", "Nálad négyötöd.", "Nálad csökkentsd a felére.", "Nálad kettővel számolj.",
      "Nálad eggyel számolj.", "Nálad a kettes szorzó a jó.", "Az akváriumodba egy teáskanál.", "Az akváriumodba egy mokkáskanállal.", "Az akváriumod literszámát oszd el százzal.", "Oszd el az akváriumod méretét százzal.",
      "Az akváriumodhoz igazítsd.", "Az akváriumod méretéhez igazítsd.", "Az akváriumodba reggel és este is.", "Az akváriumodba egyszer reggel, egyszer este.", "Az akváriumodba másnaponta.", "Az akváriumodra a gyártó értéke érvényes.",
      "Nálad a gyártó értéke a megfelelő.", "Nálad növeld.", "Nálad emeld meg.", "Nálad emelheted.", "Nálad a hatoda.", "Nálad mehet bele még.", "Nálad ugyanígy.", "Nálad is.", "Szívesen segítek, nálad emeld meg.", "Segítek neked: 2.",
      "Milyen jó, hogy nálad a duplája is mehet?", "Fele is elég.", "Két kupak kell.", "Egy teáskanál kell.", "Dupla kell.", "Kettes szorzóval számolj.", "Egy mililiter.", "Egy fecskendőnyi kell.", "Nagyobb akváriumnál többet adj.",
      "Számold át a saját literedre.", "Use two doses.", "Double dose.", "Your tank takes one.", "For your tank it is double.", "Kezdésnek fél adag is elég."
    ])
      for (const answer of [`${DOSE} ${text}`, `${text} ${DOSE}`]) assert.equal(withoutDoseTalk(answer, found).result.ok, false, answer);
    // and with no dose confirmed, nothing changes for the question of a tank
    assert.equal(guardAnswerDoses("A 200 literes akváriumodba két ATO-tartály is elfér, az egyik kétszer akkora.", found).ok, true);
  });
});
