import { createHash, timingSafeEqual } from "node:crypto";

/**
 * WHO IS CALLING (Security Baseline B43, task b43-ai-nevesitett-tokenek).
 *
 * Until this file the service accepted ONE token, `API_ACCESS_TOKEN`, and
 * nothing else. Measured on 57ce988 (exchange/biztonsag/baseline/
 * b-ellenorizendo-sorok-2026-12-06.md): if the live OS and the stage OS call
 * the same instance, they must hold the same token, the service cannot tell
 * them apart, one cannot be revoked without the other, and an `os-user:<id>`
 * client key from the stage (a copy of the live user ids) names the SAME
 * conversations and rate bucket as the live user with that id.
 *
 * `API_ACCESS_TOKENS` names each caller: `os-live=<token>,os-stage=<token>`.
 * A named caller's conversations, ratings and rate buckets live under its own
 * name (`os-stage/os-user:12`), so the two environments no longer share them,
 * and each token is revoked by deleting one entry.
 *
 * `API_ACCESS_TOKEN` keeps working unchanged as the caller `default`, with NO
 * prefix, so the conversations stored before this change stay continuable
 * for whoever still uses it. Moving a caller to a named token is therefore a
 * deliberate step: its older conversations stay readable to retention and the
 * database, but it cannot continue them under the new name.
 *
 * UNLESS THE NEW NAME KEEPS THE OLD NAMESPACE (B43 for the live OS, task
 * b43-elo-os-atallas): `API_ACCESS_TOKEN_NAMESPACE_OF=os-live:default` lets the
 * caller `os-live` own what `default` owned (the bare keys), and
 * `os-stage-b:os-stage` lets a new stage token own `os-stage/`. Nothing stored
 * moves: the stored keys stay as they are, the new token reaches them, and
 * while both tokens are configured either one works, so a caller can switch
 * at any moment and switch back with the environment alone. Then the old
 * token is removed. The NAME stays the caller's own (logs say `os-live`); only
 * the namespace is shared, and only by an explicit line here. Why not a data
 * migration: the bare keys hold the live OS's conversations AND the stage
 * OS's from before B43, with the same user ids, so no migration could move
 * only the live ones.
 */
export const ACCESS_TOKENS_ENV = "API_ACCESS_TOKENS";
export const NAMESPACE_OF_ENV = "API_ACCESS_TOKEN_NAMESPACE_OF";
export const LEGACY_ACCESS_TOKEN_ENV = "API_ACCESS_TOKEN";
export const LEGACY_CALLER = "default";
/**
 * The webshops' tokens (`shop-stage=<token>`), in a variable of their own: adding one never means rewriting the list that holds the live OS's token (acrobot
 * 80764: the hosting panel does not show a stored list, it can only be overwritten). Same format and same checks as `API_ACCESS_TOKENS`.
 */
export const SHOP_TOKENS_ENV = "SHOP_ACCESS_TOKENS";
/** The name says that a caller is a shop (`shop-channel.ts`), and the two lists agree on it: a `shop-` name in the other list stops the start. */
export const isShopCaller = (name: string | undefined): name is string => name !== undefined && name.startsWith("shop-");

/** Short enough to read in a log, strict enough that it cannot carry a separator or a path. */
const CALLER_NAME = /^[a-z][a-z0-9-]{1,31}$/;
/** A named token shorter than this is refused: the point of naming tokens is lost if one can be guessed. */
export const MIN_NAMED_TOKEN_LENGTH = 32;

export interface Caller {
  name: string;
  /** Prefix for everything a caller owns; empty for the legacy single token. */
  namespace: string;
}

interface Entry extends Caller {
  digest: Buffer;
}

export class AccessTokenConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AccessTokenConfigError";
  }
}

const digestOf = (value: string): Buffer => createHash("sha256").update(value, "utf8").digest();

/**
 * Parses the configuration. Throws on anything ambiguous: a malformed entry, a
 * repeated name, a token shared by two names (they could not be told apart,
 * which is the defect this file removes), a too short token. The error names
 * the entry by its POSITION and name, never by its value.
 */
