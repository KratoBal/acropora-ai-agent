/**
 * Asking the Acropora OS about products.
 *
 * Balazs decided on 2026-08-27 who searches: the OS does. It builds the
 * product context from the user's question, and this service receives it. If
 * the hits are not precise enough, this service may ask AGAIN - and that
 * second ask is what this module is.
 *
 * **The caller knows nothing about how the search works, and that is the
 * design rather than an omission.** Whether a full-text index, a trigram
 * match or a vector store answers on the other side, this module sends a
 * question and forwards what comes back. The moment it started sorting,
 * filtering or re-ranking the hits, "swappable search" would stop being true:
 * the engine would have a second half living over here, and changing it would
 * mean changing both.
 *
 * So: no re-ordering, no client-side filtering, no interpretation of
 * relevance. The projection travels through unchanged.
 */

import { CONTACT_PLACEHOLDER, maskContacts } from "./contact-mask.js";

/** The OS endpoint, as `acropora-os` defines it. */
export const PRODUCT_SEARCH_PATH = "/integrations/ai-product-search";

/**
 * How long to wait for a catalogue search.
 *
 * Far shorter than the model call, because it is a different kind of work: a
 * query against an index, not a generation. Inheriting the forty second model
 * budget would mean a person waiting most of a minute for a lookup that
 * either answers quickly or is broken.
 */
export const PRODUCT_SEARCH_TIMEOUT_MS = 8_000;

/**
 * The token for THIS door, and deliberately not the customer-context one.
 *
 * The OS guards the two endpoints with two separate mechanisms, each
 * accepting exactly one token record. Reusing `ACROPORA_OS_AI_SERVICE_TOKEN`
 * here would simply be refused - but the reason to keep them apart is not
 * that it would fail. It is that one leaked credential must not carry two
 * systems.
 */
export const PRODUCT_SEARCH_TOKEN_ENV = "ACROPORA_OS_PRODUCT_SEARCH_TOKEN";

export interface ProductSearchConfig {
  baseUrl: string;
  token: string;
}

/**
 * Both halves are required together. A base url without a token produces a
 * call the OS answers with 401; a token without a url has nowhere to go.
 * `null` means "we cannot ask", which the caller turns into a stated failure
 * rather than an empty result - the two are not the same, and a search that
 * silently returns nothing would look like a catalogue with nothing in it.
 */
export function productSearchConfig(
  environment: NodeJS.ProcessEnv = process.env
): ProductSearchConfig | null {
  const baseUrl = environment.ACROPORA_OS_BASE_URL?.trim();
  const token = environment[PRODUCT_SEARCH_TOKEN_ENV]?.trim();

  if (!baseUrl || !token) return null;

  return { baseUrl: baseUrl.replace(/\/+$/, ""), token };
}

export type ProductSearchErrorCode =
  | "product_search_not_configured"
  | "product_search_unauthorized"
  | "product_search_unavailable"
  | "product_search_bad_response";

export type ProductSearchOutcome =
  | { ok: true; result: unknown }
  | { ok: false; error: ProductSearchErrorCode; detail: string };

