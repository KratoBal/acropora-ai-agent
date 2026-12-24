import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import type OpenAI from "openai";
import { pool } from "./db.js";
import { callerFor, isShopCaller } from "./access-tokens.js";
import {
  conversationBelongsToClient,
  createConversation,
  getConversationMessages,
  maskUserMessage,
  saveMessage,
  setMessageOutcome,
  type MessageUsage
} from "./conversations.js";
import { findContact } from "./contact-mask.js";
import { contactRequestConfig, handOverContact } from "./contact-request.js";
import {
  CONTACT_FORWARDED_ANSWER,
  CONTACT_NOT_FORWARDED_ANSWER,
  CONTACT_OFFER_FOLLOWUP_INSTRUCTIONS,
  CONTACT_ASK_KIND,
  CONTACT_OFFER_KIND,
  CONTACT_REQUEST_MODEL_LABEL,
  contactFlowActive,
  maskHandedOver,
  opensContactReply,
  withContactOffer
} from "./contact-request-flow.js";
import {
  aiProviderFailure,
  aiProviderLimits,
  createAiClient
} from "./ai-provider.js";
import { CHAT_DEADLINE_ERROR, chatDeadlineMs, type ChatDeadline, withChatDeadline } from "./chat-deadline.js";
import { ANSWER_ORDER_INSTRUCTIONS } from "./answer-order.js";
import { GLOSSARY_INSTRUCTIONS } from "./glossary.js";
import { createDatabaseGlossaryAdmin, parseGlossarySave, type GlossaryAdmin } from "./glossary-admin.js";
import { createGlossaryProvider, DEFAULT_TTL_MS, type GlossaryProvider } from "./glossary-provider.js";
import { GlossaryVersionConflict, validateGlossaryEntries } from "./glossary-store.js";
import { instructionsVersion } from "./instructions-version.js";
import { LIVE_DATA_INSTRUCTIONS } from "./live-data.js";
import { FALSE_PREMISE_INSTRUCTIONS } from "./answer-false-premise.js";
import { RECOMMENDATION_INSTRUCTIONS } from "./answer-recommendation.js";
import { SPECIES_NAME_INSTRUCTIONS } from "./answer-species-name.js";
import { doseGuardDebugOn, namesDoseSentenceTo } from "./question-set-client.js";
import { NO_PRODUCT_CONTEXT_INSTRUCTIONS } from "./no-product-context.js";
import {
  productContextInstructions,
  productContextSummary,
  unreviewedDoses
} from "./product-context.js";
import {
  DOSING_EXTRACTION_INSTRUCTIONS,
  dosingExtractionInput,
  guardDosingAnswer,
  parseDosingRequest
} from "./dosing-extraction.js";
import {
  guardProductFields,
  parseProductFieldRequest,
  productFieldInput,
  productFieldInstructions
} from "./product-field-extraction.js";
import {
  CLAIM_EXTRACTION_PROMPT_VERSION,
  CLAIMS_AS_JSON,
  claimExtractionInput,
  claimExtractionInstructions,
  guardClaims,
  parseClaimRequest
} from "./claim-extraction.js";
import {
  TICKET_DRAFT_AS_JSON,
  TICKET_DRAFT_PROMPT_VERSION,
  guardTicketDraft,
  parseTicketDraftRequest,
  ticketDraftInput,
  ticketDraftInstructions
} from "./ticket-draft.js";
import {
  FIGURE_BODY_LIMIT,
  FIGURE_CLAIM_EXTRACTION_PROMPT_VERSION,
  figureClaimInput,
  figureClaimInstructions,
  guardFigureClaims,
  parseFigureRequest
} from "./figure-claim-extraction.js";
import {
  MEDIA_TAGS_BODY_LIMIT,
  droppedKeyReport,
  guardMediaTags,
  mediaTagInput,
  mediaTagInstructions,
  mediaTagModel,
  mediaTagsPromptVersion,
  parseMediaTagRequest,
  type ObservedDrop
} from "./media-tags.js";
import {
  KNOWLEDGE_ANSWER_PROMPT_VERSION,
  guardKnowledgeAnswer,
  knowledgeAnswerInput,
  knowledgeAnswerInstructions,
  parseKnowledgeAnswerRequest
} from "./knowledge-answer.js";
import {
  RESEARCH_QUERIES_PROMPT_VERSION,
  RESEARCH_SUMMARY_PROMPT_VERSION,
  guardResearchQueries,
  guardResearchSummary,
  parseResearchQuestion,
  parseSummaryRequest,
  researchQueriesInstructions,
  researchSummaryInput,
  researchSummaryInstructions
} from "./research-draft.js";
import { CONTACT_PLACEHOLDER, maskContacts, maskContactsEnabled } from "./contact-mask.js";
import { mayAskADose, outcomeForDoseGuard, searchProductsForTurn, wantsARecommendation, whatItNames } from "./product-search-earlier.js";
import { searchProducts } from "./product-search.js";
import {
  parseShopRequest,
  productsOfAnswer,
  shopConversations,
  shopEarlierQuestions,
  shopInstructions,
  shopOfferSource,
  shopSearch
} from "./shop-channel.js";
import { classifyRequest, type RecentTurn } from "./request-prefilter.js";
import {
  PREFILTER_MODEL_LABEL,
  localAnswerFor,
  prefilterEnabled
} from "./request-prefilter-answers.js";
import {
  COLLEAGUE_OFFER_FOLLOWUP_INSTRUCTIONS,
  customerTurnCount,
  OFFTOPIC_SERIES_FIRM_AT,
  offTopicSeries,
  shouldOfferColleague,
  withColleagueOffer
} from "./request-prefilter-turns.js";
import { safeErrorSummary } from "./redact.js";
import { wholeAnswer } from "./answer-length.js";
import { CHAT_REASONING_EFFORT_ENV, chatModel, reasoningOf, tokenDetails } from "./chat-model.js";
import { DOSE_GUARD_FALLBACK, DOSE_WHICH_PRODUCT, withoutDoseSentences, withoutDoseTalk, answerSize } from "./answer-dose-guard.js";
import {
  DOSE_REWRITE_FIRST_CALL_AT_MOST_MS,
  DOSE_REWRITE_TIMEOUT_MS,
  doseRewriteNote,
  type DoseRewriteOutcome
} from "./dose-rewrite.js";
import {
  LINK_GUARD_FALLBACK,
  LINK_RULE_INSTRUCTIONS,
  guardAnswerLinks,
  linkRuleMode,
  type LinkRuleMode
} from "./answer-link-guard.js";
import { readLinkSources, type LinkSourcesRead } from "./link-sources.js";
import { colleagueOfferActive } from "./colleague-offer-setting.js";
import { readOffTopicThreshold } from "./offtopic-threshold.js";
import {
  guardRecommendationText,
  MEASUREMENT_RECOMMENDATION_INSTRUCTIONS,
  measurementRecommendationInput,
  parseRecommendationRequest
} from "./measurement-recommendation.js";
import {
  addedByDraft,
  LAB_LETTER_INSTRUCTIONS,
  labLetterInput,
  parseLabLetterRequest
} from "./lab-letter.js";
import { buildTime, buildVersion } from "./build-version.js";
import {
  answerIsRatable,
  conversationRatings,
  isRatingAxis,
  isRatingForAxis,
  rateAnswer,
  RATING_AXES,
  RATINGS_BY_AXIS,
  type RatingAxis,
  type StoredRating
} from "./evaluations.js";
import {
  customerChatFields,
  customerChatInstructions,
  conversationSubject,
  customerContextErrorBody,
  resolveCustomerContext,
  type CustomerContextResult,
  type CustomerContextSuccess
} from "./customer-context.js";

const ASSISTANT_INSTRUCTIONS =
  "You are the Acropora marine aquarium assistant. Answer in Hungarian, clearly and safely. Use the previous conversation context. Do not invent measurements or diagnoses.";

/**
 * The fixed part of the instructions, in the order the model gets it: the base, the answer order (in every product
 * context branch, t-20261116-ai-utasitas-hangolas), the live-data rule (card 7a5ea203), the glossary and the
 * purchase-recommendation rule (card 355f7286), the non-existent-product rule (cards c3f7aa01, 48d8229a, e2a5c8e6) and the hard-coral species-name rule (card 2aa6c8fb). All unconditional; the version stored with each model answer is
 * taken from exactly these.
 */
function fixedInstructions(glossary: string = GLOSSARY_INSTRUCTIONS): readonly string[] {
  return [
    ASSISTANT_INSTRUCTIONS,
    ANSWER_ORDER_INSTRUCTIONS,
    LIVE_DATA_INSTRUCTIONS,
    glossary,
    RECOMMENDATION_INSTRUCTIONS,
    FALSE_PREMISE_INSTRUCTIONS,
    SPECIES_NAME_INSTRUCTIONS
  ];
}

/**
 * The version of the fixed text WITH the glossary the model is told (card 7a5ea203, B2): the glossary is stored, versioned data, so the
 * text (and its hash) follow the stored list, not only the commit. Stored with every model answer (`messages.instructions_version`), see
 * instructions-version.ts.
 */
export function instructionsVersionOf(glossary: string): string {
  return instructionsVersion(fixedInstructions(glossary));
}

/** The version with the code-constant glossary: what a service with no stored list (or no database) answers under. */
export const INSTRUCTIONS_VERSION = instructionsVersionOf(GLOSSARY_INSTRUCTIONS);


/**
 * The complete instruction text handed to the model.
 *
 * Assembled by a function rather than inline in the route so that "the model
 * is told which mode it is in" can be asserted. It is the requirement of this
 * change, and a requirement that only exists inside a request handler is a
 * requirement nobody measures.
 */
export { NO_PRODUCT_CONTEXT_INSTRUCTIONS };

export function chatInstructions(
  resolution: CustomerContextSuccess,
  productContext: string,
  options: {
    colleagueOfferActive?: boolean;
    /** The contact request is on (slice 4c): the model is told to ask for the contact instead of saying a colleague cannot be reached. */
    contactRequestActive?: boolean;
    linkRule?: LinkRuleMode;
    /** The glossary text the model is told (the stored list, B2); absent: the code constant. */
    glossary?: string;
    /** A webshop's customer (`shop-channel.ts`): told in the place of the customer context, which a shop never sends. */
    shop?: string;
  } = {}
): string {
  return [
    // FELTETEL NELKUL, es a helye sem veletlen: az elo adat es a szojegyzek nyelvi
    // szabaly, tehat a szemely-blokk mellett all, NEM a termekkontextus agai
    // kozott. Ott egy uzemzavar csendben elvinne oket is.
    ...fixedInstructions(options.glossary),
    // R1 of the link rule (card 9d060f5c): told under `log` and `enforce`, absent
    // under `off`, so the default keeps the prompt what it was.
    ...((options.linkRule ?? "off") === "off" ? [] : [LINK_RULE_INSTRUCTIONS]),
    productContext,
    options.shop ?? customerChatInstructions(resolution),
    // Only while the colleague offer is made (see request-prefilter-turns.ts); with the switch off the instructions are unchanged.
    ...(options.colleagueOfferActive
      ? [
          options.contactRequestActive
            ? CONTACT_OFFER_FOLLOWUP_INSTRUCTIONS
            : COLLEAGUE_OFFER_FOLLOWUP_INSTRUCTIONS
        ]
      : [])
  ].join("\n\n");
}

/**
 * The token counts out of a provider answer, if it carried any.
 *
 * WRITTEN DEFENSIVELY ON PURPOSE, and this is the part worth reading. The
 * usage block is the provider's, not ours: it can be absent, it can arrive
 * with a different set of fields after an SDK upgrade, and it can hold
 * something that is not a number. None of that is a reason to fail a chat
 * answer the caller is already waiting for - the answer is the product, the
 * accounting is a note in the margin.
 *
 * So every field is read one by one and only kept if it really is a finite
 * number. Anything else becomes `undefined`, which the column stores as NULL:
 * "we do not know", which is true, rather than zero, which would claim the
 * call was free.
 *
 * `undefined` for the whole object when nothing usable came back, so the
 * caller writes three NULLs and moves on.
 */
export function readUsage(response: unknown): MessageUsage | undefined {
  const usage = (response as { usage?: unknown })?.usage;

  if (!usage || typeof usage !== "object") return undefined;

  const source = usage as Record<string, unknown>;

  const count = (key: string): number | undefined => {
    const value = source[key];

    return typeof value === "number" && Number.isFinite(value)
      ? value
      : undefined;
  };

  const parsed: MessageUsage = {
    inputTokens: count("input_tokens"),
    outputTokens: count("output_tokens"),
    totalTokens: count("total_tokens")
  };

  return parsed.inputTokens === undefined &&
    parsed.outputTokens === undefined &&
    parsed.totalTokens === undefined
    ? undefined
    : parsed;
}

