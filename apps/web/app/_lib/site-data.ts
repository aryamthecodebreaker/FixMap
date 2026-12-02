import heldout from "../../../../benchmarks/heldout/results.json";
import regression from "../../../../benchmarks/external/results.json";
import heldoutBaseline from "../../../../benchmarks/heldout/baseline-results.json";
import regressionBaseline from "../../../../benchmarks/external/baseline-results.json";
import savings from "../../../../benchmarks/external/savings-results.json";
import adversarial from "../../../../benchmarks/adversarial/results.json";
import polyglotBaseline from "../../../../benchmarks/polyglot-heldout-3/baseline-results.json";
import polyglotDataset from "../../../../benchmarks/polyglot-heldout-3/dataset.json";
// The latest feature bench: bench 5 (fresh cohort polyglot-heldout-5, PREREGISTRATION-5.md), which records all four
// measures. Earlier benches stay recorded in results.json, results-2.json and results-4.json.
import featureBench from "../../../../benchmarks/feature-bench/results-5.json";
import contractRetest from "../../../../benchmarks/feature-bench-3/contracts-3/results-all.json";
import sensitiveHeldOut from "../../../../benchmarks/feature-bench-3/sensitive-data/results-held-out.json";
import architectureDrift from "../../../../benchmarks/feature-bench-6/architecture-2/results-all.json";
import architectureRules from "../../../../benchmarks/feature-bench-7/policy-2/results-all.json";
import dependencyRisk from "../../../../benchmarks/feature-bench-8/dependency-risk-2/results-held-out.json";
import workspaceLinksFirst from "../../../../benchmarks/feature-bench-9/workspace/results-held-out.json";
import workspaceLinks from "../../../../benchmarks/feature-bench-9/workspace-2/results-held-out.json";
import agentConflicts from "../../../../benchmarks/feature-bench-10/conflicts/results-held-out.json";
import changeDossier from "../../../../benchmarks/feature-bench-11/dossier/results-run-2.json";
import evidenceImport from "../../../../benchmarks/feature-bench-12/evidence/results-held-out.json";
import agentPilot from "../../../../benchmarks/agent-pilot/summary.json";
import cli from "../../../../packages/cli/package.json";
import { FIXMAP_FEATURES } from "@aryam/fixmap-core";

type EvaluationCase = {
  top1Hit: boolean;
  top3Hit: boolean;
  top5Hit: boolean;
  top5Paths: string[];
};

const hits = (results: EvaluationCase[], key: keyof EvaluationCase) =>
  results.filter((result) => result[key]).length;

const heldoutResults = heldout.results as EvaluationCase[];
const regressionResults = regression.results as EvaluationCase[];
const confidenceCalibration = (["high", "medium", "low"] as const).map((confidence) => {
  const bands = [heldout, regression].flatMap((suite) => suite.calibration.filter((entry) => entry.confidence === confidence));
  const cases = bands.reduce((total, band) => total + band.cases, 0);
  const correct = bands.reduce((total, band) => total + band.top1Correct, 0);
  return { confidence, cases, correct, accuracy: cases === 0 ? null : correct / cases };
});

export const repoUrl = "https://github.com/aryamthecodebreaker/FixMap";
export const npmUrl = "https://www.npmjs.com/package/@aryam/fixmap";
export const marketplaceUrl = "https://github.com/marketplace/actions/fixmap";

// Some benchmark tasks name the fixing file outright — a "Location: lib/document.js:2339"
// line, or a GitHub permalink to the exact range. Those are answerable by reading the task
// rather than by searching the repository, so the site reports the cohort that had to be
// located separately from the pooled rate. Read straight from the recorded results so the
// page cannot drift from the suite.
const cohortOf = (suite: typeof heldout) => ({
  unmentioned: suite.cohorts.unmentioned,
  mentioned: suite.cohorts.mentioned
});

// The comparison a ranked list actually has to win: naive retrieval on the same corpus.
// Each baseline is reported at its STRONGEST candidate policy — pointing a baseline at every
// scanned file makes it rank READMEs and turns the comparison into a strawman.
// The renderer consumes policy and arm outcomes, not suite-specific diagnostics.
type BaselineSuite = Pick<typeof heldoutBaseline, "configuration" | "arms">;
type BaselineFamily = keyof BaselineSuite["configuration"]["bestPolicyPerFamily"];
type BaselineArm = keyof BaselineSuite["arms"];

