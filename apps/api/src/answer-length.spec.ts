import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { ANSWER_CUT_EMPTY, ANSWER_CUT_NOTE, MAX_ANSWER_CHARACTERS, MAX_ANSWER_TOKENS, wholeAnswer } from "./answer-length.js";
import { DOSE_GUARD_FALLBACK } from "./answer-dose-guard.js";
import { buildApp, type AppDependencies, type ConversationStore } from "./app.js";

/*
  THE LENGTH OF AN ANSWER (barracuda on #164; acrobot 80248). WHAT TURNS IT RED: an answer as long as the longest one stored is touched; a stopped answer goes out
  with its half sentence, or with a title that has nothing under it; the guards judge another text than the customer gets; the model call has no limit.
*/
const STOPPED = "max_output_tokens";
const cutTo = (kept: string) => `${kept}\n\n${ANSWER_CUT_NOTE}`;

describe("what is left of an answer that was stopped", () => {
  it("a finished answer is not touched, not even one as long as the longest ever measured", () => {
    const longest = "Az Energy koralltáp.\n".repeat(377).slice(0, 7910) + ":";
    assert.deepEqual(wholeAnswer(longest, null), { text: longest, cut: null });
    const atTheLimit = "a".repeat(MAX_ANSWER_CHARACTERS);
    assert.deepEqual(wholeAnswer(atTheLimit, null), { text: atTheLimit, cut: null });
    // twice the longest answer and the largest call measured before the limit
    assert.ok(MAX_ANSWER_CHARACTERS >= 2 * 7910 && MAX_ANSWER_TOKENS >= 2 * 2706);
  });

  for (const [name, text, kept] of [
    ["the last line goes, even if a sentence in it looks whole", "Mérd meg a nitrátot.\n- Adagolj belőle. Naponta 5 ml", "Mérd meg a nitrátot."],
    ["a title and a colon without their text go too", "Mérd meg a nitrátot.\n\n### Adagolás\n**Napi adag:**\n- **Reggel**\nEnnyit adj:\n- 0", "Mérd meg a nitrátot."],
    ["a line that ends in a comma goes on in the lost one", "Mérd meg a nitrátot.\nAdagolj naponta 0,5 ml-t 100 literre,\nde csak akkor, ha a fosz", "Mérd meg a nitrátot."],
    ["a rule or an empty table row is no text", "Mérd meg a nitrátot.\n---\n| | |\n- fél", "Mérd meg a nitrátot."],
    ["one line: after the last whole sentence", "Mérd meg a nitrátot. Ne adagolj többet! Utána naponta 0.", "Mérd meg a nitrátot. Ne adagolj többet!"],
    ["one line: a point after a number or a short word ends nothing", "Mérd meg a nitrátot. Adj hozzá kb. 5 ml-t 100. literre max. a", "Mérd meg a nitrátot."]
  ] as const)
    it(name, () => assert.deepEqual(wholeAnswer(text, STOPPED), { text: cutTo(kept), cut: STOPPED }));

  it("nothing whole was said: a sentence of our own", () => {
    for (const text of ["", "  \n", "Naponta 0,5 ml", "### Adagolás\nNaponta 5", "Napi adag:\n- 5 ml"])
      assert.deepEqual(wholeAnswer(text, "unknown"), { text: ANSWER_CUT_EMPTY, cut: "unknown" }, text);
  });

  it("over the limit it is cut the same way, without the provider's word", () => {
    const line = "Az Energy koralltáp, 5 ml-t";
    const { text, cut } = wholeAnswer(`${line}\n`.repeat(2_000), null);
    assert.equal(cut, "max_characters");
    assert.ok(text.length <= MAX_ANSWER_CHARACTERS + ANSWER_CUT_NOTE.length + 2);
    for (const kept of text.slice(0, -ANSWER_CUT_NOTE.length).trimEnd().split("\n")) assert.equal(kept, line);
  });

  it("is quick on whatever comes", () => {
    const started = performance.now();
    for (const unit of [" ", "*", ":", "a", "a.", "aaaa. ", "**a", ": ", "| ", "# ", "\n", ":\n", " \n", "- **a**\n"])
      for (const end of ["", "x", ":", "\n"]) wholeAnswer(unit.repeat(200_000 / unit.length) + end, STOPPED);
    assert.ok(performance.now() - started < 3_000);
  });
});

describe("through the route", () => {
  const TOKEN = "t".repeat(40);
  const saved = { ...process.env };
  let app: ReturnType<typeof buildApp> | null = null;
  afterEach(async () => {
    await app?.close();
    app = null;
    process.env = { ...saved };
  });

  async function ask(response: Record<string, unknown>) {
    Object.assign(process.env, { NODE_ENV: "test", API_ACCESS_TOKEN: TOKEN, OPENAI_API_KEY: "test-openai-key" });
    const stored: string[] = [];
    const sent: { max_output_tokens?: number }[] = [];
    app = buildApp({
      conversations: {
        saveMessage: async ({ role, content }: { role: string; content: string }) => {
          if (role === "assistant") stored.push(content);
          return "message-1";
        },
        setMessageOutcome: async () => undefined,
        createConversation: async () => "conversation-1",
        getConversationMessages: async () => [{ role: "user", content: "Hogyan mérjem a nitrátot?" }]
      } as unknown as ConversationStore,
      openai: {
        responses: {
          create: async (params: { max_output_tokens?: number }) => {
            sent.push(params);
            return response;
          }
        }
      } as unknown as NonNullable<AppDependencies["openai"]>
    });
    const answer = await app.inject({
      method: "POST",
      url: "/v1/chat",
      headers: { authorization: `Bearer ${TOKEN}`, "x-client-key": "question-set-run" },
      payload: { message: "Hogyan mérjem a nitrátot?" }
    });
    assert.equal(answer.statusCode, 200, answer.body);
    return { answer: (answer.json() as { answer: string }).answer, stored, sent };
  }
  const stopped = (output_text: string) => ({ output_text, status: "incomplete", incomplete_details: { reason: STOPPED } });

  it("the call has its limit, and a finished answer goes out as it is", async () => {
    const { answer, sent } = await ask({ output_text: "Csepptesztet használj.", status: "completed" });
    assert.equal(answer, "Csepptesztet használj.");
    assert.equal(sent[0]?.max_output_tokens, MAX_ANSWER_TOKENS);
  });

  it("a stopped answer goes out and is stored without its half sentence", async () => {
    const { answer, stored } = await ask(stopped("Csepptesztet használj.\n- Utána naponta 5 ml nitrát"));
    assert.equal(answer, cutTo("Csepptesztet használj."));
    assert.deepEqual(stored, [answer]);
  });

  it("a dose in the part that stays is still refused", async () => {
    const { answer } = await ask(stopped("Adagolj naponta 5 ml-t 100 literre.\nUtána mérj"));
    assert.equal(answer, DOSE_GUARD_FALLBACK);
  });
});
