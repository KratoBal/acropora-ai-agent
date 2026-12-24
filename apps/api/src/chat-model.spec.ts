import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, it } from "node:test";

import { MAX_ANSWER_TOKENS, MAX_ANSWER_TOKENS_WITH_REASONING } from "./answer-length.js";
import { buildApp, type AppDependencies, type ConversationStore } from "./app.js";
import { chatModel, REASONING_EFFORTS, reasoningOf, tokenDetails } from "./chat-model.js";

/*
  THE MODEL OF THE CUSTOMER'S ANSWER (acrobot 80392). What turns this red: the call changing while both variables are empty; the extraction endpoints moving with
  CHAT_MODEL; the level or the room for thinking not reaching the call; the row or the reply naming another model than the one that answered.
*/
describe("the model of the customer's answer", () => {
  it("both variables empty: OPENAI_MODEL as before, and no reasoning parameter", () => {
    for (const empty of [{}, { CHAT_MODEL: "", CHAT_REASONING_EFFORT: "  " }]) {
      const chosen = chatModel({ OPENAI_MODEL: "gpt-5.1", ...empty });
      assert.deepEqual(chosen, { model: "gpt-5.1", effort: null, maxOutputTokens: MAX_ANSWER_TOKENS, unknownEffort: null });
      assert.deepEqual(reasoningOf(chosen), {});
    }
    assert.equal(chatModel({ OPENAI_MODEL: " " }).model, "gpt-5.1");
  });

  it("a model of its own thinks at low, or at the level it is told, with room for it", () => {
    assert.deepEqual(chatModel({ OPENAI_MODEL: "gpt-5.1", CHAT_MODEL: " gpt-6.1-sol " }), { model: "gpt-6.1-sol", effort: "low", maxOutputTokens: MAX_ANSWER_TOKENS_WITH_REASONING, unknownEffort: null });
    for (const effort of REASONING_EFFORTS) {
      const chosen = chatModel({ CHAT_MODEL: "m", CHAT_REASONING_EFFORT: effort.toUpperCase() });
      assert.deepEqual(reasoningOf(chosen), { reasoning: { effort } });
      assert.equal(chosen.maxOutputTokens, effort === "none" ? MAX_ANSWER_TOKENS : MAX_ANSWER_TOKENS_WITH_REASONING, effort);
    }
    // the level alone is for today's model
    assert.deepEqual(chatModel({ OPENAI_MODEL: "gpt-5.1", CHAT_REASONING_EFFORT: "medium" }), { model: "gpt-5.1", effort: "medium", maxOutputTokens: MAX_ANSWER_TOKENS_WITH_REASONING, unknownEffort: null });
  });

  it("an unknown level is named, and the default stands in for it", () => {
    assert.deepEqual([chatModel({ CHAT_MODEL: "m", CHAT_REASONING_EFFORT: "lo" }).effort, chatModel({ CHAT_MODEL: "m", CHAT_REASONING_EFFORT: "lo" }).unknownEffort], ["low", "lo"]);
    assert.deepEqual([chatModel({ CHAT_REASONING_EFFORT: "lo" }).effort, chatModel({ CHAT_REASONING_EFFORT: "lo" }).unknownEffort], [null, "lo"]);
  });

  it("the token details: whole numbers, anything else null", () => {
    assert.deepEqual(tokenDetails({ usage: { output_tokens_details: { reasoning_tokens: 0 }, input_tokens_details: { cached_tokens: 1024 } } }), { reasoningTokens: 0, cachedInputTokens: 1024 });
    for (const none of [null, {}, { usage: null }, { usage: { output_tokens_details: { reasoning_tokens: "5" }, input_tokens_details: { cached_tokens: -1 } } }])
      assert.deepEqual(tokenDetails(none), { reasoningTokens: null, cachedInputTokens: null });
  });

  it("the compose file hands both variables to the service, and the example names them", () => {
    const root = new URL(import.meta.url).pathname.split("/test-dist/")[0]!.split("/apps/api/")[0]!;
    for (const name of ["CHAT_MODEL", "CHAT_REASONING_EFFORT"]) {
      assert.ok(readFileSync(`${root}/infra/docker-compose.yml`, "utf8").includes(`${name}: \${${name}:-}`), name);
      assert.match(readFileSync(`${root}/.env.example`, "utf8"), new RegExp(`^${name}=$`, "m"));
    }
  });
});

