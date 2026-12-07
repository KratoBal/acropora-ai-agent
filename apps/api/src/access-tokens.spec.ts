import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import {
  AccessTokenConfigError,
  LEGACY_CALLER,
  accessTokenValues,
  callerFor,
  parseAccessTokens
} from "./access-tokens.js";
import {
  INVALID_CLIENT_KEY,
  buildApp,
  type AppDependencies,
  type ConversationStore,
  type RatingStore
} from "./app.js";
import { redactSecrets } from "./redact.js";

/**
 * NAMED ACCESS TOKENS (Security Baseline B43, task b43-ai-nevesitett-tokenek). WHAT TURNS IT RED: a named token is not accepted, or
 * a wrong one is; two callers that send the same x-client-key reach the same conversation or rating key; the legacy token's keys
 * change (its stored conversations would become unreachable); an ambiguous configuration is accepted (two names, one token); a
 * named token value reaches a log line unredacted.
 */
const LIVE = "live-token-0123456789abcdef0123456789";
const STAGE = "stage-token-0123456789abcdef012345678";
const LEGACY = "legacy-token-value";
const env = (tokens?: string, legacy?: string): NodeJS.ProcessEnv => ({
  ...(tokens === undefined ? {} : { API_ACCESS_TOKENS: tokens }),
  ...(legacy === undefined ? {} : { API_ACCESS_TOKEN: legacy })
});

describe("access tokens: parsing", () => {
  it("names each caller; the legacy token is the caller default with no namespace", () => {
    const entries = parseAccessTokens(env(`os-live=${LIVE}, os-stage=${STAGE}`, LEGACY));
    assert.deepEqual(
      entries.map((e) => [e.name, e.namespace]),
      [["os-live", "os-live/"], ["os-stage", "os-stage/"], [LEGACY_CALLER, ""]]
    );
  });

  it("refuses an ambiguous or weak configuration, naming the entry but never the token", () => {
    const cases: [NodeJS.ProcessEnv, RegExp][] = [
      [env(`os-live=${LIVE},os-stage=${LIVE}`), /same token as "os-live"/],
      [env(`os-live=${LIVE},os-live=${STAGE}`), /listed twice/],
      [env(`os-live=short`), /shorter than 32/],
      [env(`os-live`), /expected name=token/],
      [env(`Bad Name=${LIVE}`), /caller name/],
      [env(`default=${LIVE}`), /reserved/],
      [env(`os-live=${LIVE}`, LIVE), /equals the token of "os-live"/]
    ];
    for (const [environment, message] of cases) {
      assert.throws(
        () => parseAccessTokens(environment),
        (error: unknown) =>
          error instanceof AccessTokenConfigError &&
          message.test(error.message) &&
          !error.message.includes(LIVE) &&
          !error.message.includes(STAGE),
        String(message)
      );
    }
  });
});

describe("access tokens: who is calling", () => {
  it("each token names its own caller; anything else is nobody", () => {
    const environment = env(`os-live=${LIVE},os-stage=${STAGE}`, LEGACY);
    assert.equal(callerFor(`Bearer ${LIVE}`, environment)?.name, "os-live");
    assert.equal(callerFor(`Bearer ${STAGE}`, environment)?.name, "os-stage");
    assert.equal(callerFor(`Bearer ${LEGACY}`, environment)?.name, LEGACY_CALLER);
    for (const header of [undefined, "", LIVE, `Bearer ${LIVE}x`, `Bearer ${LIVE.slice(0, -1)}`, `bearer ${LIVE}`, "Bearer "]) {
      assert.equal(callerFor(header, environment), null, String(header));
    }
  });

  it("with only the legacy token set, it behaves as before: that token and nothing else", () => {
    assert.equal(callerFor(`Bearer ${LEGACY}`, env(undefined, LEGACY))?.namespace, "");
    assert.equal(callerFor(`Bearer ${LIVE}`, env(undefined, LEGACY)), null);
    assert.equal(callerFor("Bearer ", env()), null, "no token configured admits nobody");
  });

  it("a broken configuration admits nobody, not even the tokens that were well formed", () => {
    assert.equal(callerFor(`Bearer ${LIVE}`, env(`os-live=${LIVE},broken`, LEGACY)), null);
    assert.equal(callerFor(`Bearer ${LEGACY}`, env(`os-live=${LIVE},broken`, LEGACY)), null);
  });

  it("every named token value is redacted from a log line", () => {
    const environment = env(`os-live=${LIVE},os-stage=${STAGE}`, LEGACY);
    assert.deepEqual(accessTokenValues(environment), [LIVE, STAGE]);
    const line = redactSecrets(`upstream said ${LIVE} and ${STAGE} and ${LEGACY}`, environment);
    assert.ok(!line.includes(LIVE) && !line.includes(STAGE) && !line.includes(LEGACY), line);
  });
});

