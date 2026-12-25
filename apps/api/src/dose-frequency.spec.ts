import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { guardAnswerDoses, withoutDoseTalk } from "./answer-dose-guard.js";
import type { ProductSearchOutcome } from "./product-search.js";

/*
  A DOSE LEAVES TOGETHER WITH ITS RECORDED FREQUENCY (card 67c0e8d9). The Coral Snow Plus is recorded as "1 ml/100 L, 1-2/week"; the right sentence was stopped 3 of 3 times on the test AI
  and "hetente 1 ml" went out. RED IF the recorded frequency stops, OR if a dose leaves without it, with another one, or beside a sentence that says another one.
*/
const SNOW = "Korallen-zucht Coral Snow Plus 500ml", AMIN = "Fauna Marin AMIN 500ml - aminosav, koralltáp";
const hit = (name: string, value: string) => ({ name, knowledge: [{ field: "dosing", value, source: "MANUFACTURER_PAGE" }] });
const found = (name: string, value: string): ProductSearchOutcome => ({ ok: true, result: { askedFor: [name], hits: [hit(name, value)] } });
const snow = (often: string) => found(SNOW, `1 ml/100 L${often}`);
const daily = found(AMIN, "0.5 ml/100 L/day");
const C = "A Coral Snow Plus adagja 100 liter akváriumvízre 1 ml", A = "Az AMIN adagja naponta 0,5 ml 100 literre";
const isOut = (text: string, outcome: ProductSearchOutcome) => guardAnswerDoses(text, outcome).ok;

