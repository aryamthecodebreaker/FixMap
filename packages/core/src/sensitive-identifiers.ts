/**
 * Which names in code hold a secret. Two published heuristics, kept lexical and local:
 * - Head noun (ClueFinder, Nan et al., NDSS 2018): a secret word counts only as the last word of an
 *   identifier, so `userPassword` and `apiKey` count but `passwordPolicy` and `tokenExpiry` do not.
 *   ClueFinder reports this cut false positives from 14.5% to 8.5% against keyword matching.
 * - Veto words (after GitHub CodeQL's SensitiveDataHeuristics): a name that describes handling a
 *   secret (hashed, masked, redacted, encrypted) or a related thing (policy, url, path, name) is not
 *   the secret. A bare `token` is not a secret either; qualified tokens (authToken) are.
 */
const SECRET_HEADS = new Set(["password", "passwd", "pwd", "passphrase", "secret", "secrets", "credential", "credentials", "creds",
  // Personal and payment data (CodeQL's private-info category).
  "ssn", "cvv", "cvc", "iban", "email", "dob"]);
const NUMBER_QUALIFIERS = new Set(["card", "phone", "account", "passport", "license", "ssn", "credit"]);
const KEY_QUALIFIERS = new Set(["api", "private", "access", "secret", "signing", "encryption"]);
const TOKEN_QUALIFIERS = new Set(["api", "auth", "access", "refresh", "session", "bearer", "id", "oauth", "jwt", "csrf", "personal"]);
const VETO = new Set([
  "hash", "hashed", "digest", "redact", "redacted", "redaction", "mask", "masked", "masking", "encrypt", "encrypted", "encryption",
  "policy", "length", "len", "min", "max", "url", "uri", "path", "file", "name", "expiry", "expires", "expiration", "prompt",
  "field", "label", "type", "count", "required", "reset", "validator", "strength", "is", "has", "should", "enabled"
]);

/** Splits camelCase, PascalCase, snake_case, kebab-case and digits into lowercase words. */
export function identifierWords(identifier: string): string[] {
  return identifier
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
}

export function isSensitiveIdentifier(identifier: string): boolean {
  const words = identifierWords(identifier);
  if (words.length === 0 || words.some((word) => VETO.has(word))) return false;
  const last = words[words.length - 1]!;
  const previous = words[words.length - 2];
  if (SECRET_HEADS.has(last)) return true;
  if (last === "apikey" || last === "privatekey") return true;
  if (last === "key" && previous !== undefined && KEY_QUALIFIERS.has(previous)) return true;
  if (last === "token" && previous !== undefined && TOKEN_QUALIFIERS.has(previous)) return true;
  if (last === "number" && previous !== undefined && NUMBER_QUALIFIERS.has(previous)) return true;
  if (last === "address" && previous === "email") return true;
  return false;
}

/**
 * A secret word that formats a value inside a string literal: `password=`, `api key: {}`,
 * `password {args.pw}`, `password %s`, or a structured-logging placeholder `{Password}`. Prose that
 * merely mentions a secret ("no saved password") has no value after the word.
 */
const SECRET_WORD = String.raw`(?:password|passwd|passphrase|secret|api[_ -]?key|private[_ -]?key|access[_ -]?key|auth[_ -]?token|access[_ -]?token|credentials?|card[_ -]?number|ssn)`;
const LITERAL_SECRET_FIELD = new RegExp(String.raw`${SECRET_WORD}\s*(?:[=:]|\{|%[sdvrq]|\$\{?\w)|\{\s*${SECRET_WORD}\s*\}`, "i");

const STRING_LITERAL = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
const NO_TAINT: ReadonlySet<string> = new Set();

/**
 * Whether a call's argument text carries secret data: a sensitive identifier among the arguments
 * (outside string literals), a name earlier assigned from secret data (`tainted`), or a literal that
 * formats a secret field. Prose about a secret ("no saved password") does not count.
 */
export function argumentsCarrySecret(argumentsText: string, tainted: ReadonlySet<string> = NO_TAINT): boolean {
  const literals: string[] = [];
  const code = argumentsText.replace(STRING_LITERAL, (literal) => {
    literals.push(literal);
    return " ";
  });
  if (literals.some((literal) => LITERAL_SECRET_FIELD.test(literal))) return true;
  return (code.match(/[A-Za-z_$][\w$]*/g) ?? []).some((name) => isSensitiveIdentifier(name) || tainted.has(name));
}

