import { describe, expect, it } from "vitest";
import { argumentsCarrySecret, isSensitiveIdentifier } from "../src/sensitive-identifiers.js";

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