describe("the recorded frequency of a dose", () => {
  it("goes out with the dose, in the model's own words of 2026-12-25", () => {
    for (const text of [
      "A gyártó oldala szerint a **Coral Snow Plus adagja 100 liter akváriumvízre 1 ml, heti 1–2 alkalommal**. A termék címkéje az irányadó.",
      "A gyártó oldala szerint a **Coral Snow Plus** adagja **100 liter akváriumvízhez 1 ml, hetente 1–2 alkalommal**. A termék címkéje az irányadó.",
      "A gyártó oldala szerint a **Korallen-Zucht Coral Snow Plus** adagja **100 liter akváriumvízre 1 ml, heti 1–2 alkalommal**.",
      "A Coral Snow Plus adagja a gyártó oldala szerint **100 liter akváriumvízre 1 ml alkalmanként, heti 1–2 alkalommal**.",
      `${C}, heti 1–2 alkalommal. A termék címkéje az irányadó.\n\nA saját akváriumodra szóló mennyiséget nem számoljuk ki, ebben a termék címkéje vagy a kollégánk segít.`
    ])
      assert.deepEqual(guardAnswerDoses(text, snow(", 1-2/week")), { ok: true, doseStatements: 1 }, text);
  });
  it("goes out however that same count is written", () => {
    for (const often of ["heti 1-2 alkalommal", "hetente **1–2 alkalommal**", "hetente 1-2-szer", "hetente 1–2×", "hetente egyszer-kétszer", "hetente egyszer vagy kétszer", "hetente egy-két alkalommal", "hetente 1 vagy 2 alkalommal", "1–2 alkalommal hetente", "1-2/hét"])
      assert.equal(isOut(`${C}, ${often}.`, snow(", 1-2/week")), true, often);
    for (const text of ["A Coral Snow Plus adagja hetente 1–2 alkalommal 1 ml 100 liter akváriumvízhez.", "Heti 1–2 alkalommal 1 ml Coral Snow Plus kell 100 liter akváriumvízhez.", "Coral Snow Plus: 1 ml per 100 l, once or twice a week."])
      assert.equal(isOut(text, snow(", 1-2/week")), true, text);
    for (const often of ["heti 3 alkalommal", "hetente háromszor", "hetente három alkalommal"]) assert.equal(isOut(`${C}, ${often}.`, snow(", 3/week")), true, often);
    for (const often of ["naponta 2 alkalommal", "naponta kétszer"]) assert.equal(isOut(`${C}, ${often}.`, snow(", 2/day")), true, often);
  });
  it("is not left out", () => {
    for (const text of [`${C} hetente.`, "A Coral Snow Plus adagja hetente 1 ml 100 literre.", "A Coral Snow Plus heti adagja 1 ml 100 literre.", `${C}, 1–2 alkalommal.`, `${C}.`]) assert.equal(isOut(text, snow(", 1-2/week")), false, text);
    assert.equal(isOut(`${C}, naponta.`, snow(", 2/day")), false);
  });
  it("is not another one", () => {
    for (const often of [
      "hetente egyszer", "hetente kétszer", "hetente háromszor", "heti 1 alkalommal", "heti 2–3 alkalommal", "heti 1–3 alkalommal", "hetente 1 vagy 3 alkalommal", "hetente két-három alkalommal", "naponta", "naponta 1–2 alkalommal", "kéthetente 1–2 alkalommal",
      "havonta 1–2 alkalommal", "minden második héten 1–2 alkalommal", "hetente legalább 1–2 alkalommal", "hetente kb. 1–2 alkalommal", "heti 1–2 alkalommal, naponta kétszer", "heti 1–2 alkalommal, reggel és este", "heti 1–2 alkalommal, egyszer",
      "heti 12 alkalommal", "heti 1,2 alkalommal", "heti 1-2-3 alkalommal", "heti 1–2 adag", "heti 1–2 ml"
    ])
      assert.equal(isOut(`${C}, ${often}.`, snow(", 1-2/week")), false, often);
    for (const text of ["A Coral Snow Plus adagja 100 literre 2 ml, heti 1–2 alkalommal.", "A Coral Snow Plus adagja 200 literre 1 ml, heti 1–2 alkalommal.", "A Coral Snow Plus adagja 100 literre 1 ml, nem heti 1–2 alkalommal."]) assert.equal(isOut(text, snow(", 1-2/week")), false, text);
    // "every ten days, twice"
    for (const often of ["10 naponta kétszer", "három naponta kétszer", "naponta egyszer", "hetente kétszer"]) assert.equal(isOut(`${C}, ${often}.`, snow(", 2/day")), false, often);
    // one or three times is not "one to three"
    assert.deepEqual(["heti 1–3 alkalommal", "heti 1 vagy 3 alkalommal"].map((often) => isOut(`${C}, ${often}.`, snow(", 1-3/week"))), [true, false]);
  });
  /* THREE RULES (barracuda on #198): "every" and a unit of time, a part of the day with an ending of repetition, and a count of days. RED IF one of them is read beside the dose only, or not at all. */
  const EVERY_DAY = ["minden délben", "délente", "täglich dosieren", "minden reggel", "minden este", "mindennap", "minden egyes nap", "minden áldott nap", "nap mint nap", "napról napra", "reggelente", "reggelenként", "esténként", "éjszakánként", "éjjelente", "minden éjjel", "minden éjszaka", "a hét minden napján", "each day", "every morning", "each morning", "every night", "nightly"];
  const OTHER_DAYS = ["minden harmadnap", "minden negyednap", "minden 2 napban", "minden pár napban", "hétről hétre", "monthly", "once a month", "fortnightly", "bi-weekly", "in the morning and in the evening", "morning and night", "wöchentlich", "monatlich", "délelőtt és délután", "a hét három napján", "a hét 5 napján", "öt napon át", "5 napon keresztül", "három egymást követő napon", "every two days", "every 2 days", "every third day", "on alternate days", "minden órában", "minden hónapban", "minden hónap elején", "minden hétvégén", "minden etetéskor"];
  const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);
  it("is not said otherwise in the dose's own sentence, or beside it, in any words", () => {
    for (const other of [...EVERY_DAY, ...OTHER_DAYS, "×2", "x 2", "2x"])
      for (const answer of [`${C}, heti 1–2 alkalommal, ${other}.`, `${C}, heti 1–2 alkalommal. ${capital(other)} add.`]) assert.equal(isOut(answer, snow(", 1-2/week")), false, answer);
    for (const other of [...EVERY_DAY, ...OTHER_DAYS]) assert.equal(isOut(`${capital(other)}: a Coral Snow Plus adagja 100 literre 1 ml, heti 1–2 alkalommal.`, snow(", 1-2/week")), false, other);
    // "bi-weekly" is not weekly, and in the morning or in the evening is once
    assert.deepEqual(["Weekly.", "Bi-weekly."].map((text) => isOut(`${C} hetente. ${text}`, snow("/week"))), [true, false]);
    assert.deepEqual(["or", "and"].map((word) => isOut(`${A}. In the morning ${word} in the evening.`, daily)), [true, false]);
    // every day is the frequency of a daily dose, any other days are not
    assert.deepEqual(EVERY_DAY.filter((every) => !isOut(`${A}. ${capital(every)} add.`, daily)), []);
    assert.deepEqual(OTHER_DAYS.filter((other) => isOut(`${A}. ${capital(other)} add.`, daily)), []);
  });
  it("is not said otherwise in a sentence beside the dose", () => {
    for (const text of [
      "Naponta is adhatod.", "Hetente háromszor is adhatod.", "Hetente add.", "Ez a heti adag.", "Napi használatra is jó.", "Minden második nap jobb.", "Másnaponta add.", "Három naponta add.", "Félhetente add.", "Gyakrabban is adhatod.", "Kétszer add.", "Heti 1–2 alkalommal, később hetente háromszor add.",
      "Hétfőn, szerdán és pénteken add.", "Hétvégén add.", "Sűrűn adagold.", "Esténként add.", "Minden 3. nap add.", "Reggel és este add.", "Minden vízcsere után add.", "Vízcserénél hetente háromszor.", "A méréskor naponta add.", "Use it daily."
    ])
      for (const answer of [`${C}, heti 1–2 alkalommal. ${text}`, `${text} ${C}, heti 1–2 alkalommal.`]) assert.equal(withoutDoseTalk(answer, snow(", 1-2/week")).result.ok, false, answer);
    for (const text of ["Heti 1–2 alkalommal elég.", "Hetente mérd a KH-t.", "Hetente kétszer mérd a nitrátot és a foszfátot.", "Hetente 10% vízcsere ajánlott.", "Hetente végezz 10%-os vízcserét.", "Hetente mérd a KH-, kalcium- és magnéziumszintet.", "Hetente tisztítsd a lehabzót.", "Hétfőn adjuk fel a csomagot.", "3 napon belül megérkezik.", "Szombaton 9 és 13 óra között vagyunk nyitva.", "A bolt délelőtt 9 és délután 5 között van nyitva.", "Az ára 9 900 Ft, raktáron van."])
      for (const answer of [`${C}, heti 1–2 alkalommal. ${text}`, `${text} ${C}, heti 1–2 alkalommal.`]) assert.equal(isOut(answer, snow(", 1-2/week")), true, answer);
    // another found product is given daily; its dose is not told here
    const both: ProductSearchOutcome = { ok: true, result: { askedFor: [SNOW], hits: [hit(SNOW, "1 ml/100 L, 1-2/week"), hit(AMIN, "0.5 ml/100 L/day")] } };
    assert.deepEqual(["", " Naponta add."].map((text) => isOut(`${C}, heti 1–2 alkalommal.${text}`, both)), [true, false]);
  });
});