export interface ProductSearchOptions {
  /** A comparison over all packs of a product, never shown to anyone: in a shop's chat the ones the shop does not show count too (`shopSearch`). */
  everyPack?: boolean;
  environment?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Which OS is asked, when it is not the service-wide one (a shop's own, `shop-channel.ts`); null: none is set for this caller. */
  config?: ProductSearchConfig | null;
  /** The question travels in the body, not in the address, which a server on the way may write down (Acropora OS #3706). */
  inBody?: boolean;
}

/** The longest question the OS takes (its `AiProductSearchController`); a longer one is refused, and the model would be told of an outage. */
export const PRODUCT_SEARCH_MAX_QUERY = 200;

/**
 * A LONG MESSAGE (the chat takes 4000 characters): the question seldom stands at its beginning, so the LAST sentence with a question
 * mark is asked, and the beginning only when there is none (acrobot 79783). Either is cut between two words.
 */
function shortEnough(text: string): string {
  if (text.length <= PRODUCT_SEARCH_MAX_QUERY) return text;
  const question = text
    .split(/(?<=[.!?])\s+|\n+/)
    // a "?" inside a web address asks nothing, and a lone "?" holds nothing to search for
    .filter((sentence) => /\?(?![\p{L}\p{N}])/u.test(sentence) && /[\p{L}\p{N}]/u.test(sentence))
    .at(-1);
  const asked = (question ?? text).trim();
  if (asked.length <= PRODUCT_SEARCH_MAX_QUERY) return asked;
  const cut = asked.slice(0, PRODUCT_SEARCH_MAX_QUERY + 1).search(/\s+\S*$/);
  return asked.slice(0, cut > 0 ? cut : PRODUCT_SEARCH_MAX_QUERY);
}

/**
 * THE QUESTION WITHOUT CONTACT DATA (card c5c07674). It travels in the address of the request, and an address may be written to the
 * access log of any server on the way. So an e-mail address or a Hungarian telephone number never leaves here, whatever
 * `AI_CHAT_MASK_CONTACTS` says: that switch is about the model's input. The contact is taken out, not replaced by the mask's
 * placeholder: the OS requires every word, so "[elérhetőség]" would turn a good question into no hit. What the mask does not know
 * (a foreign number, a name) stays, as in `contact-mask.ts`.
 *
 * Nothing but a contact leaves a lone "-": the OS answers a question without letters with its own empty result, and an empty `q`
 * would come back as a refusal and be told to the model as an outage.
 */
export function searchableQuery(message: string): string {
  const { text } = maskContacts(message);
  // the contact goes first: a cut in the middle of one would leave a half the mask does not know
  return shortEnough(text.replaceAll(CONTACT_PLACEHOLDER, " ").trim()) || "-";
}

/**
 * Runs one catalogue search through the OS.
 *
 * The result is typed as `unknown` on purpose. The projection's shape is the
 * OS's to define and to version - it sends a `projectionVersion` with every
 * answer - and a mirrored interface over here would be a second copy that
 * drifts silently. What this module guarantees is the ENVELOPE: whether the
 * call succeeded, and if not, why.
 *
 * Failures are reported, never thrown, and never turned into an empty result.
 * "The search found nothing" and "the search could not run" must not look
 * alike: the first is an answer about the catalogue, the second is an outage,
 * and a model that cannot tell them apart will confidently say we carry
 * nothing.
 */
export async function searchProducts(
  input: { query: string; limit?: number },
  options: ProductSearchOptions = {}
): Promise<ProductSearchOutcome> {
  const config = options.config === undefined ? productSearchConfig(options.environment ?? process.env) : options.config;

  if (!config) {
    return {
      ok: false,
      error: "product_search_not_configured",
      detail: options.config === null ? "no product search is set for this caller" : `ACROPORA_OS_BASE_URL or ${PRODUCT_SEARCH_TOKEN_ENV} is not set`
    };
  }

  const query = new URLSearchParams({ q: searchableQuery(input.query) });

  if (input.limit !== undefined) query.set("limit", String(input.limit));

  const call = options.fetchImpl ?? fetch;
  const address = `${config.baseUrl}${PRODUCT_SEARCH_PATH}`;
  let response: Response;

  try {
    response = await call(
      options.inBody ? address : `${address}?${query.toString()}`,
      {
        method: options.inBody ? "POST" : "GET",
        headers: {
          authorization: `Bearer ${config.token}`,
          accept: "application/json",
          ...(options.inBody ? { "content-type": "application/json" } : {})
        },
        ...(options.inBody ? { body: JSON.stringify(Object.fromEntries(query)) } : {}),
        signal: AbortSignal.timeout(
          options.timeoutMs ?? PRODUCT_SEARCH_TIMEOUT_MS
        )
      }
    );
  } catch (error) {
    /**
     * Only the NAME of the failure travels. A transport error can carry the
     * request that failed, and that request holds the token.
     */
    const name = (error as Error)?.name ?? "unknown";

    return {
      ok: false,
      error: "product_search_unavailable",
      detail: name === "TimeoutError" ? "timeout" : "transport"
    };
  }

  if (response.status === 401 || response.status === 403) {
    return {
      ok: false,
      error: "product_search_unauthorized",
      detail: `os status ${response.status}`
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      error: "product_search_unavailable",
      detail: `os status ${response.status}`
    };
  }

  const body = await response.json().catch(() => null);

  if (!body || typeof body !== "object") {
    return {
      ok: false,
      error: "product_search_bad_response",
      detail: "body is not an object"
    };
  }

  return { ok: true, result: body };
}