export function parseAccessTokens(environment: NodeJS.ProcessEnv): Entry[] {
  const entries: Entry[] = [];
  const names = new Set<string>();
  const seen = new Map<string, string>();

  const readList = (variable: string) => {
    const raw = environment[variable]?.trim();
    if (!raw) return;
    raw.split(",").forEach((part, index) => {
      const at = `${variable} entry ${index + 1}`;
      const separator = part.indexOf("=");
      if (separator < 0) throw new AccessTokenConfigError(`${at}: expected name=token`);
      const name = part.slice(0, separator).trim();
      const token = part.slice(separator + 1).trim();
      if (!CALLER_NAME.test(name))
        throw new AccessTokenConfigError(`${at}: caller name must match ${CALLER_NAME}`);
      if (name === LEGACY_CALLER)
        throw new AccessTokenConfigError(`${at}: "${LEGACY_CALLER}" is reserved for ${LEGACY_ACCESS_TOKEN_ENV}`);
      if (isShopCaller(name) !== (variable === SHOP_TOKENS_ENV))
        throw new AccessTokenConfigError(`${at}: a name beginning with "shop-" belongs in ${SHOP_TOKENS_ENV}, and only such a name`);
      if (names.has(name)) throw new AccessTokenConfigError(`${at}: caller "${name}" is listed twice`);
      if (token.length < MIN_NAMED_TOKEN_LENGTH)
        throw new AccessTokenConfigError(`${at} ("${name}"): token shorter than ${MIN_NAMED_TOKEN_LENGTH} characters`);
      const key = digestOf(token).toString("hex");
      const other = seen.get(key);
      if (other) throw new AccessTokenConfigError(`${at}: "${name}" has the same token as "${other}"`);
      names.add(name);
      seen.set(key, name);
      entries.push({ name, namespace: `${name}/`, digest: digestOf(token) });
    });
  };

  readList(ACCESS_TOKENS_ENV);

  const inherited = environment[NAMESPACE_OF_ENV]?.trim();
  if (inherited) {
    const mapped = new Set<string>();
    inherited.split(",").forEach((part, index) => {
      const at = `${NAMESPACE_OF_ENV} entry ${index + 1}`;
      const separator = part.indexOf(":");
      if (separator < 0) throw new AccessTokenConfigError(`${at}: expected caller:owner`);
      const name = part.slice(0, separator).trim();
      const owner = part.slice(separator + 1).trim();
      const entry = entries.find((e) => e.name === name);
      // only a named caller of API_ACCESS_TOKENS: the legacy token keeps its own (empty) namespace
      if (!entry) throw new AccessTokenConfigError(`${at}: "${name}" is not a caller of ${ACCESS_TOKENS_ENV}`);
      if (mapped.has(name)) throw new AccessTokenConfigError(`${at}: "${name}" is listed twice`);
      // the owner need not be configured any more: after the old token is removed its namespace lives on in the stored keys
      if (owner !== LEGACY_CALLER && !CALLER_NAME.test(owner))
        throw new AccessTokenConfigError(`${at}: owner must be "${LEGACY_CALLER}" or match ${CALLER_NAME}`);
      if (owner === name) throw new AccessTokenConfigError(`${at}: "${name}" cannot own its own namespace twice`);
      mapped.add(name);
      entry.namespace = owner === LEGACY_CALLER ? "" : `${owner}/`;
    });
  }

  // after the namespaces: a shop stores under its own name only, so it can neither keep nor take over another caller's
  readList(SHOP_TOKENS_ENV);

  const legacy = environment[LEGACY_ACCESS_TOKEN_ENV];
  // a value of spaces only is no token (measured 2026-12-07: " " admitted a bare "Bearer" plus two spaces as the caller default);
  // an empty, blank or missing API_ACCESS_TOKEN means the legacy caller is gone, which is how it is retired
  if (legacy && legacy.trim()) {
    const digest = digestOf(legacy);
    const clash = entries.find((entry) => timingSafeEqual(entry.digest, digest));
    if (clash)
      throw new AccessTokenConfigError(
        `${LEGACY_ACCESS_TOKEN_ENV} equals the token of "${clash.name}"; remove one of them`
      );
    entries.push({ name: LEGACY_CALLER, namespace: "", digest });
  }

  return entries;
}

let cache: { raw: string; entries: Entry[] | AccessTokenConfigError } | null = null;

function currentEntries(environment: NodeJS.ProcessEnv): Entry[] | AccessTokenConfigError {
  // keyed on every raw value: a test, or a rotation, that changes the environment is seen at once
  const raw = [ACCESS_TOKENS_ENV, SHOP_TOKENS_ENV, LEGACY_ACCESS_TOKEN_ENV, NAMESPACE_OF_ENV].map((k) => environment[k] ?? "").join("\u0000");
  if (cache?.raw !== raw) {
    let entries: Entry[] | AccessTokenConfigError;
    try {
      entries = parseAccessTokens(environment);
    } catch (error) {
      if (!(error instanceof AccessTokenConfigError)) throw error;
      entries = error;
    }
    cache = { raw, entries };
  }
  return cache.entries;
}

/**
 * The caller an `Authorization: Bearer <token>` header names, or null.
 *
 * Every configured token is compared, in constant time on fixed-length
 * digests, so neither the position of the match nor the token's length shows
 * in the timing. A broken configuration admits NOBODY (fail closed); the
 * process refuses to start with it anyway (`assertAccessTokenConfig`).
 */
export function callerFor(
  authorization: string | undefined,
  environment: NodeJS.ProcessEnv = process.env
): Caller | null {
  const entries = currentEntries(environment);
  if (entries instanceof AccessTokenConfigError) return null;
  if (typeof authorization !== "string" || !authorization.startsWith("Bearer ")) return null;

  const offered = digestOf(authorization.slice("Bearer ".length));
  let found: Entry | null = null;
  for (const entry of entries) {
    if (timingSafeEqual(entry.digest, offered) && found === null) found = entry;
  }
  return found === null ? null : { name: found.name, namespace: found.namespace };
}

/**
 * For the start: a configuration error stops the process with the entry named, before it listens. A caller that keeps another's
 * namespace is listed with it (`os-live -> default`), so the start log says who shares what.
 */
export function assertAccessTokenConfig(environment: NodeJS.ProcessEnv = process.env): string[] {
  const entries = parseAccessTokens(environment);
  return entries.map((entry) => {
    const own = entry.name === LEGACY_CALLER ? "" : `${entry.name}/`;
    if (entry.namespace === own) return entry.name;
    return `${entry.name} -> ${entry.namespace === "" ? LEGACY_CALLER : entry.namespace.slice(0, -1)}`;
  });
}

/** Every configured token value, for the log redaction pass. */
export function accessTokenValues(environment: NodeJS.ProcessEnv): string[] {
  return [environment[ACCESS_TOKENS_ENV], environment[SHOP_TOKENS_ENV]]
    .flatMap((raw) => (raw ?? "").split(","))
    .map((part) => part.slice(part.indexOf("=") + 1).trim())
    .filter((value) => value.length > 0);
}