const strongestBaseline = (suite: BaselineSuite, family: BaselineFamily) => {
  const policy = suite.configuration.bestPolicyPerFamily[family];
  const arm = suite.arms[`${family}:${policy}` as BaselineArm];
  if (!arm) {
    throw new Error(`Recorded baseline results do not contain ${family}:${policy}.`);
  }
  return arm.unmentioned;
};

const baselineOf = (suite: BaselineSuite) => ({
  cases: suite.arms.fixmap.unmentioned.cases,
  fixmap: suite.arms.fixmap.unmentioned,
  bm25: strongestBaseline(suite, "bm25"),
  lexical: strongestBaseline(suite, "lexical-literal"),
  pathExtraction: strongestBaseline(suite, "path-extraction")
});

const LANGUAGE_LABELS: Record<string, string> = { python: "Python", java: "Java", go: "Go", rust: "Rust", ruby: "Ruby", php: "PHP", dotnet: ".NET (C#)" };

/** The largest fresh held-out set in seven more languages (polyglot-heldout-3, 105 cases, measured once), read straight from the recorded run. */
const languages = (() => {
  type ArmResult = { top5Hit: boolean };
  const results = polyglotBaseline.results as Array<{ slug: string; arms: Record<string, ArmResult> }>;
  const cases = polyglotDataset.cases as Array<{ slug: string; language: string }>;
  const rows = new Map<string, { language: string; cases: number; fixmap: number; bm25: number }>();
  results.forEach((result, index) => {
    const language = cases[index]?.slug === result.slug ? cases[index]!.language : "unknown";
    const row = rows.get(language) ?? { language: LANGUAGE_LABELS[language] ?? language, cases: 0, fixmap: 0, bm25: 0 };
    row.cases += 1;
    if (result.arms.fixmap?.top5Hit) row.fixmap += 1;
    if (result.arms["bm25:code"]?.top5Hit) row.bm25 += 1;
    rows.set(language, row);
  });
  return {
    cases: polyglotBaseline.cases,
    fixmapTop5: polyglotBaseline.arms.fixmap.all.top5HitRate,
    bm25Top5: polyglotBaseline.arms["bm25:code"].all.top5HitRate,
    fixmapInterval: polyglotBaseline.arms.fixmap.all.intervals95.top5,
    top5PValue: polyglotBaseline.pairedVsFixmapMcnemarExact.all["bm25:code"].top5.pValue,
    fixmapTop1: polyglotBaseline.arms.fixmap.all.top1HitRate,
    bm25Top1: polyglotBaseline.arms["bm25:code"].all.top1HitRate,
    rows: [...rows.values()]
  };
})();

