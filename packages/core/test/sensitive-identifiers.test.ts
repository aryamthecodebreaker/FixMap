import { describe, expect, it } from "vitest";
import { argumentsCarrySecret, argumentsLogWholeObject, isSensitiveIdentifier, taintedNames } from "../src/sensitive-identifiers.js";

// Head-noun rule after ClueFinder (Nan et al., NDSS 2018) and the veto idea of CodeQL's
// SensitiveDataHeuristics: a secret word counts only as the last word of a name, and names that
// describe handling (hash, mask, redact, policy, url, ...) never count.
describe("sensitive identifiers", () => {
  it.each(["password", "userPassword", "db_password", "apiKey", "API_KEY", "privateKey", "client_secret", "authToken", "access_token", "refreshToken", "credentials", "passphrase", "pwd"])(
    "%s is sensitive", (name) => expect(isSensitiveIdentifier(name)).toBe(true));

  it.each(["passwordPolicy", "tokenExpiry", "secretName", "tokenizer", "token", "hashedPassword", "maskPassword", "redactSecret", "passwordUrl", "isSecret", "keyword", "monkey", "cancellationToken", "nextPageToken"])(
    "%s is not sensitive", (name) => expect(isSensitiveIdentifier(name)).toBe(false));
});

describe("log call arguments", () => {
  it("counts a sensitive identifier among the arguments", () => {
    expect(argumentsCarrySecret('"request from {} with {}", user, credentials);')).toBe(true);
    expect(argumentsCarrySecret("cfg.APIKey)")).toBe(true);
  });

  it("counts a key=value literal that formats a secret", () => {
    expect(argumentsCarrySecret('"password=" + value)')).toBe(true);
    expect(argumentsCarrySecret('f"api_key: {k}")')).toBe(true);
  });

  it("does not count prose about a secret or a handled value", () => {
    expect(argumentsCarrySecret('"server has no saved password", name)')).toBe(false);
    expect(argumentsCarrySecret("maskPassword(input), tokenExpiry)")).toBe(false);
  });
});

describe("formatted secrets and personal data", () => {
  it("counts a secret word followed by an interpolation or a structured placeholder", () => {
    expect(argumentsCarrySecret('f"netplay password {args.netplaypass}")')).toBe(true);
    expect(argumentsCarrySecret('"sudo password: {}", pw)')).toBe(true);
    expect(argumentsCarrySecret('"Connecting with {Password}", c.Password)')).toBe(true);
  });

  it.each(["cardNumber", "card_number", "phoneNumber", "ssn", "userEmail", "email_address"])("%s is personal data", (name) => {
    expect(isSensitiveIdentifier(name)).toBe(true);
  });

  it.each(["pageNumber", "lineNumber", "emailTemplate", "versionNumber"])("%s is not", (name) => {
    expect(isSensitiveIdentifier(name)).toBe(false);
  });
});

// Deng et al. (APSEC 2020): the top root cause of secrets in logs is logging a whole object that
// carries them (request, headers, config, environment), where no secret word reaches the log call.
describe("whole-object logging", () => {
  it.each([
    'req.headers)', '"incoming", request)', '"config: %+v", cfg)', '"env {:?}", std::env::vars())',
    'JSON.stringify(options))', 'repr(settings))', 'process.env)', 'f"{os.environ}")', '"session", session)'
  ])("counts %s", (text) => expect(argumentsLogWholeObject(text)).toBe(true));

  it.each(['"listening on %s", addr)', 'user.id)', '"request failed: %v", err)', 'JSON.stringify(result))'])(
    "does not count %s", (text) => expect(argumentsLogWholeObject(text)).toBe(false));
});

describe("tainted names", () => {
  it("follows a credential object through two assignments", () => {
    expect([...taintedNames("msg_args = (resp, resp.text, resp.headers)\nfinal = msg_args")]).toEqual(["msg_args", "final"]);
  });

  it("does not taint names assigned from ordinary configuration", () => {
    expect([...taintedNames("cfg = load_config()\nopts = { verbose: true }\nport = options.port")]).toEqual([]);
  });
});

// Development run 10 (kipsilabs/altmount, now a development case): `key, err := lookup(apiKey)`
// tainted `err`, so every slog.Error(..., err) counted as logging a secret.
describe("tainting stops at calls and error values", () => {
  it("does not taint the result of a call that receives a secret", () => {
    expect([...taintedNames("resp, err := http.Get(url + apiKey)\nkey, err := lookup(apiKey)")]).toEqual([]);
  });

  it("never taints err, ok or _", () => {
    expect([...taintedNames("password, err := cfg.Password, nil\nsecretValue, ok := creds.secret, true")]).toEqual(["password", "secretValue"]);
  });

  it("still taints a tuple built from a credential object", () => {
    expect([...taintedNames("msg_args = (resp, resp.text, resp.headers)")]).toEqual(["msg_args"]);
  });
});
