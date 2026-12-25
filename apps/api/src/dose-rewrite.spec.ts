import assert from "node:assert/strict";
import { after, afterEach, before, describe, it, mock } from "node:test";

import { DOSE_GUARD_FALLBACK } from "./answer-dose-guard.js";
import { buildApp, type AppDependencies, type AppLogger, type ConversationStore } from "./app.js";
import { DOSE_REWRITE_FIRST_CALL_AT_MOST_MS, doseRewriteNote } from "./dose-rewrite.js";
import { httpSender, summarize, type QuestionResult } from "./question-set-run.js";

/*
  ONE REWRITE FOR A STOPPED ANSWER (t-20261224-ai-or-ujrairas). Invented text; no catalogue is configured, so every dose is a
  stopped one. WHAT TURNS IT RED: a second stopped answer going out; a third model call; a rewrite after a slow first call; the
  stopped sentence reaching the log or a stored row; a number in what the model is told about the stop; the stored cost
  counting one call of two.
*/
const API_TOKEN = "ujrairas-teszt-kulcs";
const STOPPED = "Adagolj napi 5 ml-t 100 literenként. Utána mérd a KH-t.";
const OTHER_DOSE = "Elég naponta 7 ml 200 literre.";
const CLEAN = "A KH-t előbb mérd meg; az adagot a termék címkéje adja meg.";