describe("the model of the customer's answer, on the routes", () => {
  const TOKEN = "modellvalaszto-teszt-kulcs";
  const saved = { ...process.env };
  let app: ReturnType<typeof buildApp> | null = null;
  afterEach(async () => {
    await app?.close();
    app = null;
    process.env = { ...saved };
  });

  async function ask(environment: Record<string, string>) {
    Object.assign(process.env, { NODE_ENV: "test", API_ACCESS_TOKEN: TOKEN, OPENAI_API_KEY: "test-openai-key", OPENAI_MODEL: "gpt-5.1", AI_DOSE_GUARD_DEBUG: "true", CHAT_MODEL: "", CHAT_REASONING_EFFORT: "", ...environment });
    const sent: Array<Record<string, unknown>> = [];
    const stored: Array<Record<string, unknown>> = [];
    app = buildApp({
      conversations: {
        saveMessage: async (row: Record<string, unknown>) => {
          if (row.role === "assistant") stored.push(row);
          return "message-1";
        },
        setMessageOutcome: async () => undefined,
        createConversation: async () => "conversation-1",
        getConversationMessages: async () => [{ role: "user", content: "Hogyan mérjem a nitrátot?" }]
      } as unknown as ConversationStore,
      openai: {
        responses: {
          create: async (parameters: Record<string, unknown>) => {
            sent.push(parameters);
            return { output_text: "Csepptesztet használj.", status: "completed", usage: { input_tokens: 9, output_tokens: 7, output_tokens_details: { reasoning_tokens: 4 }, input_tokens_details: { cached_tokens: 2 } } };
          }
        }
      } as unknown as NonNullable<AppDependencies["openai"]>
    });
    const post = (url: string, payload: object) =>
      app!.inject({ method: "POST", url, headers: { authorization: `Bearer ${TOKEN}`, "x-client-key": "question-set-run" }, payload });
    const answer = await post("/v1/chat", { message: "Hogyan mérjem a nitrátot?" });
    assert.equal(answer.statusCode, 200, answer.body);
    await post("/v1/ticket-drafts", { subject: "Szűrő hiba", text: "A 3-as medence szűrője csöpög." });
    assert.equal(sent.length, 2);
    return { chat: sent[0]!, draft: sent[1]!, stored: stored[0]!, reply: answer.json() as { model: string; modelTiming: Record<string, unknown> } };
  }

  it("nothing set: the call has no reasoning key and the limit it had", async () => {
    const { chat, stored, reply } = await ask({});
    assert.equal(chat.model, "gpt-5.1");
    assert.equal("reasoning" in chat, false);
    assert.equal(chat.max_output_tokens, MAX_ANSWER_TOKENS);
    assert.deepEqual([stored.model, reply.model, reply.modelTiming.reasoningEffort], ["gpt-5.1", "gpt-5.1", null]);
  });

  it("the chat moves, the extraction stays, and the row, the reply and the runner's numbers say which model it was", async () => {
    const { chat, draft, stored, reply } = await ask({ CHAT_MODEL: "gpt-6.2-sol", CHAT_REASONING_EFFORT: "medium" });
    assert.equal(chat.model, "gpt-6.2-sol");
    assert.deepEqual(chat.reasoning, { effort: "medium" });
    assert.equal(chat.max_output_tokens, MAX_ANSWER_TOKENS_WITH_REASONING);
    assert.equal(draft.model, "gpt-5.1");
    assert.equal("reasoning" in draft, false);
    assert.deepEqual([stored.model, reply.model], ["gpt-6.2-sol", "gpt-6.2-sol"]);
    const { modelMs, ...counts } = reply.modelTiming;
    assert.equal(typeof modelMs, "number");
    assert.deepEqual(counts, { inputTokens: 9, outputTokens: 7, reasoningTokens: 4, cachedInputTokens: 2, reasoningEffort: "medium" });
  });

  it("a level on no list does not stop the service, and the start-up log is not the only sign: the runner sees the level used", async () => {
    const { chat, reply } = await ask({ CHAT_MODEL: "gpt-6.1-sol", CHAT_REASONING_EFFORT: "nagyon" });
    assert.deepEqual(chat.reasoning, { effort: "low" });
    assert.equal(reply.modelTiming.reasoningEffort, "low");
  });
});
