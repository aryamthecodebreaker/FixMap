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

/**
 * Whether a call's argument text carries secret data: a sensitive identifier among the arguments
 * (outside string literals), or a literal that formats a secret field. Prose about a secret
 * ("no saved password") does not count.
 */
export function argumentsCarrySecret(argumentsText: string): boolean {
  const literals: string[] = [];
  const code = argumentsText.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, (literal) => {
    literals.push(literal);
    return " ";
  });
  if (literals.some((literal) => LITERAL_SECRET_FIELD.test(literal))) return true;
  return (code.match(/[A-Za-z_$][\w$]*/g) ?? []).some(isSensitiveIdentifier);
}
