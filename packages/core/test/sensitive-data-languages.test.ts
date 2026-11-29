import { describe, expect, it } from "vitest";
import { sensitiveDataFlowEvidenceProvider } from "../src/sensitive-data.js";
import type { RepoFile } from "../src/types.js";

// Feature bench 3 sensitive-data development run: FixMap flagged 51% of fixed files against 62% for a
// crude keyword baseline. Real misses were log calls outside JS/Python (Go, C#, Rust, Java, PHP) and
// secret words such as `secret` or `credentials`. Each sample below comes from one of those shapes.
const file = (path: string, text: string): RepoFile => ({
  path, extension: path.slice(path.lastIndexOf(".")), sizeBytes: text.length, isSource: true, isTest: false,
  kind: "code", textSample: text, textSampleComplete: true, contentFingerprint: `sha256:${path}`
});
const flagged = (path: string, text: string) => {
  const result = sensitiveDataFlowEvidenceProvider.collect({ repo: { root: "/r", files: [file(path, text)] } } as never) as { relationships: unknown[] };
  return result.relationships.length > 0;
};

describe("sensitive-data log sinks and secrets across languages", () => {
  it.each([
    ["Go log", "events.go", 'log.Printf("sending event with credentials %v", event.Credentials)'],
    ["Go slog", "config.go", 'slog.Info("download", "apiKey", cfg.APIKey)'],
    ["C# ILogger", "Conn.cs", '_logger.LogInformation("Connecting with {Password}", connection.Password);'],
    ["C# Console", "Mask.cs", 'Console.WriteLine($"target url secret: {url}");'],
    ["Rust tracing", "remote.rs", 'tracing::debug!("sudo password: {}", password);'],
    ["Rust println", "credential.rs", 'println!("has_password={}", credential.secret);'],
    ["Java logger", "AuditLog.java", 'LOG.info("S3 request credentials={}", credentials);'],
    ["PHP error_log", "MailSendJob.php", 'error_log("sending mail with password " . $password);'],
    ["Python logging", "arguments.py", 'logging.debug(f"netplay password {args.netplaypass}")'],
    ["Python private key", "account.py", 'logger.debug("private_key=%s", private_key)']
  ])("flags a file with a secret and a %s call", (_name, path, text) => {
    expect(flagged(path, text)).toBe(true);
  });

  it("does not flag a log call that mentions no secret", () => {
    expect(flagged("server.go", 'log.Printf("listening on %s", addr)')).toBe(false);
  });

  it("does not flag secret vocabulary with no sink", () => {
    expect(flagged("types.go", "type Credentials struct { Password string }")).toBe(false);
  });
});

// Development run 3: 15% of each repository was flagged against 6% for the baseline, mostly files
// that name a secret somewhere and log something unrelated. Only a log call that receives
// secret-named data makes a file a logging sink now.
describe("log calls must receive the secret", () => {
  it("does not flag a file that names a secret but logs something else", () => {
    expect(flagged("auth.go", 'type Config struct { Password string }\nlog.Printf("listening on %s", addr)')).toBe(false);
  });

  it("flags a log call whose arguments wrap onto the next line", () => {
    expect(flagged("audit.java", 'LOG.info(\n    "request from {} with {}", user,\n    credentials);')).toBe(true);
  });

  it("does not link a secret-naming file to an imported file whose logs carry no secret", () => {
    const result = sensitiveDataFlowEvidenceProvider.collect({ repo: { root: "/r", files: [
      file("src/config.ts", 'import { log } from "./log";\nexport const apiKey = process.env.API_KEY;'),
      file("src/log.ts", 'export function log(message: string) { console.log(message); }')
    ] } } as never) as { relationships: unknown[] };
    expect(result.relationships).toEqual([]);
  });
});

describe("logging wrappers", () => {
  const wrapper = file("src/log.ts", "export function write(message: string) { console.log(message); }");
  const linked = (caller: string) => (sensitiveDataFlowEvidenceProvider.collect({ repo: { root: "/r", files: [
    wrapper, file("src/session.ts", `import { write } from "./log";\n${caller}`)
  ] } } as never) as { relationships: unknown[] }).relationships.length > 0;

  it("links a file that passes a secret into a wrapper's function", () => {
    expect(linked("const password = read();\nwrite(password);")).toBe(true);
  });

  it("does not link a file that names a secret but passes something else", () => {
    expect(linked('const password = read();\nwrite("ok");')).toBe(false);
  });
});

describe("whole-object logging reaches the detector", () => {
  it("flags a file that logs a whole request when the file also handles a secret", () => {
    expect(flagged("handler.ts", 'const apiKey = req.headers["x-api-key"];\nlogger.debug("incoming", req.headers);')).toBe(true);
  });
});

// Development run 7 lost two genuine cases (now development cases): superfly/flyctl#5603 logged
// through terminal.Infof, and openstates-scrapers#5868 built msg_args from resp.headers first.
describe("any logging method and one-step assignments", () => {
  it("flags a logging-style method on any receiver when it receives a secret", () => {
    expect(flagged("proxy.go", 'params, password, err := getParams(ctx)\nterminal.Infof("Proxying redis to %s with password %s", port, password)')).toBe(true);
  });

  it("still ignores an Error() call that receives nothing secret", () => {
    expect(flagged("client.go", 'password := cfg.Password\nreturn fmt.Errorf("dial: %w", err.Error())')).toBe(false);
  });

  it("follows a value through an assignment into a log call", () => {
    expect(flagged("apiclient.py", 'self.apikey = os.environ["API_KEY"]\nmsg_args = (resp, resp.text, resp.headers)\nself.logger.info("bad response %s %s %s", *msg_args)')).toBe(true);
  });
});

describe("pulled import flows need the same secret name", () => {
  const collect = (files: RepoFile[]) => (sensitiveDataFlowEvidenceProvider.collect({ repo: { root: "/r", files } } as never) as { relationships: Array<{ relation: string }> }).relationships;

  it("links a sink that logs a secret name the imported file defines", () => {
    const relations = collect([file("src/profile.ts", "export const emailAddress = getEmail();"), file("src/telemetry.ts", "import { emailAddress } from './profile';\nanalytics.track(emailAddress);")]);
    expect(relations.some((relation) => relation.relation === "structurally-connected-sensitive-signal")).toBe(true);
  });

  it("does not link a sink that logs a different secret than the imported file holds", () => {
    const relations = collect([file("src/db.ts", "export const dbPassword = process.env.DB_PASSWORD;"), file("src/handler.ts", "import { pool } from './db';\nconst apiKey = req.query.key;\nlogger.info(\"key\", apiKey);")]);
    expect(relations.some((relation) => relation.relation === "structurally-connected-sensitive-signal")).toBe(false);
  });
});