const MAX_TAINTED = 100;
/** Error and status names in multi-value assignments (`key, err := ...`, `v, ok := ...`) never hold the secret. */
const NEVER_TAINTED = new Set(["err", "error", "e", "ok", "_"]);
/** A call's argument list (nested once): `name(...)` or `)(...)`. */
const CALL_ARGUMENTS = /([A-Za-z_$\])][\w$]*\s*)\((?:[^()]|\([^()]*\))*\)/g;
const ASSIGNMENT = /^\s*(?:(?:const|let|var|val|final|my|auto)\s+)?([A-Za-z_$][\w$]*(?:\s*,\s*[A-Za-z_$][\w$]*)*)\s*:?=(?!=)\s*(.+)$/;

/**
 * Names assigned from secret data or a credential-carrying object within one file, followed for two
 * assignments (published leak flows are short: 2-4 statements, Zhao et al., SANER 2026). Lexical and
 * file-local: no scopes, no calls.
 */
export function taintedNames(text: string): Set<string> {
  const tainted = new Set<string>();
  const assignments = text.split("\n").flatMap((line) => {
    const match = ASSIGNMENT.exec(line);
    if (!match) return [];
    const names = match[1]!.split(",").map((name) => name.trim()).filter((name) => name && !NEVER_TAINTED.has(name));
    // A call's result is not secret because a secret went in (`resp, err := http.Get(url + apiKey)`),
    // so call arguments are dropped; a tuple or grouping after `=` is kept.
    return [{ names, value: match[2]!.replace(CALL_ARGUMENTS, "$1()") }];
  });
  for (let pass = 0; pass < 2 && tainted.size < MAX_TAINTED; pass += 1) {
    for (const { names, value } of assignments) {
      // Only carriers that almost always hold credentials taint a name; config/options/req appear in
      // so many assignments that following them doubled the flagged share on development run 8.
      if (!argumentsCarrySecret(value, tainted) && !carriesCredentialObject(value)) continue;
      for (const name of names) if (tainted.size < MAX_TAINTED) tainted.add(name);
    }
  }
  return tainted;
}

/**
 * Whole-object logging (Deng et al., APSEC 2020: the leading root cause of secrets in logs): a log
 * call that receives an object which usually carries credentials, or dumps one whole, even though
 * no secret word appears in the call.
 */
const CREDENTIAL_CARRIERS = new Set(["req", "request", "headers", "header", "config", "cfg", "conf", "settings", "options", "opts", "env", "environ", "session", "auth", "credentials", "creds", "secrets"]);
const ENVIRONMENT_DUMP = /\bprocess\.env\b(?!\.)|\bos\.environ\b(?!\[|\.get)|\benv::vars\s*\(|\bSystem\.getenv\s*\(\s*\)|\bEnvironment\.GetEnvironmentVariables\s*\(/;
const WHOLE_DUMP = /(?:%\+?v|\{:\??#?\}|\{:#?\?\}|\brepr\s*\(|\bJSON\.stringify\s*\(|\bjson\.dumps\s*\(|\binspect\s*\()/;

export function argumentsLogWholeObject(argumentsText: string): boolean {
  if (ENVIRONMENT_DUMP.test(argumentsText)) return true;
  const code = argumentsText.replace(STRING_LITERAL, " ");
  // A carrier passed whole: `request`, `cfg`, `req.headers` (a carrier member that is itself a carrier).
  const passedWhole = (code.match(/[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/g) ?? []).some((expression) => {
    const parts = expression.split(".").map((part) => part.toLowerCase());
    return CREDENTIAL_CARRIERS.has(parts[parts.length - 1]!) && parts.every((part) => CREDENTIAL_CARRIERS.has(part) || part === parts[0]);
  });
  if (passedWhole) return true;
  // A dump format applied to a carrier: "%+v" with cfg, JSON.stringify(options), repr(settings).
  return WHOLE_DUMP.test(argumentsText) && (code.match(/[A-Za-z_$][\w$]*/g) ?? []).some((name) => CREDENTIAL_CARRIERS.has(name.toLowerCase()));
}

const CREDENTIAL_OBJECTS = new Set(["headers", "header", "environ", "env", "session", "auth", "credentials", "creds", "secrets"]);

/** A value that is, or is a member of, an object that almost always holds credentials (resp.headers, os.environ). */
function carriesCredentialObject(value: string): boolean {
  if (ENVIRONMENT_DUMP.test(value)) return true;
  const code = value.replace(STRING_LITERAL, " ");
  return (code.match(/[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/g) ?? [])
    .some((expression) => CREDENTIAL_OBJECTS.has(expression.split(".").pop()!.toLowerCase()));
}
