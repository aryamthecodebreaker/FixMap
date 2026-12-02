import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const nextBin = join(repoRoot, "node_modules", "next", "dist", "bin", "next");
const port = await availablePort();
const origin = `http://127.0.0.1:${port}`;
const output = [];
const child = spawn(process.execPath, [nextBin, "start", "apps/web", "--hostname", "127.0.0.1", "--port", String(port)], {
  cwd: repoRoot,
  env: { ...process.env, NODE_ENV: "production" },
  stdio: ["ignore", "pipe", "pipe"]
});
child.stdout.on("data", (chunk) => output.push(chunk.toString()));
child.stderr.on("data", (chunk) => output.push(chunk.toString()));

try {
  await waitForServer(`${origin}/`);
  await assertPage("/", "Tell your AI coding tool which files to check first");
  await assertPage("/docs", "What FixMap never does");
  await assertPage("/evidence", "Fresh projects in seven languages");
  await assertPage("/changelog", "Changelog");
  // Retired pages redirect; fetch follows the redirect to the page that replaced them.
  await assertPage("/demo", "Tell your AI coding tool which files to check first");
  await assertProseMatchesNumbers();
  console.log(`Web production smoke passed: /, /docs, /evidence, /changelog and the /demo redirect returned expected content from next start on ${origin}.`);
} catch (error) {
  console.error(`${error instanceof Error ? error.message : String(error)}\n${output.join("").slice(-4_000)}`);
  process.exitCode = 1;
} finally {
  child.kill();
  await Promise.race([
    new Promise((resolveClose) => child.once("close", resolveClose)),
    new Promise((resolveTimeout) => setTimeout(resolveTimeout, 3_000))
  ]);
}

async function assertPage(path, expectedText) {
  const response = await fetch(`${origin}${path}`);
  const body = await response.text();
  if (response.status !== 200 || !body.includes(expectedText)) {
    throw new Error(
      `Web production smoke failed for ${path}: expected HTTP 200 and ${JSON.stringify(expectedText)}, ` +
      `received HTTP ${response.status}.`
    );
  }
}

/** #694: comparison words and counts must agree with the numbers printed beside them. */
async function assertProseMatchesNumbers() {
  const text = async (path) => (await (await fetch(`${origin}${path}`)).text())
    .replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;|\s+/g, " ");
  const evidence = await text("/evidence");
  const problems = [];
  for (const match of evidence.matchAll(/(ahead of|behind|level with) (?:keyword search |it )?(?:in the top 5|at the very first result) \((\d+)% against (\d+)%\)/g)) {
    const [, word, fixmap, baseline] = match;
    const expected = Number(fixmap) > Number(baseline) ? "ahead of" : Number(fixmap) < Number(baseline) ? "behind" : "level with";
    if (word !== expected) problems.push(`evidence says "${word}" for ${fixmap}% against ${baseline}%`);
  }
  if (!/(ahead of|behind|level with) keyword search in the top 5/.test(evidence)) problems.push("evidence page lost its keyword-search comparison sentence");

  const homeHtml = await (await fetch(`${origin}/`)).text();
  const home = homeHtml.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;|\s+/g, " ");
  // The headline count must equal the passed tests listed in the results section.
  const claimed = home.match(/(\d+) tests passed on projects it had never seen/);
  const rows = (homeHtml.match(/class="check pass"/g) ?? []).length;
  if (!claimed) problems.push("homepage proof headline not found");
  else if (Number(claimed[1]) !== rows) problems.push(`homepage says ${claimed[1]} tests passed but lists ${rows}`);
  const road = home.match(/(\d+) of (\d+) features finished\. The other (\d+) are previews/);
  if (!road) problems.push("homepage road to v0.10.0 not found");
  else if (Number(road[1]) + Number(road[3]) !== Number(road[2])) problems.push(`road to v0.10.0 does not add up: ${road[0]}`);
  const unsure = home.match(/stayed low-confidence (every time|in \d+ of them).*?(\d+)\/(\d+)/);
  if (unsure && unsure[1] === "every time" && unsure[2] !== unsure[3]) problems.push(`homepage says "every time" but shows ${unsure[2]}/${unsure[3]}`);
  if (problems.length) throw new Error(`Web prose contradicts its numbers:\n- ${problems.join("\n- ")}`);
}

async function waitForServer(url) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`next start exited before becoming ready (code ${child.exitCode}).`);
    try {
      const response = await fetch(url);
      if (response.status < 500) return;
    } catch { /* The server is still starting. */ }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error("next start did not become ready within 30 seconds.");
}

function availablePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const selected = typeof address === "object" && address ? address.port : undefined;
      server.close((error) => error ? reject(error) : resolvePort(selected));
    });
  });
}