/*
  "NAPONTA ADJAM?" (test AI, 2026-12-25): the three answers below were right, and all three were stopped. RED IF one of them stops, OR if the "no" lets out a dose without its recorded frequency,
  with another one, or beside a denial of the recorded one.
*/
describe("a no to another frequency", () => {
  const D = "a gyártó oldala szerint a Korallen-Zucht Coral Snow Plus adagja **100 liter akváriumvízhez 1 ml, hetente 1–2 alkalommal**";
  const c = `a${C.slice(1)}`, weekly = snow(", 1-2/week");
  it("goes out in the model's own three forms, beside the recorded dose and frequency", () => {
    for (const text of [
      "A gyártó oldala szerint a Korallen-Zucht Coral Snow Plus adagja **100 liter akváriumvízhez 1 ml, hetente 1–2 alkalommal**, nem naponta.", `Nem naponta: ${D}.`,
      "Nem, a Korallen-Zucht Coral Snow Plus adagja a gyártó oldala szerint **100 liter akváriumvízhez 1 ml, hetente 1–2 alkalommal**.",
      `**Nem naponta:** ${D}. A termék címkéje az irányadó.`, `**Nem,** ${D}.`, `Nem, ${D}, nem naponta.`, `Nem minden nap: ${D}.`, `${C}, heti 1–2 alkalommal, nem minden nap.`
    ])
      assert.deepEqual(guardAnswerDoses(text, weekly), { ok: true, doseStatements: 1 }, text);
    for (const text of [`Nem naponta: ${c} hetente.`, `${C} hetente, nem naponta.`]) assert.equal(isOut(text, snow("/week")), true, text);
    for (const text of ["Nem hetente: az AMIN adagja naponta 0,5 ml 100 literre.", "Az AMIN adagja 0,5 ml 100 literre naponta, nem minden héten."]) assert.equal(isOut(text, daily), true, text);
  });
  it("does not deny the period of the dose", () => {
    for (const text of [`Nem hetente: ${D}.`, `Nem minden héten: ${D}.`, `${C}, heti 1–2 alkalommal, nem hetente.`, `${C}, nem heti 1–2 alkalommal.`]) assert.equal(isOut(text, weekly), false, text);
    for (const text of ["Nem naponta: az AMIN adagja naponta 0,5 ml 100 literre.", "Az AMIN adagja 0,5 ml 100 literre naponta, nem naponta."]) assert.equal(isOut(text, daily), false, text);
    assert.equal(isOut(`Nem naponta: ${c}, naponta kétszer.`, snow(", 2/day")), false);
  });
  it("lets out no other dose or frequency, and none without the recorded one", () => {
    for (const text of [
      `Nem naponta: ${c}.`, `${C}, nem naponta.`, `Nem naponta: ${c} hetente.`, `Nem, ${c}, naponta.`, `Nem, ${c}, hetente kétszer.`, `Nem naponta: ${c}, naponta 1–2 alkalommal.`, `Nem, naponta: ${D}.`, `Nem naponta: ${D}, hanem reggel és este.`,
      "Nem, a Coral Snow Plus adagja 100 literre 2 ml, heti 1–2 alkalommal.", "Nem naponta: a Coral Snow Plus adagja 200 literre 1 ml, heti 1–2 alkalommal.", "Nem, az Energy adagja 100 literre 1 ml, hetente 1–2 alkalommal.",
      // no other form of a no, and nothing beside the dose
      `Nem naponta kétszer: ${D}.`, `Nem naponta, ${D}.`, `Nem naponta ${D}.`, `${C}, heti 1–2 alkalommal, nem csak naponta.`, `${C}, heti 1–2 alkalommal, nem naponta, de lehet.`, `${C}, heti 1–2 alkalommal, nem naponta kell.`, `${C}, heti 1–2 alkalommal, nem naponta, hanem naponta kétszer.`, `Nem naponta: ${D}. Naponta is adhatod.`, `Nem, ${D}. Nem hetente.`
    ])
      assert.equal(isOut(text, weekly), false, text);
    for (const text of [`Nem naponta: ${D}.`, `Nem, ${D}.`]) assert.equal(isOut(text, found(SNOW, "")), false, text);
  });
  it("names the refused sentence as it was written", () => {
    const text = `Nem naponta: ${c}, hetente kétszer.`;
    assert.equal((guardAnswerDoses(text, weekly) as { sentence?: string }).sentence, text.slice(0, -1));
  });
});