describe("access tokens: what a caller owns (B43)", () => {
  const saved = { ...process.env };
  before(() => {
    process.env.NODE_ENV = "test";
    process.env.API_ACCESS_TOKEN = LEGACY;
    process.env.API_ACCESS_TOKENS = `os-live=${LIVE},os-stage=${STAGE}`;
    process.env.OPENAI_API_KEY = "test-openai-key";
    delete process.env.ACROPORA_OS_BASE_URL;
    delete process.env.ACROPORA_OS_PRODUCT_SEARCH_TOKEN;
    delete process.env.ACROPORA_OS_AI_SERVICE_TOKEN;
  });
  after(() => {
    process.env = saved;
  });

  const harness = () => {
    const keys: string[] = [];
    const ratingKeys: string[] = [];
    const conversations = {
      createConversation: async (clientKey: string) => {
        keys.push(clientKey);
        return "6f1d0a2c-1b7e-4a3f-9c2d-8b5e4f7a1c30";
      },
      conversationBelongsToClient: async () => true,
      saveMessage: async () => "b2c4d6e8-0a1b-4c3d-8e5f-9a7b6c5d4e3f",
      setMessageOutcome: async () => {},
      getConversationMessages: async () => [{ role: "user", content: "Milyen világítás kell a korallokhoz?" }]
    } as unknown as ConversationStore;
    const ratings = {
      answerIsRatable: async () => false,
      rateAnswer: async () => {
        throw new Error("not reached");
      },
      conversationRatings: async (_id: string, clientKey: string) => {
        ratingKeys.push(clientKey);
        return [];
      }
    } as unknown as RatingStore;
    const openai = {
      responses: { create: async () => ({ output_text: "A modell válasza." }) }
    } as unknown as NonNullable<AppDependencies["openai"]>;
    return { keys, ratingKeys, deps: { conversations, ratings, openai } };
  };

  const send = async (deps: AppDependencies, token: string, url: string, payload?: Record<string, unknown>) => {
    const app = buildApp(deps);
    await app.ready();
    try {
      const response = await app.inject({
        method: payload ? "POST" : "GET",
        url,
        ...(payload ? { payload } : {}),
        headers: { authorization: `Bearer ${token}`, "x-client-key": "os-user:12" }
      });
      return response.statusCode;
    } finally {
      await app.close();
    }
  };

  it("the same x-client-key from two callers is two owners; the legacy caller keeps the bare key", async () => {
    const h = harness();
    const chat = ["/v1/chat", { message: "Milyen világítás kell a korallokhoz?" }] as const;
    assert.deepEqual(
      [await send(h.deps, LIVE, ...chat), await send(h.deps, STAGE, ...chat), await send(h.deps, LEGACY, ...chat)],
      [200, 200, 200]
    );
    assert.deepEqual(h.keys, ["os-live/os-user:12", "os-stage/os-user:12", "os-user:12"]);
  });

  it("the rating route uses the same owner key as the chat route", async () => {
    const h = harness();
    const url = "/v1/conversations/6f1d0a2c-1b7e-4a3f-9c2d-8b5e4f7a1c30/ratings";
    await send(h.deps, STAGE, url);
    await send(h.deps, LEGACY, url);
    assert.deepEqual(h.ratingKeys, ["os-stage/os-user:12", "os-user:12"]);
  });

  it("a key with a slash is refused, so the legacy caller cannot name a namespaced owner (barracuda 68043)", async () => {
    const h = harness();
    const app = buildApp(h.deps);
    await app.ready();
    try {
      for (const token of [LEGACY, STAGE]) {
        const response = await app.inject({
          method: "POST",
          url: "/v1/chat",
          payload: { message: "Milyen világítás kell a korallokhoz?" },
          headers: { authorization: `Bearer ${token}`, "x-client-key": "os-stage/os-user:12" }
        });
        assert.deepEqual([response.statusCode, (response.json() as { error?: string }).error], [400, INVALID_CLIENT_KEY], token);
      }
    } finally {
      await app.close();
    }
    assert.deepEqual(h.keys, []);
  });

  it("a token that is not configured is 401 and makes no conversation", async () => {
    const h = harness();
    const status = await send(h.deps, "not-a-configured-token-0123456789abcd", "/v1/chat", { message: "Szia" });
    assert.deepEqual([status, h.keys], [401, []]);
  });
});
