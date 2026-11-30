// GitHub API calls for the benchmark case builders. A rate-limited call waits for the quota to
// reset and is retried, so a case list never silently loses a repository because the shared
// 5,000-per-hour budget ran out. Only answers about the resource itself (404, 409, 422) or
// repeated non-rate-limit failures return undefined. Bench tooling only: not part of FixMap.
import { execFileSync } from "node:child_process";

export function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const RATE_LIMITED = /rate limit|HTTP 429|secondary rate/i;

/** Sleeps until the core (or search) quota resets, plus a margin; rate_limit itself is free. */
function waitForReset(message) {
  let resetAt = Date.now() + 60_000;
  try {
    const limits = JSON.parse(execFileSync("gh", ["api", "rate_limit"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
    const bucket = /search/i.test(message) ? limits.resources.search : limits.resources.core;
    if (bucket && bucket.remaining === 0) resetAt = bucket.reset * 1000 + 5_000;
  } catch {
    // Fall back to a one-minute wait (secondary limits have no reset time).
  }
  const wait = Math.max(30_000, resetAt - Date.now());
  console.error(`GitHub rate limit reached; waiting ${Math.round(wait / 1000)} s.`);
  sleep(wait);
}

function call(args, options) {
  for (let attempt = 1; ; attempt++) {
    try {
      return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options });
    } catch (error) {
      const message = String(error.stderr ?? error.message);
      if (RATE_LIMITED.test(message)) { waitForReset(message); attempt = 0; continue; }
      if (/HTTP 404|HTTP 409|HTTP 422/.test(message) || attempt >= 6) return undefined;
      sleep(Math.min(60_000, 2 ** attempt * 2_000));
    }
  }
}

/** GET a REST path as JSON, or undefined when the resource does not exist or keeps failing. */
export function gh(path, fields = {}, { maxBuffer = 256 * 1024 * 1024 } = {}) {
  const flags = Object.entries(fields).flatMap(([key, value]) => ["-f", `${key}=${value}`]);
  const text = call(["api", "-X", "GET", path, ...flags], { maxBuffer });
  return text === undefined ? undefined : JSON.parse(text);
}

/** A file's raw bytes as text at a ref (the contents API refuses files over 1 MB; raw serves them). */
export function rawFile(repo, path, ref) {
  return call(["api", "-H", "Accept: application/vnd.github.raw", `repos/${repo}/contents/${path}?ref=${ref}`], { maxBuffer: 512 * 1024 * 1024 });
}
