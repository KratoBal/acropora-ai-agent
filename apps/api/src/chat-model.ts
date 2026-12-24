import { MAX_ANSWER_TOKENS, MAX_ANSWER_TOKENS_WITH_REASONING } from "./answer-length.js";

/**
 * THE MODEL OF THE CUSTOMER'S ANSWER, AND HOW MUCH IT THINKS (acrobot 80392): its own two variables, so the answer can move to another model while the extraction endpoints
 * stay on `OPENAI_MODEL`. With both empty the call is what it was: `OPENAI_MODEL`, and no reasoning parameter at all.
 *
 * A MODEL NAMED HERE THINKS AT "low" UNLESS TOLD OTHERWISE: left out, the provider's own default would decide, and more thinking is more seconds inside the 40-second limit
 * of the call. To call a named model without the parameter's effect, say "none" where the model takes it (gpt-6.2-sol does not).
 */
export const CHAT_MODEL_ENV = "CHAT_MODEL";
export const CHAT_REASONING_EFFORT_ENV = "CHAT_REASONING_EFFORT";

/** What the provider's models take, each model a part of it. A level the model refuses is the provider's 400, and the customer gets the usual failure. */
export const REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export interface ChatModel {
  model: string;
  /** null: the parameter is not sent. */
  effort: ReasoningEffort | null;
  /** THE PROVIDER COUNTS REASONING IN THE OUTPUT TOKENS, so a model that thinks gets the room for it on top of the answer's. */
  maxOutputTokens: number;
  /** A level that is on no list: the default stands in for it, and the start-up log says so. A typo must not take the chat down. */
  unknownEffort: string | null;
}

export function chatModel(env: NodeJS.ProcessEnv = process.env): ChatModel {
  const own = env[CHAT_MODEL_ENV]?.trim() || null;
  const asked = env[CHAT_REASONING_EFFORT_ENV]?.trim().toLowerCase() || null;
  const known = REASONING_EFFORTS.find((level) => level === asked) ?? null;
  const effort = known ?? (own === null ? null : "low");
  return {
    model: own ?? (env.OPENAI_MODEL?.trim() || "gpt-5.1"),
    effort,
    maxOutputTokens: effort === null || effort === "none" ? MAX_ANSWER_TOKENS : MAX_ANSWER_TOKENS_WITH_REASONING,
    unknownEffort: asked !== null && known === null ? asked : null
  };
}

/** The two parameters of the call; without a level the reasoning key is not there at all. The SDK's type knows fewer levels than the provider. */
export function reasoningOf(chosen: ChatModel): { reasoning?: { effort: "low" } } {
  return chosen.effort === null ? {} : { reasoning: { effort: chosen.effort as "low" } };
}

/** The part of the output that was thinking and the part of the input read from the cache: both have their own weight in the price. null: the provider did not say. */
export function tokenDetails(response: unknown): { reasoningTokens: number | null; cachedInputTokens: number | null } {
  const usage = (response as { usage?: { output_tokens_details?: { reasoning_tokens?: unknown }; input_tokens_details?: { cached_tokens?: unknown } } | null } | null)?.usage;
  const count = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null);
  return { reasoningTokens: count(usage?.output_tokens_details?.reasoning_tokens), cachedInputTokens: count(usage?.input_tokens_details?.cached_tokens) };
}