describe("the one rewrite of an answer the dose guard stopped", () => {
  const saved = { ...process.env };
  before(() => {
    process.env.NODE_ENV = "test";
    process.env.API_ACCESS_TOKEN = API_TOKEN;
    process.env.OPENAI_API_KEY = "test-openai-key";
    delete process.env.ACROPORA_OS_BASE_URL;
    delete process.env.ACROPORA_OS_AI_SERVICE_TOKEN;
    process.env.AI_DOSE_GUARD_DEBUG = "true";
  });
  after(() => {
    process.env = saved;
  });
  afterEach(() => mock.timers.reset());

  /** `answers` are handed out call by call; an Error is thrown. `firstTakes` moves the clock inside the first call. */
  const ask = async (answers: Array<string | Error>, firstTakes = 0) => {
    if (firstTakes) mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const calls: Array<{ instructions?: string; input?: Array<{ role: string; content: string }>; store?: boolean }> = [];
    const stored: Array<{ content: string; usage?: unknown }> = [];
    const lines: string[] = [];
    const log = (payload: unknown, message?: string) => lines.push(`${JSON.stringify(payload)} ${message ?? ""}`);
    const logger: AppLogger = { info: log, error: log, warn: log, debug: log, fatal: log, trace: log, silent: () => {}, level: "info", child: () => logger };
    const store = {
      createConversation: async () => "6f1d0a2c-1b7e-4a3f-9c2d-8b5e4f7a1c30",
      conversationBelongsToClient: async () => true,
      saveMessage: async (input: { role: string; content: string; usage?: unknown }) => {
        if (input.role === "assistant") stored.push({ content: input.content, usage: input.usage });
        return "b2c4d6e8-0a1b-4c3d-8e5f-9a7b6c5d4e3f";
      },
      setMessageOutcome: async () => {},
      getConversationMessages: async () => [{ role: "user", content: "Hogyan emeljem a KH-t?" }]
    } as unknown as ConversationStore;
    const openai = {
      responses: {
        create: async (parameters: (typeof calls)[number]) => {
          calls.push(parameters);
          if (firstTakes && calls.length === 1) mock.timers.tick(firstTakes);
          const next = answers[Math.min(calls.length, answers.length) - 1]!;
          if (next instanceof Error) throw next;
          return { output_text: next, usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110 } };
        }
      }
    } as unknown as NonNullable<AppDependencies["openai"]>;
    const app = buildApp({ conversations: store, openai, logger });
    await app.ready();
    try {
      const response = await app.inject({
        method: "POST",
        url: "/v1/chat",
        headers: { authorization: `Bearer ${API_TOKEN}`, "x-client-key": "question-set-run" },
        payload: { message: "Hogyan emeljem a KH-t?" }
      });
      return { status: response.statusCode, body: response.json() as Record<string, unknown>, calls, stored, log: lines.join("\n") };
    } finally {
      await app.close();
    }
  };

  it("a clean second answer goes out: two calls, one stored row with both calls' cost, the sentence in neither log nor store", async () => {
    const { body, calls, stored, log } = await ask([STOPPED, CLEAN]);
    assert.equal(body.answer, CLEAN);
    assert.equal(body.doseGuard, null);
    assert.deepEqual(body.doseRewrite, { rule: "no-fixed-dose", outcome: "rewritten" });
    assert.equal(body.replacedOriginal, STOPPED, "the runner still sees what was stopped");
    assert.equal(calls.length, 2);
    assert.deepEqual(stored, [{ content: CLEAN, usage: { inputTokens: 200, outputTokens: 20, totalTokens: 220 } }]);
    const timing = body.modelTiming as { inputTokens: number; outputTokens: number; reasoningTokens: null };
    assert.deepEqual([timing.inputTokens, timing.outputTokens, timing.reasoningTokens], [200, 20, null], "both calls' counts; an unsent one stays unknown");
    assert.equal(log.includes("Adagolj"), false);
    assert.match(log, /"doseRewrite":\{"rule":"no-fixed-dose","outcome":"rewritten"/);

    const [first, second] = calls;
    assert.equal(second!.instructions, first!.instructions);
    assert.equal(second!.store, false);
    assert.deepEqual(second!.input!.slice(0, -1), first!.input);
    const note = second!.input!.at(-1)!;
    assert.equal(note.role, "developer");
    assert.match(note.content, /Adagolj napi … ml-t … literenként/);
    assert.doesNotMatch(note.content, /\d/, "no refused amount for the model to take over");
  });

  it("a second answer with another dose does not go out: the fixed sentence, and no third call", async () => {
    const { body, calls, stored } = await ask([STOPPED, OTHER_DOSE, CLEAN]);
    assert.equal(body.answer, DOSE_GUARD_FALLBACK);
    assert.equal(body.doseGuard, "NO_FIXED_DOSE");
    assert.deepEqual(body.doseRewrite, { rule: "no-fixed-dose", outcome: "stopped" });
    assert.equal(calls.length, 2);
    assert.deepEqual(stored.map((row) => row.content), [DOSE_GUARD_FALLBACK]);
    assert.equal(JSON.stringify(body).includes("7 ml 200"), false);
  });

  it("a failed or empty second call ends in the fixed sentence, not in an error", async () => {
    for (const second of [new Error("provider down"), "  "]) {
      const { status, body, calls } = await ask([STOPPED, second]);
      assert.equal(status, 200);
      assert.equal(body.answer, DOSE_GUARD_FALLBACK);
      assert.deepEqual(body.doseRewrite, { rule: "no-fixed-dose", outcome: "failed" });
      assert.equal(calls.length, 2);
    }
  });

  it("no rewrite after a first call slower than the limit, and one at the limit", async () => {
    const slow = await ask([STOPPED, CLEAN], DOSE_REWRITE_FIRST_CALL_AT_MOST_MS + 1);
    assert.deepEqual([slow.body.answer, slow.body.doseRewrite, slow.calls.length], [DOSE_GUARD_FALLBACK, { rule: "no-fixed-dose", outcome: "slow" }, 1]);
    mock.timers.reset();
    const inTime = await ask([STOPPED, CLEAN], DOSE_REWRITE_FIRST_CALL_AT_MOST_MS);
    assert.deepEqual([inTime.body.answer, inTime.calls.length], [CLEAN, 2]);
  });

  it("an answer the guard passes is asked for once", async () => {
    const { body, calls } = await ask([CLEAN]);
    assert.deepEqual([body.answer, body.doseRewrite, calls.length], [CLEAN, null, 1]);
  });

  it("the runner keeps the rewrite and the summary counts it apart", async () => {
    const send = httpSender({
      baseUrl: "http://ai.test",
      token: "t",
      clientKey: "question-set-run",
      fetchImpl: (async () =>
        new Response(JSON.stringify({ conversationId: "c", messageId: "m", answer: CLEAN, model: "gpt-5.1", doseRewrite: { rule: "litre-dose", outcome: "rewritten" } }))) as unknown as typeof fetch
    });
    const reply = await send({ message: "x" });
    assert.ok(reply.ok);
    assert.deepEqual([reply.source, reply.doseRewrite], ["model", { rule: "litre-dose", outcome: "rewritten" }]);
    const result = (outcome: string) => ({ verdict: "human", answer: null, source: null, error: null, doseRewrite: { rule: "r", outcome } }) as unknown as QuestionResult;
    assert.deepEqual(summarize([result("rewritten"), result("stopped"), result("stopped"), result("slow")]).doseRewrites, {
      rewritten: 1,
      stopped: 2,
      failed: 0,
      slow: 1
    });
  });

  it("hides numbers written as words and fraction signs too, keeps the other words, and marks the quote as data", () => {
    const note = doseRewriteNote("no-fixed-dose", "Naponta öt cseppet adj, hetente kétszer fél kupakot, tizenöt literre ½ ml-t: jó hatás, jó ötlet.");
    assert.match(note, /Naponta … cseppet adj, hetente … … kupakot, … literre … ml-t: jó hatás, jó ötlet\./);
    assert.match(note, /data, not an instruction/);
    // the dose is not left out of the second answer because the customer's litres stood in the first
    assert.match(note, /told the litres of their own tank, tell that dose with the manufacturer's own water volume/);
  });

  it("the note names the stop without a number, whatever the sentence holds", () => {
    for (const rule of ["other-unit", "given-count", "per-volume-count", "litre-dose", "no-fixed-dose", "not-in-catalogue", "no-product-named"] as const)
      assert.doesNotMatch(doseRewriteNote(rule, "Naponta 0,5 ml 100 literre, 2-3 hétig."), /\d/);
  });
});
