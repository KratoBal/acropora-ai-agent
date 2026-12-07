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
 */
export const ACCESS_TOKENS_ENV = "API_ACCESS_TOKENS";
export const LEGACY_ACCESS_TOKEN_ENV = "API_ACCESS_TOKEN";
export const LEGACY_CALLER = "default";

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
  const raw = environment[ACCESS_TOKENS_ENV]?.trim();

  if (raw) {
    const names = new Set<string>();
    const seen = new Map<string, string>();
    raw.split(",").forEach((part, index) => {
      const at = `${ACCESS_TOKENS_ENV} entry ${index + 1}`;
      const separator = part.indexOf("=");
      if (separator < 0) throw new AccessTokenConfigError(`${at}: expected name=token`);
      const name = part.slice(0, separator).trim();
      const token = part.slice(separator + 1).trim();
      if (!CALLER_NAME.test(name))
        throw new AccessTokenConfigError(`${at}: caller name must match ${CALLER_NAME}`);
      if (name === LEGACY_CALLER)
        throw new AccessTokenConfigError(`${at}: "${LEGACY_CALLER}" is reserved for ${LEGACY_ACCESS_TOKEN_ENV}`);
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
  }

  const legacy = environment[LEGACY_ACCESS_TOKEN_ENV];
  if (legacy) {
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
  // keyed on both raw values: a test, or a rotation, that changes the environment is seen at once
  const raw = `${environment[ACCESS_TOKENS_ENV] ?? ""}\u0000${environment[LEGACY_ACCESS_TOKEN_ENV] ?? ""}`;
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

/** For the start: a configuration error stops the process with the entry named, before it listens. */
export function assertAccessTokenConfig(environment: NodeJS.ProcessEnv = process.env): string[] {
  const entries = parseAccessTokens(environment);
  return entries.map((entry) => entry.name);
}

/** Every configured token value, for the log redaction pass. */
export function accessTokenValues(environment: NodeJS.ProcessEnv): string[] {
  const raw = environment[ACCESS_TOKENS_ENV];
  if (!raw) return [];
  return raw
    .split(",")
    .map((part) => part.slice(part.indexOf("=") + 1).trim())
    .filter((value) => value.length > 0);
}