export const siteStats = {
  languages,
  /** Paired McNemar exact p-values, FixMap vs BM25 over code, held-out tasks that did not name the file. */
  heldoutMcnemar: {
    top1: heldoutBaseline.pairedVsFixmapMcnemarExact.unmentioned["bm25:code"].top1.pValue,
    top3: heldoutBaseline.pairedVsFixmapMcnemarExact.unmentioned["bm25:code"].top3.pValue,
    top5: heldoutBaseline.pairedVsFixmapMcnemarExact.unmentioned["bm25:code"].top5.pValue
  },
  /** Pre-registered real-world feature bench, read from its recorded results. */
  featureBench: featureBench.summary,
  contracts: contractRetest.summary,
  sensitiveData: sensitiveHeldOut.summary.judged,
  /** Feature bench 6, second fresh set: drift against go list, grimp and dependency-cruiser, with its pre-registered bars. */
  architectureDrift: (() => {
    const summary = architectureDrift.summary;
    const kinds = [summary.go, summary.python, summary.typescript, summary.javascript];
    const judged = kinds.filter((kind) => kind.drift.tp + kind.drift.fn >= 10);
    const meetsBar = (summary.all.drift.precision ?? 0) >= 0.95 && (summary.all.drift.recall ?? 0) >= 0.95 &&
      (summary.all.exactRate ?? 0) >= 0.9 && summary.all.unavailable / summary.all.cases <= 0.15 &&
      judged.every((kind) => (kind.drift.precision ?? 0) >= 0.85 && (kind.drift.recall ?? 0) >= 0.85);
    return { precision: summary.all.drift.precision ?? 0, recall: summary.all.drift.recall ?? 0, scored: summary.all.scored, meetsBar };
  })(),
  /** Feature bench 7, second fresh set: boundary violations against import-linter, with its pre-registered bars. */
  architectureRules: (() => {
    const { drop, keep } = architectureRules.summary;
    const meetsBar = (drop.precision ?? 0) >= 0.95 && (drop.recall ?? 0) >= 0.95 && (drop.exactRate ?? 0) >= 0.85 &&
      (keep.exactRate ?? 0) >= 0.9 && drop.unavailable / drop.cases <= 0.15;
    return { precision: drop.precision ?? 0, recall: drop.recall ?? 0, scored: drop.scored, meetsBar };
  })(),
  // Bars from each test's PREREGISTRATION.md, committed before its held-out run.
  dependencyRisk: (() => {
    const { scored, passed, passRate, unavailable, cases } = dependencyRisk.summary;
    return { scored, passed, passRate, meetsBar: scored >= 30 && passRate >= 0.8 && unavailable / cases <= 0.1 };
  })(),
  // Set 2 scores the links manifests declare; set 1 (all links) missed and stays on record.
  workspaceLinks: (() => {
    const { scored, precision, recall } = workspaceLinks.summary;
    return {
      scored, precision: precision ?? 0, recall: recall ?? 0,
      firstPrecision: workspaceLinksFirst.summary.precision ?? 0,
      meetsBar: scored >= 72 && (recall ?? 0) >= 0.97 && (precision ?? 0) >= 0.9
    };
  })(),
  agentConflicts: (() => {
    const { scored, realConflicts, fixmap, sharedFileBaseline } = agentConflicts.summary;
    const precision = fixmap.precision ?? 0;
    return {
      scored, realConflicts, recall: fixmap.recall ?? 0, precision, baselinePrecision: sharedFileBaseline.precision ?? 0,
      meetsBar: scored >= 80 && (fixmap.recall ?? 0) >= 0.9 && precision >= 1.5 * (sharedFileBaseline.precision ?? 0) && (fixmap.accuracy ?? 0) >= 0.65
    };
  })(),
  changeDossier: { scored: changeDossier.summary.scored, passed: changeDossier.summary.passed, meetsBar: changeDossier.summary.meetsBar },
  /** Agent pilot: real coding agents with and without FixMap on six frozen tasks (right-file measure). */
  agentPilot: agentPilot.rows,
  evidenceImport: { scored: evidenceImport.summary.scored, passed: evidenceImport.summary.passed, meetsBar: evidenceImport.summary.meetsBar },
  version: cli.version,
  /** The road to v0.10.0: it ships when no feature is left in preview (each must pass a test on unseen projects). */
  roadmap: { proven: FIXMAP_FEATURES.filter((feature) => !feature.preview).length, total: FIXMAP_FEATURES.length },
  medianSeconds: (savings.performance.medianScanAndRankMs / 1000).toFixed(2),
  confidenceCalibration,
  heldout: {
    cases: heldout.cases,
    top1: hits(heldoutResults, "top1Hit"),
    top3: hits(heldoutResults, "top3Hit"),
    top5: hits(heldoutResults, "top5Hit"),
    intervals95: heldout.intervals95,
    cohorts: cohortOf(heldout),
    results: heldout.results
  },
  regression: {
    cases: regression.cases,
    top1: hits(regressionResults, "top1Hit"),
    top3: hits(regressionResults, "top3Hit"),
    top5: hits(regressionResults, "top5Hit"),
    intervals95: regression.intervals95,
    cohorts: cohortOf(regression),
    results: regression.results
  },
  baselines: {
    heldout: baselineOf(heldoutBaseline),
    regression: baselineOf(regressionBaseline)
  },
  adversarial: {
    cases: adversarial.cases,
    passed: adversarial.passed,
    falseConfidenceRate: adversarial.falseConfidenceRate,
    results: adversarial.results
  }
};

export const commands = {
  publicIssue:
    "fixmap plan --issue https://github.com/chalk/chalk/issues/624",
  localTask: "fixmap plan --issue \"password reset emails fail\"",
  context: "fixmap context --issue \"password reset emails fail\" --budget 10000",
  graph: "fixmap graph --issue \"password reset emails fail\" --format mermaid",
  diff: "fixmap plan --diff main...HEAD",
  verify: "fixmap verify --report plan.json --diff main...HEAD",
  validate: "fixmap validate plan.json",
  setup: "fixmap setup",
  features: "fixmap features",
  mcp: "fixmap mcp"
};

/** The pull request workflow shown on Home and Docs, pinned to the current release. */
export const actionWorkflow = `name: FixMap
on:
  pull_request:

permissions:
  contents: read
  issues: write
  pull-requests: write

jobs:
  fixmap:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - id: fixmap
        uses: aryamthecodebreaker/FixMap@v${siteStats.version}
        with:
          github-token: \${{ secrets.GITHUB_TOKEN }}`;