/** The counts of the answer's call, and of its rewrite where one came back; a count either call did not send is null, never a part of the sum. */
function timingOfCalls(first: unknown, second: unknown) {
  const of = (response: unknown) => ({
    inputTokens: readUsage(response)?.inputTokens ?? null,
    outputTokens: readUsage(response)?.outputTokens ?? null,
    ...tokenDetails(response)
  });
  const one = of(first);
  if (second === undefined) return one;
  const two = of(second);
  const sum = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);
  return {
    inputTokens: sum(one.inputTokens, two.inputTokens),
    outputTokens: sum(one.outputTokens, two.outputTokens),
    reasoningTokens: sum(one.reasoningTokens, two.reasoningTokens),
    cachedInputTokens: sum(one.cachedInputTokens, two.cachedInputTokens)
  };
}

/** The stored cost of an answer that took two model calls. */
function addUsage(first: MessageUsage | undefined, second: MessageUsage | undefined): MessageUsage | undefined {
  if (!first || !second) return first ?? second;
  const sum = (a?: number, b?: number) => (a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0));
  return {
    inputTokens: sum(first.inputTokens, second.inputTokens),
    outputTokens: sum(first.outputTokens, second.outputTokens),
    totalTokens: sum(first.totalTokens, second.totalTokens)
  };
}

/**
 * The conversation storage the chat route uses.
 *
 * Named as a type so a test can hand the route a stand-in and drive the whole
 * handler, model call included. Before this existed, every route test had to
 * stop at the first database call, which left the last third of the handler -
 * the part that decides what the model is told - with no test going through it
 * at all. That is not a hypothetical gap: the clause about our own catalogue
 * was written, exported and asserted, and the route never called it.
 */
export interface ConversationStore {
  createConversation(clientKey: string, subject: string): Promise<string>;
  conversationBelongsToClient(
    conversationId: string,
    clientKey: string,
    subject: string
  ): Promise<boolean>;
  saveMessage(input: {
    conversationId: string;
    role: "user" | "assistant" | "system";
    content: string;
    model?: string;
    usage?: MessageUsage;
    localKind?: "contact_offer" | "contact_ask";
    instructionsVersion?: string;
    glossaryVersion?: number | null;
  }): Promise<string>;
  setMessageOutcome(messageId: string, outcome: string): Promise<void>;
  /** The stored customer message with its contact replaced, after the OS recorded the request (slice 4c). */
  maskUserMessage(messageId: string, maskedContent: string): Promise<void>;
  getConversationMessages(
    conversationId: string,
    limit?: number
  ): Promise<
    Array<{
      role: "user" | "assistant" | "system";
      content: string;
      localKind?: string | null;
    }>
  >;
}

const databaseConversationStore: ConversationStore = {
  createConversation,
  conversationBelongsToClient,
  saveMessage,
  setMessageOutcome,
  maskUserMessage,
  getConversationMessages
};

/**
 * Where a judgement about an answer is written and read back.
 *
 * Separate from the conversation store rather than folded into it, because
 * they answer to different things: one is the transcript, the other is what
 * somebody thought of it. A rating can be replaced and a message cannot.
 */
export interface RatingStore {
  answerIsRatable(messageId: string, clientKey: string): Promise<boolean>;
  rateAnswer(input: {
    messageId: string;
    axis: RatingAxis;
    rating: string;
    ratedBy: string;
  }): Promise<StoredRating>;
  conversationRatings(
    conversationId: string,
    clientKey: string
  ): Promise<StoredRating[]>;
}

const databaseRatingStore: RatingStore = {
  answerIsRatable,
  rateAnswer,
  conversationRatings
};

/**
 * What may be substituted when the app is built.
 *
 * All three default to the real thing, so production wiring is unchanged and
 * there is no test-only branch inside a handler.
 */
/**
 * Just enough of a logger for Fastify, and for a test to read back.
 *
 * Typed here rather than imported from pino because what matters is the shape
 * the route calls, not the implementation behind it.
 */
export interface AppLogger {
  info(payload: unknown, message?: string): void;
  error(payload: unknown, message?: string): void;
  warn(payload: unknown, message?: string): void;
  debug(payload: unknown, message?: string): void;
  fatal(payload: unknown, message?: string): void;
  trace(payload: unknown, message?: string): void;
  child(bindings: unknown): AppLogger;
  level: string;
  silent(payload: unknown, message?: string): void;
}

interface ChatBody {
  message?: string;
  conversationId?: string;
  /** Only from a shop, with the rest of what `parseShopRequest` reads. */
  history?: unknown;
}

export interface AppDependencies {
  openai?: OpenAI;
  conversations?: ConversationStore;
  ratings?: RatingStore;
  /**
   * Substituted so a test can read back what a log line was GIVEN.
   *
   * The upstream failure branch redacts the provider's error before logging
   * it, and that redaction was the one claim in this service nothing held in
   * place: `safeErrorSummary` is covered from every angle, but the line that
   * calls it was not, so putting the raw error object back would have left
   * every test green. Reaching the branch is not enough - the assertion needs
   * the payload.
   */
  logger?: AppLogger;
  /**
   * The liveness check the health route runs against the database.
   *
   * Substitutable for the same reason the rest of this object is: without it
   * no test can reach the health response at all, because the real query
   * needs a database. A version field nobody can assert is a field nobody
   * should trust.
   */
  databaseCheck?: () => Promise<void>;
  /**
   * The customer lookup against the Acropora OS.
   *
   * Substitutable so a test can drive a CUSTOMER chat through the route: with
   * the real lookup and no OS configured, every request with a customer
   * header stops at 502, and the conversation-ownership check behind it
   * could not be reached by any test.
   */
  resolveCustomer?: (rawCustomerId: unknown) => Promise<CustomerContextResult>;
  /**
   * Where the glossary text comes from (card 7a5ea203, B2). Substitutable so a test can serve a stored list, a failing read or the
   * constants through the real routes. Default: the stored list from the database when one is configured, else the code constants.
   */
  glossary?: GlossaryProvider;
  /**
   * The glossary's history and write path (card 7a5ea203, C1). Substitutable for a test; the default is the database when one is configured,
   * else none (the routes answer 503: with no database there is nothing to write to).
   */
  glossaryAdmin?: GlossaryAdmin | null;
}

/** The longest client key kept (the caller's key is stored with every conversation). */
export const CLIENT_KEY_MAX_LENGTH = 128;
/** A 400's body for an `x-client-key` that is there but is not a key. */
export const INVALID_CLIENT_KEY = "invalid x-client-key";
/**
 * A 400's body for a missing `x-client-key` (card 360f42ca, barracuda 49158 after #85). There was a shared fallback key for a
 * caller that sent none; every caller that can reach the chat (the OS, since card 7a5ea203) sends its own, so the fallback only
 * kept one door open: any token holder without a key would share one set of conversations. Missing is now refused like invalid,
 * with its own word, so the caller can tell which of the two it is.
 */
export const MISSING_CLIENT_KEY = "missing x-client-key";

/**
 * Builds the HTTP application without starting it.
 *
 * Split out of `server.ts` so that a test can drive the real routes with
 * `app.inject()`. It is not cosmetic: the wiring between a route and the code
 * it calls is exactly the part a hand-built unit test cannot reach, and on the
 * OS side of this same feature that gap hid a defect that would have stopped
 * the whole API from booting.
 *
 * `server.ts` stays the entry point, so the container still runs
 * `node dist/server.js`.
 */