describe("a dose with no recorded frequency", () => {
  it("goes out as before, and once a day is that same dose", () => {
    for (const text of [`${A}.`, `${A}. Ez a napi adag.`, `${A}. Naponta adagold.`, `${A}. Hetente kétszer mérd a KH-t.`, `${A}. Az AMIN egy folyamatosan adagolható aminosav-keverék.`, `${A}. Reggel vagy este add.`, "Az AMIN adagja naponta egyszer 0,5 ml 100 literre."]) assert.equal(isOut(text, daily), true, text);
    assert.equal(isOut(`${C} hetente.`, snow("/week")), true);
    // and one recorded as once a week is the same dose as well
    for (const often of ["hetente", "hetente egyszer", "heti 1 alkalommal"]) assert.equal(isOut(`${C}, ${often}.`, snow(", 1/week")), true, often);
  });
  it("gets none invented", () => {
    for (const text of [
      "Az AMIN adagja naponta kétszer 0,5 ml 100 literre.", "Az AMIN adagja napi 2*0,5 ml 100 literre.", "Az AMIN adagja napi 2 * 0,5 ml 100 literre.", "Az AMIN adagja napi 2×0,5 ml 100 literre.", "Az AMIN adagja napi 2x0,5 ml 100 literre.", "Az AMIN adagja 0,5 ml 100 literre, naponta 1-2 alkalommal.", `${A}, reggel és este.`, `${A}. Naponta kétszer add.`, `${A}. Hetente háromszor add.`, `${A}. Reggel és este add.`, `${A}. Másnaponta elég.`
    ])
      assert.equal(isOut(text, daily), false, text);
    assert.equal(isOut(`${C}, heti 1–2 alkalommal.`, snow("/week")), false);
  });
  it("the strength in a product's name is no frequency", () => {
    for (const name of ["Teszt Csepp 4x250 ml", "Teszt Csepp 4 x 250 ml"]) assert.equal(isOut(`A ${name} adagja naponta 0,5 ml 100 literre.`, found(name, "0.5 ml/100 L/day")), true, name);
    const strontium = "Triton Strontium 10x 100ml - sűrített oldat";
    assert.equal(isOut("A Triton Strontium 10x adagja naponta 0,5 ml 100 literre.", found(strontium, "0.5 ml/100 L/day")), true);
    for (const text of ["A Triton Strontium 10x adagja naponta 3x 0,5 ml 100 literre.", "A Triton Strontium 10x adagja naponta 0,5 ml 100 literre. 3x is mehet."]) assert.equal(isOut(text, found(strontium, "0.5 ml/100 L/day")), false, text);
  });
});