export function buildApp(dependencies: AppDependencies = {}) {
  const limits = aiProviderLimits();
  /** What stores; the chat route goes through `conversations`, which for a shop is this one without the text. */
  const storedConversations =
    dependencies.conversations ?? databaseConversationStore;
  const ratings = dependencies.ratings ?? databaseRatingStore;
  const glossaryAdmin =
    dependencies.glossaryAdmin !== undefined
      ? dependencies.glossaryAdmin
      : process.env.DATABASE_URL
        ? createDatabaseGlossaryAdmin(pool)
        : null;
  const glossary =
    dependencies.glossary ??
    createGlossaryProvider({
      // no database configured (a test, a process started by hand): the code constants
      db: process.env.DATABASE_URL ? pool : null,
      onError: (error) =>
        app.log.warn(
          { error: error instanceof Error ? error.message : String(error) },
          "the stored glossary could not be read; the last good list or the code constants are in use"
        )
    });
  const resolveCustomer =
    dependencies.resolveCustomer ??
    ((rawCustomerId: unknown) => resolveCustomerContext(rawCustomerId));
  const databaseCheck =
    dependencies.databaseCheck ??
    (async () => {
      await pool.query("SELECT 1");
    });

  const app = Fastify({
    ...(dependencies.logger
      ? { loggerInstance: dependencies.logger }
      : { logger: process.env.NODE_ENV !== "test" }),
    trustProxy: true,
    /**
     * The net under the ladder, not a step on it.
     *
     * It closes the connection without an HTTP answer, so it must never be
     * what fires in normal operation - the model call gives up five seconds
     * earlier and says so. This is here for a handler stuck somewhere the
     * model timeout cannot reach, the database being the obvious one.
     */
    connectionTimeout: limits.connectionTimeoutMs
  });

  /**
   * Both limits are passed explicitly, even though one of them happens to
   * match a default we could have inherited. An inherited default is not a
   * decision: it can change with the next version of the SDK, and nobody would
   * notice until a request started taking three times as long.
   */
  const openai = dependencies.openai ?? createAiClient(limits);

  const rateLimitPerMinute = 20;
  /**
   * Higher than the chat ceiling, and on its own budget.
   *
   * Rating is a click, not a model call: someone working through a list of
   * test questions rates far more often than they ask, and changing a mind
   * costs another write. Sharing the chat bucket would mean the judgements
   * eat the allowance for the questions.
   */
  const ratingLimitPerMinute = 60;
  const rateWindowMs = 60_000;

  const rateBuckets = new Map<
    string,
    { startedAt: number; count: number }
  >();

  /**
   * THE ADDRESS'S CEILING OVER THE PER-KEY ALLOWANCE (barracuda on #109, acrobot 54577). Per client key a caller has 20 a
   * minute; until #109 the address's 20 was also the whole OS's cap towards the model, and with keys it is gone. A
   * caller that goes wrong (a loop, or one calling in many users' names, the key being the token holder's word) would
   * spend the model's budget times the number of keys. 120 a minute per address is well above today's peak and
   * still catches a runaway caller.
   */
  const addressCeilingPerMinute = 120;
  let lastSweep = 0;

  /**
   * THE BUCKETS EXPIRE (barracuda on #109): per key the map grows with every new caller, and a bucket's window
   * restarted but its entry stayed. Once a window, the buckets whose window has ended are dropped.
   */
  function sweepRateBuckets(now: number): void {
    if (now - lastSweep < rateWindowMs) return;
    lastSweep = now;
    for (const [key, bucket] of rateBuckets) if (now - bucket.startedAt >= rateWindowMs) rateBuckets.delete(key);
  }

  /** Whether `key` has room for one more within its window, without spending it. */
  function hasRoom(key: string, limit: number, now: number): boolean {
    const current = rateBuckets.get(key);
    return !current || now - current.startedAt >= rateWindowMs || current.count < limit;
  }

  /**
   * Spends one from every bucket, or from none: a request refused by one limit does not use up another's room.
   */
  function consumeRateLimits(entries: readonly (readonly [key: string, limit: number])[]): boolean {
    const now = Date.now();
    sweepRateBuckets(now);
    if (!entries.every(([key, limit]) => hasRoom(key, limit, now))) return false;
    for (const [key, limit] of entries) consumeRateLimit(key, limit);
    return true;
  }

  function consumeRateLimit(
    key: string,
    limit = rateLimitPerMinute
  ): boolean {
    const now = Date.now();
    sweepRateBuckets(now);
    const current = rateBuckets.get(key);

    if (!current || now - current.startedAt >= rateWindowMs) {
      rateBuckets.set(key, {
        startedAt: now,
        count: 1
      });

      return true;
    }

    if (current.count >= limit) {
      return false;
    }

    current.count += 1;
    return true;
  }

  /**
   * The shared token, checked in one place.
   *
   * It was inline in the chat handler while there was one handler. A second
   * route copying the comparison is how two gates end up subtly different -
   * and the weaker of the two is the one that decides.
   */
  function tokenIsValid(authorization: string | undefined): boolean {
    // B43: one of the named tokens (API_ACCESS_TOKENS) or the legacy API_ACCESS_TOKEN; access-tokens.ts
    const caller = callerFor(authorization);
    // A WEBSHOP'S TOKEN OPENS THE CHAT AND NOTHING ELSE (barracuda 80793): it lives in an application that faces the internet, and the other routes
    // write the glossary everybody's answers are made under, or start other model calls. Refused here, so a route added later is closed to it by itself.
    return caller !== null && !isShopCaller(caller.name);
  }

  /**
   * THE KEY A CONVERSATION, A RATING AND A RATE BUCKET ARE KEPT UNDER (B43): the caller's client key, inside the namespace of the
   * token that sent it. Two callers with the same client key (the stage OS is a copy of the live user ids, so `os-user:12` exists in
   * both) no longer share a conversation or an allowance. The legacy token's namespace is empty, so its keys are unchanged.
   */
  function ownerKeyOf(request: { headers: Record<string, unknown> }): string | null {
    const key = clientKeyOf(request.headers["x-client-key"]);
    if (key === null) return null;
    const caller = callerFor(request.headers.authorization as string | undefined);
    return `${caller?.namespace ?? ""}${key}`;
  }

  const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  /**
   * Which caller a conversation and its ratings belong to.
   *
   * Read the same way by both routes on purpose: ownership is only a boundary
   * if the two sides of it agree on what the key is. A rating route that
   * defaulted differently would accept writes against conversations the chat
   * route would refuse to continue.
   */
  function clientKeyOf(header: unknown): string | null {
    // no shared fallback any more (card 360f42ca): a missing header is refused like one that is not a key (empty or blank, not a
    // single string, longer than the limit); never quietly a shared key, never cut to a prefix that could equal another caller's
    // and no "/" (B43, barracuda 68043): a named caller's keys are "<name>/<key>" and the legacy caller's are bare, so a legacy key
    // "os-stage/os-user:12" would equal the stage caller's "os-user:12". Today's senders never use one: the OS sends
    // `os-user:<id>`, the question-set runner `question-set-run`.
    if (header === undefined) return null;
    return typeof header === "string" &&
      header.trim().length > 0 &&
      header.length <= CLIENT_KEY_MAX_LENGTH &&
      !header.includes("/")
      ? header
      : null;
  }

  /**
   * WHOSE ALLOWANCE A CHAT OR A RATING SPENDS: the caller's client key when it sends a valid one, the address only
   * without it (acrobot 54567, t-20261117-ai-rate-limit-kulcs). The live OS and the fleet reach this service from the same
   * host, so per address every OS user and the question-set runner shared one 20 a minute: the runner's morning run of
   * 2026-11-17 waited out two 429s while sending four or five questions a minute. A client key is one caller (an OS user is
   * `os-user:<id>`, the runner `question-set-run`); the prefixes keep a key from ever naming an address's bucket.
   */
  function rateKeyOf(request: { ip: string; headers: Record<string, unknown> }): string {
    const key = ownerKeyOf(request);
    return key === null ? `ip:${request.ip}` : `client:${key}`;
  }

  /** The buckets a chat spends: its own (key or address) and, with a key, its address's ceiling as well. */
  function chatRateBuckets(request: { ip: string; headers: Record<string, unknown> }): [string, number][] {
    const own = rateKeyOf(request);
    // a shop's visitors come from the same host as the OS: their crowd must not use up its people's ceiling, so each shop has one of its own
    const caller = callerFor(request.headers.authorization as string | undefined)?.name;
    return own.startsWith("client:")
      ? [[own, rateLimitPerMinute], [`ceiling:${isShopCaller(caller) ? `${caller}:` : ""}${request.ip}`, addressCeilingPerMinute]]
      : [[own, rateLimitPerMinute]];
  }

  /**
   * THE BUCKETS OF THE NINE MODEL ENDPOINTS BESIDES THE CHAT AND THE RATING (card 41e81901, t-20261117-ai-rate-limit-maradek).
   * They used to spend ONE bucket keyed by the address, so a batch extractor run from the OS's host used up the live ticket
   * draft's allowance too. Now each endpoint has its own 20 a minute per address, and the family keeps one address ceiling
   * of 120 a minute (its own, apart from the chat's, so a batch run cannot refuse a chat). No caller change is needed: the
   * extractors send no client key.
   */
  function routeRateBuckets(request: { ip: string; routeOptions: { url?: string } }): [string, number][] {
    // The name comes from the route the request MATCHED, not from a literal at the call site: two names swapped between handlers
    // (barracuda on #114) cannot happen, and a new endpoint gets its own bucket by calling this and nothing else.
    const route = request.routeOptions.url ?? "unrouted";
    return [
      [`route:${route}:${request.ip}`, rateLimitPerMinute],
      [`ceiling:routes:${request.ip}`, addressCeilingPerMinute]
    ];
  }

  /** Which of the two 400s: the header is missing, or it is there and not a key. */
  function clientKeyRefusal(header: unknown): string {
    return header === undefined ? MISSING_CLIENT_KEY : INVALID_CLIENT_KEY;
  }

  app.get("/health", async () => {
    await databaseCheck();
    // never throws: a failed read serves the last good list or the code constants (glossary-provider.ts)
    const glossaryNow = await glossary.current();

    return {
      ok: true,
      service: "acropora-ai-api",
      environment: process.env.NODE_ENV ?? "unknown",
      /**
       * Which code this actually is.
       *
       * Added because a measurement could not be closed without it. On
       * 2026-08-26 a clause was wired into the route, deployed, and measured
       * on stage - and the strongest statement anyone could make about WHICH
       * code answered those calls was "the deploy workflow ran for that sha
       * and went green". That is evidence about a workflow, not about the
       * process serving the request.
       *
       * `unknown` is a real answer and not a failure: a container started by
       * hand has no sha to report, and pretending otherwise would be worse
       * than saying so.
       */
      version: buildVersion(),
      /**
       * The commit says WHICH code; this says WHICH IMAGE of it.
       *
       * They are not the same question, and one morning proved it: the same
       * commit built twice gave two images, one with a patched `libssl3` and
       * one that kept a cached layer. `version` was identical in both.
       */
      builtAt: buildTime(),
      /**
       * WHICH LANGUAGE RULES this process answers under (card 7a5ea203): the same value it writes on every model answer
       * (`messages.instructions_version`). The question-set runner reads it here, from the server it measures, and not
       * from its own build.
       */
      instructionsVersion: instructionsVersionOf(glossaryNow.text),
      /**
       * The stored glossary version the model is told (card 7a5ea203, B2); null when the code constants serve. The question-set gate
       * runs when this or the instructions version moves, so a glossary edit starts a measurement with no manual step.
       */
      glossaryVersion: glossaryNow.version,
      /**
       * Whether this instance may name the dose guard's sentence to the question-set runner (barracuda, #103): a
       * boolean, so "never on a production service" is a measurable claim, not a promise.
       */
      doseGuardDebug: doseGuardDebugOn(),
      database: "ok",
      timestamp: new Date().toISOString()
    };
  });

  /**
   * The chat route runs under its own deadline, two seconds under the connection net (chat-deadline.ts): a handler
   * that would have been cut with no HTTP answer now answers 504 `ai_chat_deadline`, which the OS names to the person.
   */
  const chatDeadline = chatDeadlineMs(limits.connectionTimeoutMs);
  const { unknownEffort, ...atStart } = chatModel();
  app.log.info({ chatModel: atStart }, "the model of the customer's answer");
  if (unknownEffort !== null)
    app.log.warn({ variable: CHAT_REASONING_EFFORT_ENV, value: unknownEffort.slice(0, 20), used: atStart.effort }, "unknown reasoning level, the default is used");
  /**
   * THE ACTIVE GLOSSARY, READ ONLY (card 7a5ea203, B3). The question-set runner reads its expectation for the abbreviation checks here, from
   * the server it measures, so the measurement follows the stored list (a glossary edit moves the expectation with the text). Token
   * required, like every /v1 route; no rate bucket: it calls no model (the rate limit is the model endpoints', rate-limit-route.spec.ts) and reads one
   * cached list. Nothing here writes: the write path is the editor's (C).
   */
  app.get("/v1/glossary", async (request, reply) => {
    if (!tokenIsValid(request.headers.authorization)) {
      return reply.code(401).send({ error: "unauthorized" });
    }
    const current = await glossary.current();
    return {
      version: current.version,
      source: current.source,
      instructionsVersion: instructionsVersionOf(current.text),
      entries: current.entries
    };
  });

  /**
   * THE GLOSSARY'S HISTORY AND WRITE PATH (card 7a5ea203, C1; the editor in the OS is C2/C3). Token required, like every /v1 route. No rate
   * bucket for the same reason as the read: no model is called (rate-limit-route.spec.ts pins the model endpoints'). The write is the ONLY way a
   * stored list changes; it is one transaction (glossary-store.ts) and refuses a list saved from an out-of-date base (409).
   */
  app.get("/v1/glossary/versions", async (request, reply) => {
    if (!tokenIsValid(request.headers.authorization)) return reply.code(401).send({ error: "unauthorized" });
    if (!glossaryAdmin) return reply.code(503).send({ error: "glossary store unavailable" });
    return { versions: await glossaryAdmin.listVersions() };
  });

  app.get<{ Params: { version: string } }>("/v1/glossary/versions/:version", async (request, reply) => {
    if (!tokenIsValid(request.headers.authorization)) return reply.code(401).send({ error: "unauthorized" });
    if (!glossaryAdmin) return reply.code(503).send({ error: "glossary store unavailable" });
    if (!/^[1-9][0-9]{0,8}$/.test(request.params.version)) return reply.code(400).send({ error: "invalid version" });
    const detail = await glossaryAdmin.readVersion(Number(request.params.version));
    if (!detail) return reply.code(404).send({ error: "version not found" });
    return detail;
  });

  app.put("/v1/glossary", async (request, reply) => {
    if (!tokenIsValid(request.headers.authorization)) return reply.code(401).send({ error: "unauthorized" });
    if (!glossaryAdmin) return reply.code(503).send({ error: "glossary store unavailable" });
    const parsed = parseGlossarySave(request.body);
    if (!parsed.ok) return reply.code(400).send({ error: "invalid glossary", message: parsed.message });
    // the list's own rules (empty, a blank text, a duplicate, too long) BEFORE any store call; the store repeats them under its lock
    const problem = validateGlossaryEntries(parsed.value.entries);
    if (problem) return reply.code(400).send({ error: "invalid glossary", message: problem });
    let version: number;
    try {
      version = await glossaryAdmin.save(parsed.value);
    } catch (error) {
      if (error instanceof GlossaryVersionConflict) {
        return reply.code(409).send({ error: "version_conflict", activeVersion: error.activeVersion });
      }
      // a refused list (empty, a blank text, a duplicate, too long) is the caller's: its message names the row, no secret in it
      if (error instanceof Error && !("code" in error)) return reply.code(400).send({ error: "invalid glossary", message: error.message });
      request.log.error({ error: error instanceof Error ? error.message : String(error) }, "the glossary save failed");
      return reply.code(500).send({ error: "glossary save failed" });
    }
    // THIS instance serves the new list at once; the other instances read it within the cache's TTL (barracuda, #147), and the answer says so
    glossary.invalidate();
    const current = await glossary.current();
    return {
      version,
      activeVersion: current.version,
      instructionsVersion: instructionsVersionOf(current.text),
      takesEffectWithinSeconds: Math.ceil(DEFAULT_TTL_MS / 1000)
    };
  });

  app.post<{ Body: ChatBody }>("/v1/chat", (request, reply) =>
    withChatDeadline(reply, chatDeadline, (deadline) => answerChat(request, reply, deadline))
  );

  async function answerChat(
    request: FastifyRequest<{ Body: ChatBody }>,
    reply: FastifyReply,
    deadline: ChatDeadline
  ) {
    // the one route a webshop's token opens (`tokenIsValid` refuses it)
    if (callerFor(request.headers.authorization) === null) {
      return reply.code(401).send({
        error: "unauthorized"
      });
    }

    if (!consumeRateLimits(chatRateBuckets(request))) {
      return reply
        .code(429)
        .header("Retry-After", "60")
        .send({
          error: "rate limit exceeded"
        });
    }

    const message = request.body?.message?.trim();

    if (!message) {
      return reply.code(400).send({
        error: "message is required"
      });
    }

    if (message.length > 4000) {
      return reply.code(413).send({
        error: "message is too long"
      });
    }

    /**
     * A WEBSHOP'S CUSTOMER (`shop-channel.ts`): no text is stored, the history comes with the request, the catalogue is the shop's own. A caller that is no
     * shop and sends a history is refused: it believes that nothing is kept, and everything would be.
     */
    const caller = callerFor(request.headers.authorization)?.name;
    const isShop = isShopCaller(caller);
    if (!isShop && request.body?.history !== undefined)
      return reply.code(400).send({ error: "a history is only taken from a shop" });
    const shopRequest = isShop ? parseShopRequest(request.body) : null;
    if (shopRequest && !shopRequest.ok) return reply.code(400).send({ error: shopRequest.error });
    if (isShop && request.headers["x-acropora-user-id"] !== undefined)
      return reply.code(400).send({ error: "a shop sends no customer" });
    const shop = shopRequest?.ok ? shopRequest.value : null;
    const conversations = isShop && shop ? shopConversations(storedConversations, caller, shop, message) : storedConversations;

    /**
     * The customer is resolved before anything is written.
     *
     * A chat that cannot say who it is for has no context to give the model, and
     * Balazs's mapping has a 404 for an unknown customer - which only makes
     * sense if the customer is part of the request rather than an extra. Doing
     * it here also keeps the database clean: a request that ends in 404 does not
     * leave a conversation and a stored message behind.
     */
    const resolvedCustomer = await resolveCustomer(
      request.headers["x-acropora-user-id"]
    );

    if (!resolvedCustomer.ok) {
      request.log.warn(
        {
          customerContextError: resolvedCustomer.error,
          customerContextDetail: resolvedCustomer.detail
        },
        "customer context lookup failed"
      );

      return reply
        .code(resolvedCustomer.status)
        .send(customerContextErrorBody(resolvedCustomer));
    }

    const clientKey = ownerKeyOf(request);
    if (clientKey === null)
      return reply.code(400).send({ error: clientKeyRefusal(request.headers["x-client-key"]) });
    /**
     * The key as it was SENT, for the question-set runner's fields below (acrobot 80108). Since B43 (#152) `clientKey` is "<caller>/<key>" for a named
     * token, so the runner's own key never matched and its reports lost the refused sentence, the original and the model's time from 2026-12-07 on.
     */
    const debugKey = clientKeyOf(request.headers["x-client-key"]);
    /*
     * Who this conversation is about. A conversation is continued only for the
     * same subject it was started for (card a3e0327f): otherwise a second
     * customer's chat - or an anonymous one - would get the first customer's
     * history, both in what the model is handed and in what comes back.
     */
    const subject = conversationSubject(resolvedCustomer);

    let conversationId = request.body?.conversationId;

    if (conversationId) {
      if (!UUID_PATTERN.test(conversationId)) {
        return reply.code(400).send({
          error: "invalid conversationId"
        });
      }

      const belongsToClient = await conversations.conversationBelongsToClient(
        conversationId,
        clientKey,
        subject
      );

      if (!belongsToClient) {
        return reply.code(404).send({
          error: "conversation not found"
        });
      }
    } else {
      conversationId = await conversations.createConversation(
        clientKey,
        subject
      );
    }

    const activeConversationId = conversationId;

    const questionMessageId = await conversations.saveMessage({
      conversationId: activeConversationId,
      role: "user",
      content: message
    });

    /**
     * Writes the outcome down, and never lets that write cost the answer.
     *
     * Same rule as the token counts: the answer is the product, the note in
     * the margin is a note. A failed UPDATE here would turn a served answer
     * into a 500 for the person waiting.
     */
    const noteOutcome = async (outcome: string): Promise<void> => {
      try {
        await conversations.setMessageOutcome(questionMessageId, outcome);
      } catch (error) {
        request.log.error(
          { outcome, reason: safeErrorSummary(error) },
          "could not record the question outcome"
        );
      }
    };

    const history = await conversations.getConversationMessages(
      activeConversationId,
      20
    );

    /**
     * THE CONTACT REQUEST (card f5b8f7ba, slice 4c), BEFORE THE PRE-FILTER: the customer's reply to the colleague offer that carries a
     * contact is handed to the OS and answered HERE, with no model call and no catalogue call. THE ORDER (plan 2 point 2): the OS
     * records it (a receipt with `recorded: true`), THEN the stored message is masked, THEN the local answer says "forwarded"; on
     * any failure the local answer claims no delivery and the raw value stays in the stored row (the retention covers it). Only the
     * channel and the outcome are logged, never the value. `contactFlow` is read once and used for both halves of the flow.
     */
    // the offer's state for this request: the environment's gate and the OS box (card f5b8f7ba, acrobot 49021), read once
    // never for a shop: it has its own "ask a colleague" box, and the contact request needs a stored message to be masked
    const offerActive = shop ? false : await colleagueOfferActive();
    const contactFlow = shop ? false : await contactFlowActive(process.env, undefined, Date.now(), offerActive);
    const previousRow = history.length >= 2 ? history[history.length - 2] : undefined;
    const foundContact =
      contactFlow &&
      previousRow?.role === "assistant" &&
      opensContactReply(previousRow.localKind)
        ? findContact(message)
        : null;
    const handOverConfig = foundContact ? contactRequestConfig() : null;

    if (foundContact && handOverConfig) {
      const receipt = await handOverContact(
        {
          channel: foundContact.channel,
          value: foundContact.value,
          conversationRef: activeConversationId,
          requestKey: questionMessageId
        },
        { config: handOverConfig }
      );
      request.log.info(
        {
          contactRequest: {
            channel: foundContact.channel,
            ok: receipt.ok,
            ...(receipt.ok
              ? { duplicate: receipt.duplicate, notified: receipt.notified }
              : { error: receipt.error, detail: receipt.detail })
          }
        },
        receipt.ok
          ? "the contact request was handed over to the OS"
          : "the contact request could not be handed over; the stored message is unchanged"
      );
      if (receipt.ok) {
        try {
          await conversations.maskUserMessage(
            questionMessageId,
            maskHandedOver(message, foundContact.value, CONTACT_PLACEHOLDER)
          );
        } catch (error) {
          // The request is recorded; the raw value stays in this service's row until the retention removes it. ONLY the error's name and
          // database code are logged, not `safeErrorSummary`: that keeps the message, and a database message can quote the row.
          request.log.error(
            {
              reason: {
                name: (error as Error)?.name ?? "unknown",
                code: typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : undefined
              }
            },
            "could not mask the stored message after the hand-over"
          );
        }
      }
      const contactAnswer = receipt.ok
        ? CONTACT_FORWARDED_ANSWER
        : CONTACT_NOT_FORWARDED_ANSWER;
      // after the 504 the local answer is not stored; the hand-over above did happen, so its outcome is kept (barracuda #105)
      if (deadline.expired()) {
        await noteOutcome(receipt.ok ? "contact_forwarded" : "contact_not_forwarded");
        return reply;
      }
      const contactMessageId = await conversations.saveMessage({
        conversationId: activeConversationId,
        role: "assistant",
        content: contactAnswer,
        model: CONTACT_REQUEST_MODEL_LABEL,
        // a failed hand-over may be retried: the customer's next message with the contact is read as the reply again
        ...(receipt.ok ? {} : { localKind: CONTACT_ASK_KIND })
      });
      await noteOutcome(receipt.ok ? "contact_forwarded" : "contact_not_forwarded");

      return {
        conversationId: activeConversationId,
        messageId: contactMessageId,
        answer: contactAnswer,
        doseGuard: null,
        linkGuard: null,
        model: CONTACT_REQUEST_MODEL_LABEL,
        productContext: {
          state: "not_asked",
          hitCount: null,
          projectionVersion: null,
          descriptionSources: []
        },
        ...customerChatFields(resolvedCustomer)
      };
    }

    /**
     * THE LOCAL PRE-FILTER (card f5b8f7ba), AFTER THE MESSAGE IS SAVED AND BEFORE ANYTHING COSTS: the key check, the catalogue
     * search and the model call all come later. Off by default (`AI_CHAT_PREFILTER`, exactly `true`): off, this block is
     * skipped and the route is what it was.
     *
     * A `block` or an `ask` is answered HERE: no model call, no catalogue call, and the local answer is saved as an assistant
     * message like any other (the next turn's history must hold the question it asked, or the user's reply would arrive to a
     * conversation that never asked). The gate reads the conversation so far WITHOUT the message it is judging (the last
     * stored row is that message). The log line carries the category, the decision and the reason: never a fragment of the text.
     */
    if (prefilterEnabled()) {
      const earlier: RecentTurn[] = history
        .slice(0, -1)
        .filter(
          (item): item is { role: "user" | "assistant"; content: string } =>
            item.role === "user" || item.role === "assistant"
        );
      const verdict = classifyRequest(message, earlier);

      // on a product page a question that names no subject ("Mire jó?") has one
      if (verdict.decision !== "pass" && !(verdict.decision === "ask" && shop?.viewing)) {
        // The series is a number, never text. It is replayed from the history (no stored counter).
        const series =
          verdict.decision === "block" ? offTopicSeries(earlier) : 0;
        // the threshold is the OS setting (Balázs 2026-11-11: settable, 5); read only for an off-topic turn, 5 when it cannot be read
        const threshold =
          verdict.decision === "block"
            ? await readOffTopicThreshold().catch(() => null)
            : null;
        const firmAt = threshold?.firmAt ?? OFFTOPIC_SERIES_FIRM_AT;
        request.log.info(
          {
            prefilter: verdict,
            offTopicSeries: series,
            ...(threshold
              ? {
                  offTopicFirmAt: firmAt,
                  ...(threshold.ok ? {} : { offTopicFirmAtRead: threshold.reason })
                }
              : {})
          },
          "the local pre-filter answered; no model call"
        );
        const localAnswer = localAnswerFor(verdict.decision, series, firmAt);
        // the same rule for a local answer: after the 504 it is not stored (barracuda #105 point 2)
        if (deadline.expired()) {
          await noteOutcome(CHAT_DEADLINE_ERROR);
          return reply;
        }
        const localMessageId = await conversations.saveMessage({
          conversationId: activeConversationId,
          role: "assistant",
          content: localAnswer,
          model: PREFILTER_MODEL_LABEL
        });

        await noteOutcome(`prefilter_${verdict.decision}`);

        return {
          conversationId: activeConversationId,
          messageId: localMessageId,
          answer: localAnswer,
          doseGuard: null,
          linkGuard: null,
          model: PREFILTER_MODEL_LABEL,
          // Nothing was looked up for this answer, and the surface that judges answers must be able to read that.
          productContext: {
            state: "not_asked",
            hitCount: null,
            projectionVersion: null,
            descriptionSources: []
          },
          ...customerChatFields(resolvedCustomer)
        };
      }
    }

    if (!process.env.OPENAI_API_KEY) {
      await noteOutcome("provider_not_configured");

      return reply.code(503).send({
        error: "AI provider is not configured"
      });
    }

    /**
     * The catalogue, looked up before the model is told anything about it.
     *
     * THE SEARCH AND THE CLAUSE MOVE TOGETHER, and that is the requirement,
     * not a preference: until now the prompt said unconditionally that there
     * is no product data. Wiring the search in without replacing that sentence
     * would leave a state where the model HAS the catalogue in front of it and
     * is told in the same breath that it has none - the two texts sit in one
     * `join`, so they would both be there.
     *
     * The raw question goes over as-is. The OS builds the search expression
     * from it (the brief says so, and `product-search.ts` says the same in
     * other words: how the search works is the OS's business). Turning the
     * question into keywords here would put half the engine on this side.
     *
     * A failure never throws: `searchProducts` reports outcomes, and each one
     * gets its own paragraph in the prompt. An outage must not read like an
     * empty catalogue.
     */
    // a question that names no product ("és mennyi az ára?") is answered from the product the customer asked about before (card c5c07674)
    const turnSearch = await searchProductsForTurn(
      message,
      shop
        ? shopEarlierQuestions(shop, message)
        : history
            .slice(0, -1)
            .filter((item) => item.role === "user")
            .map((item) => item.content)
            .reverse(),
      isShop ? shopSearch(caller, searchProducts, shopOfferSource(caller, request.headers.authorization), wantsARecommendation(message) ? message : null) : searchProducts
    );
    const { outcome: productSearch, fromEarlierQuestion, noPack, dose: earlierDose, packOfOne } = turnSearch;
    const productContext = productContextInstructions(productSearch, fromEarlierQuestion, noPack, earlierDose !== undefined, packOfOne);
    /**
     * The same search, in the shape the surface reads.
     *
     * Built from the SAME outcome the prompt was built from, through the same
     * classifier - so "what the model was told" and "what we report it was
     * told" are one claim, not two that can drift.
     */
    const productContextSeen = productContextSummary(productSearch, fromEarlierQuestion);

    if (!productSearch.ok) {
      request.log.warn(
        { reason: productSearch.error, detail: productSearch.detail },
        "the catalogue search did not run for this answer"
      );
    }

    // WHAT THE MODEL RECEIVES: the current message and the whole history with every e-mail address and Hungarian telephone number
    // replaced (in memory only; the stored rows are unchanged). Done BEFORE the call, on the history the call uses. Only the
    // NUMBER of replacements is logged. Exactly `AI_CHAT_MASK_CONTACTS=false` turns it off.
    const maskingOn = maskContactsEnabled();
    let maskedContacts = 0;
    const modelInput = history.map((item) => {
      if (!maskingOn) return { role: item.role, content: item.content };
      const result = maskContacts(item.content);
      maskedContacts += result.masked;
      return { role: item.role, content: result.text };
    });
    if (maskedContacts > 0)
      request.log.info(
        { maskedContacts },
        "contact data was kept out of the model input"
      );

    const askedAt = Date.now();
    const linkRule = linkRuleMode();
    // the stored link sources (card 9d060f5c), read from the OS while the model works; a failed read is an empty list
    const linkSourcesRead: Promise<LinkSourcesRead> | null =
      linkRule === "off"
        ? null
        : readLinkSources().catch(() => ({ ok: false, sources: [], reason: "unavailable" }) as const);

    // PAST THE DEADLINE ALREADY (the search or the reads ran long): the 504 went out, no model call is started for it.
    if (deadline.expired()) {
      await noteOutcome(CHAT_DEADLINE_ERROR);
      return reply;
    }

    try {
      // ONE reading per request, BEFORE the call: the version stored with the answer and returned to the caller is the list the model
      // was told, not whatever the cache holds a second later (card 7a5ea203, B2).
      const glossaryNow = await glossary.current();
      const answerInstructionsVersion = instructionsVersionOf(glossaryNow.text);
      // one reading for the call, the stored row and the reply
      const chosen = chatModel();
      const modelStartedAt = Date.now();
      // one set of parameters for the answer and for its one rewrite
      const modelCall = {
        model: chosen.model,
        instructions: chatInstructions(resolvedCustomer, productContext, {
          colleagueOfferActive: offerActive,
          contactRequestActive: contactFlow,
          linkRule,
          glossary: glossaryNow.text,
          ...(shop ? { shop: shopInstructions(shop) } : {})
        }),
        ...reasoningOf(chosen),
        max_output_tokens: chosen.maxOutputTokens,
        store: false
      };
      const response = await openai.responses.create({ ...modelCall, input: modelInput }, { signal: deadline.signal });
      const modelMs = Date.now() - modelStartedAt;

      // The end of an answer that was stopped is not a sentence (`answer-length.ts`): what is judged and sent is what was said whole.
      const { text: wholeText, cut: answerCut } = wholeAnswer(
        response.output_text ?? "",
        response.status === "incomplete" ? (response.incomplete_details?.reason ?? "unknown") : null
      );
      if (answerCut !== null)
        request.log.warn(
          { answerCut, characters: (response.output_text ?? "").length },
          "the answer was stopped or too long; its unfinished end was left out"
        );

      // NO DOSE LEAVES THAT THE MANUFACTURER DID NOT GIVE (Acropora OS card
      // 85c38ab1): every dose statement must be a FIXED dose of a hit; else the
      // customer gets the label-or-colleague sentence. The reason is logged,
      // the model's sentence is not (it may quote the customer).
      // A sentence ABOUT a confirmed dose, with no amount in it, is left out of
      // the answer instead of costing it.
      let {
        answer: modelText,
        leftOut: doseTalkLeftOut,
        result: doseGuard
      } = withoutDoseTalk(wholeText, outcomeForDoseGuard(turnSearch));
      // A shop's customer who asked for no dose keeps the answer without the sentence that told one.
      const mayDropDoses = isShop && whatItNames(message) === "product" && !mayAskADose(message);
      const dropDoses = (text: string, keepsProducts: boolean): boolean => {
        const kept = mayDropDoses ? withoutDoseSentences(text, outcomeForDoseGuard(turnSearch), keepsProducts) : null;
        if (kept === null) return false;
        modelText = kept.answer;
        doseTalkLeftOut = kept.leftOut;
        doseGuard = { ok: true, doseStatements: 0 };
        return true;
      };
      if (!doseGuard.ok) dropDoses(wholeText, true);
      // ONE REWRITE FOR A STOPPED ANSWER (`dose-rewrite.ts`): the same guard reads it from the beginning.
      const firstDoseGuard = doseGuard;
      let doseRewrite: { rule: string; outcome: DoseRewriteOutcome } | null = null;
      let rewriteUsage: MessageUsage | undefined;
      let rewriteAnswer: unknown;
      let rewriteMs = 0;
      if (!doseGuard.ok && !firstDoseGuard.ok && !deadline.expired()) {
        const rule = firstDoseGuard.rule;
        const rewriteStartedAt = Date.now();
        let outcome: DoseRewriteOutcome = "slow";
        if (modelMs <= DOSE_REWRITE_FIRST_CALL_AT_MOST_MS)
          try {
            const second = await openai.responses.create(
              {
                ...modelCall,
                input: [...modelInput, { role: "developer" as const, content: doseRewriteNote(rule, firstDoseGuard.sentence) }]
              },
              { signal: AbortSignal.any([deadline.signal, AbortSignal.timeout(DOSE_REWRITE_TIMEOUT_MS)]) }
            );
            rewriteAnswer = second;
            rewriteUsage = readUsage(second);
            const whole = wholeAnswer(
              second.output_text ?? "",
              second.status === "incomplete" ? (second.incomplete_details?.reason ?? "unknown") : null
            ).text;
            const read = withoutDoseTalk(whole, outcomeForDoseGuard(turnSearch));
            outcome = !read.answer.trim() ? "failed" : read.result.ok ? "rewritten" : "stopped";
            if (outcome === "rewritten") {
              modelText = read.answer;
              doseTalkLeftOut = read.leftOut;
              doseGuard = read.result;
            } else if (outcome === "stopped" && dropDoses(whole, false)) outcome = "rewritten";
          } catch {
            outcome = "failed";
          }
        if (outcome !== "slow") rewriteMs = Date.now() - rewriteStartedAt;
        doseRewrite = { rule, outcome };
        if (!doseGuard.ok) dropDoses(wholeText, false);
        // the fact and its end, never a sentence
        request.log.info(
          { doseRewrite: { rule, outcome, ms: Date.now() - rewriteStartedAt } },
          "a stopped answer: one rewrite"
        );
      }
      if (doseTalkLeftOut > 0) request.log.info({ doseTalkLeftOut }, "a sentence with a dose, or about one, was left out");
      const doseUnreviewed = doseGuard.ok && doseGuard.doseStatements > 0 ? unreviewedDoses(productSearch) : [];
      if (doseUnreviewed.length > 0) request.log.info({ doseUnreviewed }, "the answer tells a dose that no colleague has reviewed yet");
      // NO EXTERNAL LINK BY DEFAULT (card 9d060f5c), behind AI_LINK_RULE: `off`
      // runs nothing; `log` reports and leaves the answer; `enforce` replaces it.
      // Read on the model's own text, so a dose fallback does not hide a link.
      const linkSources = linkSourcesRead ? await linkSourcesRead : null;
      if (linkSources && !linkSources.ok)
        request.log.warn(
          { linkSources: linkSources.reason },
          "the stored link sources could not be read; no exception is active for this answer"
        );
      else if (linkSources?.ok && linkSources.dropped > 0)
        request.log.warn(
          { linkSources: { dropped: linkSources.dropped } },
          "stored link sources the gate cannot use were left out"
        );
      const linkGuard =
        linkSources === null
          ? null
          : guardAnswerLinks({
              answer: modelText,
              userMessage: message,
              outcome: productSearch,
              sources: linkSources.sources
            });
      const modelAnswer = !doseGuard.ok
        ? doseGuard.rule === "no-product-named"
          ? DOSE_WHICH_PRODUCT
          : DOSE_GUARD_FALLBACK
        : linkRule === "enforce" && linkGuard && !linkGuard.ok
          ? LINK_GUARD_FALLBACK
          : modelText;
      // SLICE 3: after the fourth customer turn, ONE sentence is appended by local logic (no model call of its own). Behind its OWN
      // switch (AI_CHAT_COLLEAGUE_OFFER, off by default) and the gate's. The count is of the history the route loaded, with the message being answered in it.
      const offerColleague =
        offerActive && shouldOfferColleague(customerTurnCount(history));
      if (offerColleague)
        request.log.info(
          { colleagueOffer: true },
          "the colleague offer was appended to the answer"
        );
      // While the contact request is on, the offer asks for the contact (slice 4c/4d) and the row is flagged so the next message is read as its reply.
      const answerText = offerColleague
        ? contactFlow
          ? withContactOffer(modelAnswer)
          : withColleagueOffer(modelAnswer)
        : modelAnswer;
      if (!doseGuard.ok)
        request.log.warn(
          { doseGuard: doseGuard.reason, rule: doseGuard.rule },
          "the answer stated a dose the catalogue does not hold; replaced"
        );
      // The host only, never the URL (it may carry the customer's words). For a shop only how many: a host can be the customer's own word too.
      if (linkGuard && !linkGuard.ok)
        request.log.warn(
          { linkGuard: { mode: linkRule, reason: linkGuard.reason, hosts: shop ? linkGuard.hosts.length : linkGuard.hosts } },
          linkRule === "enforce"
            ? "the answer linked outside our domain; replaced"
            : "the answer linked outside our domain; logged, not replaced"
        );
      // Plan 5.4: own links are counted apart, with how many look like a product page.
      if (linkGuard && linkGuard.ownLinks > 0)
        request.log.info(
          {
            linkGuard: {
              ownLinks: linkGuard.ownLinks,
              ownProductPathLinks: linkGuard.ownProductPathLinks
            }
          },
          "the answer linked our own domain"
        );

      // THE ANSWER CAME AFTER THE 504 WENT OUT: it is not stored, the person never saw it, and the next turn's history must
      // not hold an answer to a question they were told timed out. Right before the save, after every await on the way
      // (the link sources are awaited after the model; barracuda #105 point 1).
      if (deadline.expired()) {
        await noteOutcome(CHAT_DEADLINE_ERROR);
        return reply;
      }
      const answerMessageId = await conversations.saveMessage({
        conversationId: activeConversationId,
        role: "assistant",
        content: answerText,
        model: chosen.model,
        usage: addUsage(readUsage(response), rewriteUsage),
        instructionsVersion: answerInstructionsVersion,
        glossaryVersion: glossaryNow.version,
        ...(offerColleague && contactFlow
          ? { localKind: CONTACT_OFFER_KIND }
          : contactFlow && previousRow?.role === "assistant" && previousRow.localKind === CONTACT_OFFER_KIND
            ? // the model's answer to a message that followed the offer without a contact asks for it (the instruction says so): that
              // answer is flagged for ONE step, so the next message with a contact is read as the reply
              { localKind: CONTACT_ASK_KIND }
            : {})
      });

      await noteOutcome("answered");

      return {
        conversationId: activeConversationId,
        /**
         * The handle a judgement is written against.
         *
         * Without it the surface would have to guess which answer it is
         * rating, and "the last one" stops being true as soon as a second
         * question is sent before the first is judged.
         */
        messageId: answerMessageId,
        answer: answerText,
        /** The language rules this answer was made under, the value stored on its row (card 7a5ea203). A local answer has none. */
        instructionsVersion: answerInstructionsVersion,
        /** The stored glossary version this answer was made under; null: the code constants (card 7a5ea203, B2). */
        glossaryVersion: glossaryNow.version,
        /** Why the answer was replaced, if it was: the judging surface reads it. */
        doseGuard: doseGuard.ok ? null : doseGuard.reason,
        /** Which reading of the guard found it (t-20261116-adagolasi-or-szukites): the question-set run reports it. */
        doseGuardRule: doseGuard.ok ? null : doseGuard.rule,
        /** A stopped first answer: which rule, and what became of the one rewrite (`dose-rewrite.ts`); null when nothing was stopped. */
        doseRewrite,
        /**
         * The sentence that set the guard off, ONLY to the question-set runner's own client key AND only where the
         * instance allows it (see question-set-client.ts; acrobot 53798, 53803; barracuda #103). The runs narrowed the
         * guard blind: the swapped text is not stored. The test AI also answers the live OS, and an OS key
         * (`os-user:<id>`) never gets the field, switch or no switch.
         */
        ...(namesDoseSentenceTo(debugKey) && doseTalkLeftOut > 0 ? { doseTalkLeftOut } : {}),
        ...(namesDoseSentenceTo(debugKey) && doseUnreviewed.length > 0 ? { doseUnreviewed } : {}),
        ...(namesDoseSentenceTo(debugKey) && !firstDoseGuard.ok ? { doseGuardSentence: firstDoseGuard.sentence } : {}),
        /**
         * THE ANSWER BEFORE A GUARD REPLACED IT: its size (two numbers, task t-20261117-csere-elotti-meret; acrobot 55186) and, since acrobot 58812,
         * its full text, so a false replacement can be measured on the whole answer (the size alone could not say WHICH sentence set the guard
         * off, and the guard stops at the first). Only to the question-set runner (the same gate as the sentence above: its own client key AND the
         * instance switch, so the text goes where the refused sentence already goes), only in this response, not in the log and not in the stored row.
         */
        ...(namesDoseSentenceTo(debugKey) && (!firstDoseGuard.ok || (linkRule === "enforce" && linkGuard && !linkGuard.ok))
          ? { replacedOriginalSize: answerSize(response.output_text), replacedOriginal: response.output_text }
          : {}),
        /**
         * THE MODEL CALL'S OWN TIME AND SIZE (ai-chat-modellhivas-ido-20261123; acrobot 59468): the question-set runner measures a request's
         * whole time, so a slower provider and a slower server read the same (barracuda on #138). With the model call's milliseconds and the
         * provider's token counts beside the answer, the runner can tell which one moved. Two numbers and two counts, no text; the same gate
         * as the fields above (the runner's own client key AND the instance switch), not stored, not logged. A count the provider did not
         * send is null, never zero.
         */
        ...(namesDoseSentenceTo(debugKey)
          ? {
              modelTiming: {
                ...timingOfCalls(response, rewriteAnswer),
                modelMs: modelMs + rewriteMs,
                reasoningEffort: chosen.effort
              }
            }
          : {}),
        /** The link gate's reading (null under `off`): the reason and the hosts, never a URL. */
        linkGuard:
          linkGuard === null
            ? null
            : {
                mode: linkRule,
                reason: linkGuard.reason,
                hosts: linkGuard.hosts,
                ownLinks: linkGuard.ownLinks,
                ownProductPathLinks: linkGuard.ownProductPathLinks
              },
        model: chosen.model,
        /**
         * What this answer actually had in front of it.
         *
         * The surface that judges answers used to be handed a fixed sentence
         * saying there was no product context. That sentence stops being true
         * the moment the catalogue is wired in, and it would go on being
         * displayed - confidently, on the one screen where a human decides
         * whether an answer was good. A judgement is only interpretable if the
         * judge can see what the answer was built from.
         */
        productContext: productContextSeen,
        /** For a shop: which of its products the answer is about, so it can show its own card. */
        ...(shop ? { products: productsOfAnswer(turnSearch, answerText, shop.viewing) } : {}),
        // Temporary, so that the binding is visible from the outside. See
        // customerChatFields, which also decides what an anonymous chat gets.
        ...customerChatFields(resolvedCustomer)
      };
    } catch (error) {
      // the deadline aborted the call: the 504 already answered, and this is not a provider failure
      if (deadline.expired()) {
        await noteOutcome(CHAT_DEADLINE_ERROR);
        return reply;
      }
      const failure = aiProviderFailure(error, Date.now() - askedAt);
      const { message: providerMessage, ...providerError } = safeErrorSummary(error);

      // The error object is never handed to the logger: its shape belongs to
      // the provider, and a provider error can quote a key back at us.
      request.log.error(
        {
          // for a shop not even its message: it can quote the question, and nothing a shop's customer writes is kept (barracuda 80793)
          aiProviderError: shop ? { name: error instanceof Error ? error.name : "unknown", ...providerError } : { message: providerMessage, ...providerError },
          aiProviderOutcome: failure.body.error,
          waitedMs: failure.body.waitedMs,
          timeoutMs: limits.timeoutMs
        },
        "OpenAI request failed"
      );

      await noteOutcome(failure.body.error);

      return reply.code(failure.status).send(failure.body);
    }
  }

  /**
   * The water-measurement product recommendation (Acropora OS card 2b3983e1).
   *
   * The OS server calls it with the shared token, never a browser (the public
   * boundary). Nothing is stored here: the OS keeps the draft, the approved
   * text and the example pairs, and sends the pairs back with each request.
   * The answer's product ids are filtered against the candidates in
   * `guardRecommendationText`, not only asked for in the prompt.
   */
  app.post("/v1/measurement-recommendations", async (request, reply) => {
    if (!tokenIsValid(request.headers.authorization)) {
      return reply.code(401).send({
        error: "unauthorized"
      });
    }

    if (!consumeRateLimits(routeRateBuckets(request))) {
      return reply
        .code(429)
        .header("Retry-After", "60")
        .send({
          error: "rate limit exceeded"
        });
    }

    const parsed = parseRecommendationRequest(request.body);

    if (!parsed.ok) {
      return reply.code(400).send({
        error: parsed.error
      });
    }

    if (!process.env.OPENAI_API_KEY) {
      return reply.code(503).send({
        error: "AI provider is not configured"
      });
    }

    const model = process.env.OPENAI_MODEL ?? "gpt-5.1";
    const askedAt = Date.now();

    try {
      const response = await openai.responses.create({
        model,
        instructions: MEASUREMENT_RECOMMENDATION_INSTRUCTIONS,
        input: [
          {
            role: "user",
            content: measurementRecommendationInput(parsed.request)
          }
        ],
        store: false
      });

      const guarded = guardRecommendationText(
        response.output_text ?? "",
        new Set(parsed.request.candidates.map((c) => c.productId))
      );

      if (guarded.removedProductIds.length) {
        request.log.warn(
          { removed: guarded.removedProductIds.length },
          "the recommendation named products outside the candidates"
        );
      }

      return {
        text: guarded.text,
        model,
        removedProductIds: guarded.removedProductIds
      };
    } catch (error) {
      const failure = aiProviderFailure(error, Date.now() - askedAt);

      // The error object is never handed to the logger: its shape belongs to
      // the provider, and a provider error can quote a key back at us.
      request.log.error(
        {
          aiProviderError: safeErrorSummary(error),
          aiProviderOutcome: failure.body.error,
          waitedMs: failure.body.waitedMs,
          timeoutMs: limits.timeoutMs
        },
        "OpenAI request failed for a measurement recommendation"
      );

      return reply.code(failure.status).send(failure.body);
    }
  });

  /**
   * The Hungarian summary of a laboratory's letter (Acropora OS card d9f9761f).
   *
   * The OS server calls it with the shared token and sends the masked letter
   * alone. Nothing is stored here or at the provider, and the letter is never
   * logged. A draft that adds a number of its own is refused (`lab-letter.ts`).
   */
  app.post("/v1/lab-letter-summaries", async (request, reply) => {
    if (!tokenIsValid(request.headers.authorization)) {
      return reply.code(401).send({
        error: "unauthorized"
      });
    }

    if (!consumeRateLimits(routeRateBuckets(request))) {
      return reply
        .code(429)
        .header("Retry-After", "60")
        .send({
          error: "rate limit exceeded"
        });
    }

    const parsed = parseLabLetterRequest(request.body);

    if (!parsed.ok) {
      return reply.code(400).send({
        error: parsed.error
      });
    }

    if (!process.env.OPENAI_API_KEY) {
      return reply.code(503).send({
        error: "AI provider is not configured"
      });
    }

    const model = process.env.OPENAI_MODEL ?? "gpt-5.1";
    const askedAt = Date.now();

    try {
      const response = await openai.responses.create({
        model,
        instructions: LAB_LETTER_INSTRUCTIONS,
        input: [
          {
            role: "user",
            content: labLetterInput(parsed.letter)
          }
        ],
        store: false
      });

      const text = (response.output_text ?? "").trim();
      const added = addedByDraft(text, parsed.letter);

      if (!text || added.length) {
        request.log.warn(
          { added: added.length, empty: !text },
          "the letter summary was refused"
        );
        return reply.code(502).send({
          error: "no usable summary"
        });
      }

      return { text, model };
    } catch (error) {
      const failure = aiProviderFailure(error, Date.now() - askedAt);

      // never the error object: a provider error can quote a key back at us
      request.log.error(
        {
          aiProviderError: safeErrorSummary(error),
          aiProviderOutcome: failure.body.error,
          waitedMs: failure.body.waitedMs,
          timeoutMs: limits.timeoutMs
        },
        "OpenAI request failed for a lab letter summary"
      );

      return reply.code(failure.status).send(failure.body);
    }
  });

  /**
   * The manufacturer's dosing from one product page (Acropora OS card 85c38ab1,
   * Product Knowledge). The OS server calls it with the shared token: it sends
   * the page's visible text and the product's name, and gets the dosing state
   * with a verbatim excerpt. The excerpt is checked against the page text here
   * (`guardDosingAnswer`) and again in the OS; nothing is stored here. An answer
   * the guard refuses is a 200 with `refusal`: the OS sends the product to a person.
   */
  app.post("/v1/dosing-extractions", async (request, reply) => {
    if (!tokenIsValid(request.headers.authorization)) {
      return reply.code(401).send({
        error: "unauthorized"
      });
    }

    if (!consumeRateLimits(routeRateBuckets(request))) {
      return reply
        .code(429)
        .header("Retry-After", "60")
        .send({
          error: "rate limit exceeded"
        });
    }

    const parsed = parseDosingRequest(request.body);

    if (!parsed.ok) {
      return reply.code(400).send({
        error: parsed.error
      });
    }

    if (!process.env.OPENAI_API_KEY) {
      return reply.code(503).send({
        error: "AI provider is not configured"
      });
    }

    const model = process.env.OPENAI_MODEL ?? "gpt-5.1";
    const askedAt = Date.now();

    try {
      const response = await openai.responses.create({
        model,
        instructions: DOSING_EXTRACTION_INSTRUCTIONS,
        input: [
          {
            role: "user",
            content: dosingExtractionInput(parsed.request)
          }
        ],
        store: false
      });

      const guarded = guardDosingAnswer(
        response.output_text ?? "",
        parsed.request.pageText
      );

      if (!guarded.ok) {
        request.log.warn(
          { refusal: guarded.refusal, detail: guarded.detail },
          "the dosing answer was refused by the guard"
        );
        // the detail is counts and a character code, never page text
        return {
          refusal: guarded.refusal,
          ...(guarded.detail ? { refusalDetail: guarded.detail } : {}),
          model
        };
      }

      return { ...guarded.answer, model };
    } catch (error) {
      const failure = aiProviderFailure(error, Date.now() - askedAt);

      request.log.error(
        {
          aiProviderError: safeErrorSummary(error),
          aiProviderOutcome: failure.body.error,
          waitedMs: failure.body.waitedMs,
          timeoutMs: limits.timeoutMs
        },
        "OpenAI request failed for a dosing extraction"
      );

      return reply.code(failure.status).send(failure.body);
    }
  });

  /**
   * Two product fields from one manufacturer page (Acropora OS T4.4 S1b): what the product is for (`application`) and
   * who makes it (`manufacturerInfo`, from the brand's imprint page). Every value rests on a verbatim anchor, checked
   * against the page here (`guardProductFields`) and again in the OS; nothing is stored here. A refused field is named
   * with its reason, the others stand; an answer the guard cannot read is a 200 with `refusal`.
   */
  app.post("/v1/product-field-extractions", async (request, reply) => {
    if (!tokenIsValid(request.headers.authorization)) {
      return reply.code(401).send({
        error: "unauthorized"
      });
    }

    if (!consumeRateLimits(routeRateBuckets(request))) {
      return reply
        .code(429)
        .header("Retry-After", "60")
        .send({
          error: "rate limit exceeded"
        });
    }

    const parsed = parseProductFieldRequest(request.body);

    if (!parsed.ok) {
      return reply.code(400).send({
        error: parsed.error
      });
    }

    if (!process.env.OPENAI_API_KEY) {
      return reply.code(503).send({
        error: "AI provider is not configured"
      });
    }

    const model = process.env.OPENAI_MODEL ?? "gpt-5.1";
    const askedAt = Date.now();

    try {
      const response = await openai.responses.create({
        model,
        instructions: productFieldInstructions(parsed.request.fields),
        // the provider's JSON mode, as on the claims route (one NOT_JSON on the sixth pilot-20 run, 2026-11-14)
        text: CLAIMS_AS_JSON,
        input: [
          {
            role: "user",
            content: productFieldInput(parsed.request)
          }
        ],
        store: false
      });

      const guarded = guardProductFields(
        response.output_text ?? "",
        parsed.request.pageText,
        parsed.request.fields
      );

      if (!guarded.ok) {
        request.log.warn({ refusal: guarded.refusal }, "the product field answer was refused by the guard");
        return { refusal: guarded.refusal, model };
      }

      if (guarded.answer.refusedFields.length > 0)
        // the details are counts and a character code, never page text
        request.log.warn(
          { refusedFields: guarded.answer.refusedFields },
          "product fields were refused by the guard"
        );

      return { ...guarded.answer, model };
    } catch (error) {
      const failure = aiProviderFailure(error, Date.now() - askedAt);

      request.log.error(
        {
          aiProviderError: safeErrorSummary(error),
          aiProviderOutcome: failure.body.error,
          waitedMs: failure.body.waitedMs,
          timeoutMs: limits.timeoutMs
        },
        "OpenAI request failed for a product field extraction"
      );

      return reply.code(failure.status).send(failure.body);
    }
  });

  /**
   * Candidate claims from one scientific text, field by field, every value on
   * a verbatim anchor (Acropora OS research knowledge base, S3). The OS server
   * calls it with the shared token: it sends the text (an open-access full
   * text it downloaded), the subject and the vocabulary keys it accepts. The
   * passage and every anchor are checked against the text here
   * (`guardClaims`) and again in the OS; nothing is stored here. A model
   * answer the guard cannot read is a 200 with `refusal`.
   */
  app.post("/v1/claim-extractions", async (request, reply) => {
    if (!tokenIsValid(request.headers.authorization)) {
      return reply.code(401).send({
        error: "unauthorized"
      });
    }

    if (!consumeRateLimits(routeRateBuckets(request))) {
      return reply
        .code(429)
        .header("Retry-After", "60")
        .send({
          error: "rate limit exceeded"
        });
    }

    const parsed = parseClaimRequest(request.body);

    if (!parsed.ok) {
      return reply.code(400).send({
        error: parsed.error
      });
    }

    if (!process.env.OPENAI_API_KEY) {
      return reply.code(503).send({
        error: "AI provider is not configured"
      });
    }

    const model = process.env.OPENAI_MODEL ?? "gpt-5.1";
    const extractedBy = `${model} ${CLAIM_EXTRACTION_PROMPT_VERSION}`;
    const askedAt = Date.now();

    try {
      const response = await openai.responses.create({
        model,
        instructions: claimExtractionInstructions(parsed.request),
        input: [
          {
            role: "user",
            content: claimExtractionInput(parsed.request)
          }
        ],
        // one valid JSON object, enforced by the provider: on stage (2026-10-31)
        // six answers of four sources were valid JSON up to a second "{"
        text: CLAIMS_AS_JSON,
        store: false
      });

      // a cut answer is told apart from a broken one: its end is not the model's
      const incomplete =
        response.status === "incomplete" ? (response.incomplete_details?.reason ?? "unknown") : null;
      const guarded = guardClaims(response.output_text ?? "", parsed.request, incomplete);

      if (!guarded.ok) {
        // the detail is counts and a code point, never the answer's text
        request.log.warn(
          { refusal: guarded.refusal, detail: guarded.detail },
          "the claim extraction answer was refused by the guard"
        );
        return { refusal: guarded.refusal, detail: guarded.detail, extractedBy };
      }

      // counts only in the log: the claims carry text of the source
      request.log.info(
        {
          claims: guarded.claims.length,
          refusedClaims: guarded.refusedClaims.length,
          fields: guarded.claims.reduce((n, c) => n + c.fields.length, 0),
          refusedFields: guarded.claims.reduce((n, c) => n + c.refusedFields.length, 0),
          questions: guarded.claims.reduce((n, c) => n + c.questions.length, 0)
        },
        "claim extraction guarded"
      );
      return { claims: guarded.claims, refusedClaims: guarded.refusedClaims, extractedBy };
    } catch (error) {
      const failure = aiProviderFailure(error, Date.now() - askedAt);

      request.log.error(
        {
          aiProviderError: safeErrorSummary(error),
          aiProviderOutcome: failure.body.error,
          waitedMs: failure.body.waitedMs,
          timeoutMs: limits.timeoutMs
        },
        "OpenAI request failed for a claim extraction"
      );

      return reply.code(failure.status).send(failure.body);
    }
  });

  /**
   * A service ticket draft from one fault report e-mail (Acropora OS, card ec7b947b, S3a). The OS server calls it with the shared token and sends
   * the subject and the text of a mail it has ALREADY redacted (placeholders stand where names, addresses, numbers and links were; Balázs,
   * 2026-11-16: the model gets only filtered text). The answer is a short title and a short summary and nothing else; `guardTicketDraft` refuses
   * anything that is not exactly those two plain strings (a link, an address, a long number, HTML). The mail's text is third-party text: it reaches
   * the model only as JSON data in the input, and the instructions say so. Nothing is stored here, and the log carries counts only. A model answer
   * the guard cannot read is a 200 with `refusal`.
   */
  app.post("/v1/ticket-drafts", async (request, reply) => {
    if (!tokenIsValid(request.headers.authorization)) {
      return reply.code(401).send({
        error: "unauthorized"
      });
    }

    if (!consumeRateLimits(routeRateBuckets(request))) {
      return reply
        .code(429)
        .header("Retry-After", "60")
        .send({
          error: "rate limit exceeded"
        });
    }

    const parsed = parseTicketDraftRequest(request.body);

    if (!parsed.ok) {
      return reply.code(400).send({
        error: parsed.error
      });
    }

    if (!process.env.OPENAI_API_KEY) {
      return reply.code(503).send({
        error: "AI provider is not configured"
      });
    }

    const model = process.env.OPENAI_MODEL ?? "gpt-5.1";
    const extractedBy = `${model} ${TICKET_DRAFT_PROMPT_VERSION}`;
    const askedAt = Date.now();

    try {
      const response = await openai.responses.create({
        model,
        instructions: ticketDraftInstructions(),
        input: [
          {
            role: "user",
            content: ticketDraftInput(parsed.request)
          }
        ],
        text: TICKET_DRAFT_AS_JSON,
        store: false
      });

      const incomplete =
        response.status === "incomplete" ? (response.incomplete_details?.reason ?? "unknown") : null;
      const guarded = guardTicketDraft(response.output_text ?? "", incomplete);

      if (!guarded.ok) {
        // the detail is a code or counts, never the answer's text
        request.log.warn(
          { refusal: guarded.refusal, detail: guarded.detail },
          "the ticket draft answer was refused by the guard"
        );
        return { refusal: guarded.refusal, detail: guarded.detail, extractedBy };
      }

      // lengths only in the log: the draft carries text of a mail
      request.log.info(
        { titleLength: guarded.draft.title.length, summaryLength: guarded.draft.summary.length },
        "ticket draft guarded"
      );
      return { title: guarded.draft.title, summary: guarded.draft.summary, extractedBy };
    } catch (error) {
      const failure = aiProviderFailure(error, Date.now() - askedAt);

      request.log.error(
        {
          aiProviderError: safeErrorSummary(error),
          aiProviderOutcome: failure.body.error,
          waitedMs: failure.body.waitedMs,
          timeoutMs: limits.timeoutMs
        },
        "OpenAI request failed for a ticket draft"
      );

      return reply.code(failure.status).send(failure.body);
    }
  });

  /**
   * Candidate claims from one figure: its caption and its image tiles
   * (research-kepes-ut). Its own call, not an image on the text extraction:
   * the model writes the image's printed text out (a transcript per tile), and
   * every passage and anchor must stand in the caption or a transcript; each
   * claim says which (`origin`), because only the caption is a text the OS can
   * check verbatim (`figure-claim-extraction.ts`). The body carries the images,
   * so it has its own size limit, and the token is checked BEFORE the body is
   * read (`onRequest`): otherwise a caller without a token could make this
   * service read and parse 33 MiB per request (barracuda, ai#59). Nothing is
   * stored here.
   */
  app.post(
    "/v1/figure-claim-extractions",
    {
      bodyLimit: FIGURE_BODY_LIMIT,
      onRequest: async (request, reply) => {
        if (!tokenIsValid(request.headers.authorization))
          return reply.code(401).send({ error: "unauthorized" });
      }
    },
    async (request, reply) => {
      if (!tokenIsValid(request.headers.authorization)) {
        return reply.code(401).send({
          error: "unauthorized"
        });
      }

      if (!consumeRateLimits(routeRateBuckets(request))) {
        return reply
          .code(429)
          .header("Retry-After", "60")
          .send({
            error: "rate limit exceeded"
          });
      }

      const parsed = parseFigureRequest(request.body);

      if (!parsed.ok) {
        return reply.code(400).send({
          error: parsed.error
        });
      }

      if (!process.env.OPENAI_API_KEY) {
        return reply.code(503).send({
          error: "AI provider is not configured"
        });
      }

      const model = process.env.OPENAI_MODEL ?? "gpt-5.1";
      const extractedBy = `${model} ${FIGURE_CLAIM_EXTRACTION_PROMPT_VERSION}`;
      const askedAt = Date.now();

      try {
        const response = await openai.responses.create({
          model,
          instructions: figureClaimInstructions(parsed.request),
          input: figureClaimInput(parsed.request),
          text: CLAIMS_AS_JSON,
          store: false
        });

        const incomplete =
          response.status === "incomplete" ? (response.incomplete_details?.reason ?? "unknown") : null;
        const guarded = guardFigureClaims(response.output_text ?? "", parsed.request, incomplete);

        if (!guarded.ok) {
          // the detail is counts and a code point, never the answer's text
          request.log.warn(
            { refusal: guarded.refusal, detail: guarded.detail },
            "the figure claim extraction answer was refused by the guard"
          );
          return { refusal: guarded.refusal, detail: guarded.detail, extractedBy };
        }

        // counts only in the log: the claims and transcripts carry the source's text
        request.log.info(
          {
            images: parsed.request.images.length,
            claims: guarded.claims.length,
            fromImage: guarded.claims.filter((c) => c.origin.part === "IMAGE").length,
            fromReading: guarded.claims.filter((c) => c.origin.part === "READING").length,
            refusedClaims: guarded.refusedClaims.length,
            transcriptChars: guarded.transcripts.reduce((n, t) => n + t.length, 0),
            readingChars: guarded.readings.reduce((n, t) => n + t.length, 0)
          },
          "figure claim extraction guarded"
        );
        return {
          claims: guarded.claims,
          refusedClaims: guarded.refusedClaims,
          transcripts: guarded.transcripts,
          readings: guarded.readings,
          extractedBy
        };
      } catch (error) {
        const failure = aiProviderFailure(error, Date.now() - askedAt);

        request.log.error(
          {
            aiProviderError: safeErrorSummary(error),
            aiProviderOutcome: failure.body.error,
            waitedMs: failure.body.waitedMs,
            timeoutMs: limits.timeoutMs
          },
          "OpenAI request failed for a figure claim extraction"
        );

        return reply.code(failure.status).send(failure.body);
      }
    }
  );

  /**
   * Tags for one library picture (Acropora OS Médiatár, task mediatar-ai-cimkezes): the OS sends one Immich thumbnail or
   * preview and the closed lists, and gets back only keys from those lists (`media-tags.ts`). The token counts go back with
   * the tags, because the OS keeps the cost of every run. Like the figure route, the body carries an image, so it has its
   * own size limit and the token is checked before the body is read. Nothing is stored here, and the log has counts only.
   */
  app.post(
    "/v1/media-tags",
    {
      bodyLimit: MEDIA_TAGS_BODY_LIMIT,
      onRequest: async (request, reply) => {
        if (!tokenIsValid(request.headers.authorization)) return reply.code(401).send({ error: "unauthorized" });
      }
    },
    async (request, reply) => {
      if (!tokenIsValid(request.headers.authorization)) {
        return reply.code(401).send({ error: "unauthorized" });
      }

      if (!consumeRateLimits(routeRateBuckets(request))) {
        return reply.code(429).header("Retry-After", "60").send({ error: "rate limit exceeded" });
      }

      const parsed = parseMediaTagRequest(request.body);

      if (!parsed.ok) {
        return reply.code(400).send({ error: parsed.error });
      }

      if (!process.env.OPENAI_API_KEY) {
        return reply.code(503).send({ error: "AI provider is not configured" });
      }

      const model = mediaTagModel();
      const promptVersion = mediaTagsPromptVersion(parsed.request.promptVariant);
      const taggedBy = `${model} ${promptVersion}`;
      const askedAt = Date.now();

      try {
        const response = await openai.responses.create({
          model,
          instructions: mediaTagInstructions(parsed.request.promptVariant),
          input: mediaTagInput(parsed.request),
          text: CLAIMS_AS_JSON,
          store: false
        });

        const usage = readUsage(response) ?? null;
        const incomplete =
          response.status === "incomplete" ? (response.incomplete_details?.reason ?? "unknown") : null;
        // WHICH keys were dropped and WHY (card ce7a1796, acrobot's word 2026-12-08): the part, the refusal kind and the key, in the closed form of
        // `droppedKeyReport` (a key-shaped text or NOT_KEY_SHAPED, at most 20 entries and the count of all). The model's free text is never in it.
        const observed: ObservedDrop[] = [];
        const guarded = guardMediaTags(response.output_text ?? "", parsed.request, incomplete, (drop) => observed.push(drop));
        const { droppedKeys, droppedKeysTotal } = droppedKeyReport(observed);

        if (!guarded.ok) {
          request.log.warn({ refusal: guarded.refusal, detail: guarded.detail }, "the media tag answer was refused by the guard");
          return { refusal: guarded.refusal, detail: guarded.detail, taggedBy, model, promptVersion, usage };
        }

        request.log.info(
          {
            taxa: guarded.tags.taxa.length,
            equipment: guarded.tags.equipment.length,
            dropped: guarded.dropped.length,
            // the refusal kinds of every dropped part, the keys named in the response, and the taxa kept
            droppedRefusals: guarded.dropped.map((d) => `${d.part}:${d.refusal}`),
            droppedKeys: droppedKeys.map((d) => `${d.part}:${d.refusal}:${d.key}`),
            keptTaxa: guarded.tags.taxa.map((t) => t.key),
            detail: parsed.request.detail,
            inputTokens: usage?.inputTokens,
            outputTokens: usage?.outputTokens,
            ms: Date.now() - askedAt
          },
          "media tags guarded"
        );
        return { tags: guarded.tags, dropped: guarded.dropped, droppedKeys, droppedKeysTotal, taggedBy, model, promptVersion, usage };
      } catch (error) {
        const failure = aiProviderFailure(error, Date.now() - askedAt);

        request.log.error(
          {
            aiProviderError: safeErrorSummary(error),
            aiProviderOutcome: failure.body.error,
            waitedMs: failure.body.waitedMs,
            timeoutMs: limits.timeoutMs
          },
          "OpenAI request failed for media tags"
        );

        return reply.code(failure.status).send(failure.body);
      }
    }
  );

  /**
   * An answer from accepted knowledge only (Acropora OS research knowledge
   * base, S6 mode A, internal pilot). The OS server calls it with the shared
   * token: the question, the claims it may be answered from (each one finished
   * sentence) and its fixed sentences. The model selects and orders; the guard
   * keeps a sentence only if it IS a statement sent (or a fixed sentence) and
   * writes the [[claim:id]] marker itself. The OS gates the result again;
   * nothing is stored here. A model answer the guard cannot read is a 200 with
   * `refusal`.
   */
  app.post("/v1/knowledge-answers", async (request, reply) => {
    if (!tokenIsValid(request.headers.authorization)) {
      return reply.code(401).send({
        error: "unauthorized"
      });
    }

    if (!consumeRateLimits(routeRateBuckets(request))) {
      return reply
        .code(429)
        .header("Retry-After", "60")
        .send({
          error: "rate limit exceeded"
        });
    }

    const parsed = parseKnowledgeAnswerRequest(request.body);

    if (!parsed.ok) {
      return reply.code(400).send({
        error: parsed.error
      });
    }

    if (!process.env.OPENAI_API_KEY) {
      return reply.code(503).send({
        error: "AI provider is not configured"
      });
    }

    const model = process.env.OPENAI_MODEL ?? "gpt-5.1";
    const answeredBy = `${model} ${KNOWLEDGE_ANSWER_PROMPT_VERSION}`;
    const askedAt = Date.now();

    try {
      const response = await openai.responses.create({
        model,
        instructions: knowledgeAnswerInstructions(),
        input: [
          {
            role: "user",
            content: knowledgeAnswerInput(parsed.request)
          }
        ],
        store: false
      });

      const guarded = guardKnowledgeAnswer(response.output_text ?? "", parsed.request);

      if (!guarded.ok) {
        request.log.warn({ refusal: guarded.refusal }, "the knowledge answer was refused by the guard");
        return { refusal: guarded.refusal, answeredBy };
      }

      // counts and codes only: the question is the user's text
      request.log.info(
        {
          sentences: guarded.sentences.length,
          cited: guarded.sentences.filter((s) => s.claimId !== null).length,
          refused: guarded.refused.map((r) => r.refusal)
        },
        "knowledge answer guarded"
      );
      return { answer: guarded.answer, sentences: guarded.sentences, refused: guarded.refused, answeredBy };
    } catch (error) {
      const failure = aiProviderFailure(error, Date.now() - askedAt);

      request.log.error(
        {
          aiProviderError: safeErrorSummary(error),
          aiProviderOutcome: failure.body.error,
          waitedMs: failure.body.waitedMs,
          timeoutMs: limits.timeoutMs
        },
        "OpenAI request failed for a knowledge answer"
      );

      return reply.code(failure.status).send(failure.body);
    }
  });

  /**
   * Mode B, step 1 (Acropora OS research knowledge base, S6, editor only):
   * the editor's Hungarian question as at most three English search
   * expressions. The guard keeps only the search syntax; the OS sends them to
   * the literature APIs. Nothing is stored here.
   */
  app.post("/v1/research-queries", async (request, reply) => {
    if (!tokenIsValid(request.headers.authorization)) {
      return reply.code(401).send({
        error: "unauthorized"
      });
    }

    if (!consumeRateLimits(routeRateBuckets(request))) {
      return reply
        .code(429)
        .header("Retry-After", "60")
        .send({
          error: "rate limit exceeded"
        });
    }

    const parsed = parseResearchQuestion(request.body);

    if (!parsed.ok) {
      return reply.code(400).send({
        error: parsed.error
      });
    }

    if (!process.env.OPENAI_API_KEY) {
      return reply.code(503).send({
        error: "AI provider is not configured"
      });
    }

    const model = process.env.OPENAI_MODEL ?? "gpt-5.1";
    const writtenBy = `${model} ${RESEARCH_QUERIES_PROMPT_VERSION}`;
    const askedAt = Date.now();

    try {
      const response = await openai.responses.create({
        model,
        instructions: researchQueriesInstructions(),
        input: [
          {
            role: "user",
            content: JSON.stringify({ question: parsed.question })
          }
        ],
        store: false
      });

      const guarded = guardResearchQueries(response.output_text ?? "");

      if (!guarded.ok) {
        request.log.warn({ refusal: guarded.refusal }, "the research queries was refused by the guard");
        return { refusal: guarded.refusal, writtenBy };
      }

      // counts and codes only: the question is the editor's text
      request.log.info({ queries: guarded.queries.length, refused: guarded.refused.map((r) => r.refusal) }, "the research queries guarded");
      return { queries: guarded.queries, refused: guarded.refused, writtenBy };
    } catch (error) {
      const failure = aiProviderFailure(error, Date.now() - askedAt);

      request.log.error(
        {
          aiProviderError: safeErrorSummary(error),
          aiProviderOutcome: failure.body.error,
          waitedMs: failure.body.waitedMs,
          timeoutMs: limits.timeoutMs
        },
        "OpenAI request failed for the research queries"
      );

      return reply.code(failure.status).send(failure.body);
    }
  });

  /**
   * Mode B, step 4 (S6, editor only): a Hungarian summary written ONLY from
   * the candidate claims the OS extracted and checked. Every sentence must
   * carry markers of claims sent, and every number in it must be a number of
   * the claims it cites; the rest is dropped with its reason. The OS stores
   * the result as a research DRAFT, marked as model text. Nothing is stored
   * here.
   */
  app.post("/v1/research-summaries", async (request, reply) => {
    if (!tokenIsValid(request.headers.authorization)) {
      return reply.code(401).send({
        error: "unauthorized"
      });
    }

    if (!consumeRateLimits(routeRateBuckets(request))) {
      return reply
        .code(429)
        .header("Retry-After", "60")
        .send({
          error: "rate limit exceeded"
        });
    }

    const parsed = parseSummaryRequest(request.body);

    if (!parsed.ok) {
      return reply.code(400).send({
        error: parsed.error
      });
    }

    if (!process.env.OPENAI_API_KEY) {
      return reply.code(503).send({
        error: "AI provider is not configured"
      });
    }

    const model = process.env.OPENAI_MODEL ?? "gpt-5.1";
    const writtenBy = `${model} ${RESEARCH_SUMMARY_PROMPT_VERSION}`;
    const askedAt = Date.now();

    try {
      const response = await openai.responses.create({
        model,
        instructions: researchSummaryInstructions(),
        input: [
          {
            role: "user",
            content: researchSummaryInput(parsed.request)
          }
        ],
        store: false
      });

      const guarded = guardResearchSummary(response.output_text ?? "", parsed.request);

      if (!guarded.ok) {
        request.log.warn({ refusal: guarded.refusal }, "the research summary was refused by the guard");
        return { refusal: guarded.refusal, writtenBy };
      }

      // counts and codes only: the question is the editor's text
      request.log.info(
        { kept: guarded.kept, dropped: guarded.dropped.map((d) => d.drop), markersMoved: guarded.markersMoved },
        "the research summary guarded"
      );
      return {
        summary: guarded.summary,
        kept: guarded.kept,
        dropped: guarded.dropped,
        markersMoved: guarded.markersMoved,
        writtenBy
      };
    } catch (error) {
      const failure = aiProviderFailure(error, Date.now() - askedAt);

      request.log.error(
        {
          aiProviderError: safeErrorSummary(error),
          aiProviderOutcome: failure.body.error,
          waitedMs: failure.body.waitedMs,
          timeoutMs: limits.timeoutMs
        },
        "OpenAI request failed for a research summary"
      );

      return reply.code(failure.status).send(failure.body);
    }
  });

  /**
   * What somebody thought of one answer.
   *
   * The judgement lives here rather than in the browser because that is the
   * entire point of collecting it: a rating kept in page state is gone on
   * reload, and a measurement that disappears when a tab closes is not a
   * measurement. The internal test surface is how the answers get judged, and
   * this is where the judgement lands.
   *
   * It is a separate call rather than a field on the chat request, because
   * the judgement happens after the answer has been read - sometimes minutes
   * after, sometimes changed once the next answer puts it in context.
   */
  app.post<{
    Params: { messageId: string };
    Body: {
      axis?: unknown;
      rating?: unknown;
      ratedBy?: unknown;
    };
  }>("/v1/messages/:messageId/rating", async (request, reply) => {
    if (!tokenIsValid(request.headers.authorization)) {
      return reply.code(401).send({
        error: "unauthorized"
      });
    }

    if (!consumeRateLimit(`rating:${rateKeyOf(request)}`, ratingLimitPerMinute)) {
      return reply
        .code(429)
        .header("Retry-After", "60")
        .send({
          error: "rate limit exceeded"
        });
    }

    const { messageId } = request.params;

    if (!UUID_PATTERN.test(messageId)) {
      return reply.code(400).send({
        error: "invalid messageId"
      });
    }

    const axis = request.body?.axis;

    if (!isRatingAxis(axis)) {
      /**
       * The axis is required, with no default.
       *
       * Defaulting to `accuracy` would be the convenient choice and the wrong
       * one: a caller that forgot the field would silently file a judgement
       * about wording as a judgement about facts, and nothing downstream could
       * tell the difference afterwards.
       */
      return reply.code(400).send({
        error: "invalid axis",
        allowed: RATING_AXES
      });
    }

    const rating = request.body?.rating;

    if (!isRatingForAxis(axis, rating)) {
      /**
       * The accepted values travel with the refusal, and they are the values
       * OF THIS AXIS.
       *
       * A bare "invalid rating" would leave the caller guessing at a list that
       * lives in two repositories, and the surface in front is written by
       * somebody who cannot read this file. Answering with the whole
       * vocabulary of both axes would be worse than useless here: it would
       * suggest that `natural` is a thing to send about facts.
       */
      return reply.code(400).send({
        error: "invalid rating",
        axis,
        allowed: RATINGS_BY_AXIS[axis]
      });
    }

    const ratedByRaw = request.body?.ratedBy;
    const ratedBy =
      typeof ratedByRaw === "string" ? ratedByRaw.trim().slice(0, 128) : "";

    if (!ratedBy) {
      /**
       * Required, and not defaulted to something anonymous.
       *
       * Who judged an answer is half of what makes the judgement readable
       * later: two people disagreeing about the same answer is a finding, and
       * it is invisible if both rows say "someone". It is also what lets a
       * person change their own mind without overwriting anybody else's.
       */
      return reply.code(400).send({
        error: "ratedBy is required"
      });
    }

    const clientKey = ownerKeyOf(request);
    if (clientKey === null)
      return reply.code(400).send({ error: clientKeyRefusal(request.headers["x-client-key"]) });

    if (!(await ratings.answerIsRatable(messageId, clientKey))) {
      /**
       * One 404 for three different situations - no such message, someone
       * else's conversation, or a question rather than an answer - and that is
       * deliberate: distinguishing them would tell the caller which message
       * ids exist.
       */
      return reply.code(404).send({
        error: "answer not found"
      });
    }

    const stored = await ratings.rateAnswer({
      messageId,
      axis,
      rating,
      ratedBy
    });

    return reply.code(200).send(stored);
  });

  /**
   * The judgements already given in one conversation.
   *
   * Read back by the surface so a rating survives a reload, which is what
   * storing it was for.
   */
  app.get<{
    Params: { conversationId: string };
  }>("/v1/conversations/:conversationId/ratings", async (request, reply) => {
    if (!tokenIsValid(request.headers.authorization)) {
      return reply.code(401).send({
        error: "unauthorized"
      });
    }

    const { conversationId } = request.params;

    if (!UUID_PATTERN.test(conversationId)) {
      return reply.code(400).send({
        error: "invalid conversationId"
      });
    }

    const clientKey = ownerKeyOf(request);
    if (clientKey === null)
      return reply.code(400).send({ error: clientKeyRefusal(request.headers["x-client-key"]) });

    return {
      conversationId,
      ratings: await ratings.conversationRatings(conversationId, clientKey)
    };
  });

  return app;
}
