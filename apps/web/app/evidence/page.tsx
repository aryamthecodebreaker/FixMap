import type { Metadata } from "next";
import { CheckCircle, CircleDashed, Hash, MinusCircle, XCircle } from "@phosphor-icons/react/ssr";
import { checkStatus, comparison, wins } from "../_lib/checks";
import { rate } from "../_lib/format";
import { repoUrl, siteStats } from "../_lib/site-data";

export const metadata: Metadata = {
  title: "Evidence",
  description: "Every FixMap measurement: feature tests passed on projects it had never seen, seven languages, keyword-search baselines, and what is still being measured.",
  alternates: { canonical: "/evidence" },
  openGraph: { title: "FixMap evidence", description: `${wins.length} tests passed on projects FixMap had never seen, with every result and miss on record.`, url: "/evidence" }
};

const count = (value: number | null | undefined, cases: number) => (value === null || value === undefined ? 0 : Math.round(value * cases));

const fresh = siteStats.languages;
const unmentioned = siteStats.heldout.cohorts.unmentioned;
const baselines = siteStats.baselines.heldout;
const bench = siteStats.featureBench.bars;

type Status = "pass" | "neutral" | "fail" | "skip";
const icon = (status: Status) =>
  status === "pass" ? <CheckCircle weight="fill" aria-hidden /> :
    status === "neutral" ? <MinusCircle weight="fill" aria-hidden /> :
      status === "fail" ? <XCircle weight="fill" aria-hidden /> : <CircleDashed weight="bold" aria-hidden />;

const sectionFor = (id: string) => (id === "languages" || id === "unsure" ? id : "features");
const summary: Array<{ id: string; href: string; status: Status; title: string; result: string }> = [
  ...wins.map((win) => ({ id: win.id, href: `#${sectionFor(win.id)}`, status: "pass" as Status, title: win.title, result: win.headline })),
  { id: "keyword", href: "#keyword", status: checkStatus.keyword, title: "Beats plain keyword search", result: `${checkStatus.keyword === "pass" ? "ahead" : "about even"} (p = ${fresh.top5PValue})` },
  { id: "reviewers", href: "#features", status: bench.reviewers.meetsBar ? "pass" : "fail", title: "Reviewer suggestions beat the busiest committers", result: bench.reviewers.meetsBar ? "met" : "missed" },
  { id: "evidence", href: "#features", status: siteStats.evidenceImport.meetsBar ? "pass" : "fail", title: "Scanner findings a pull request fixed reach its plan", result: `${siteStats.evidenceImport.passed}/${siteStats.evidenceImport.scored}, bar every case` },
  { id: "labels", href: "#labels", status: "neutral", title: "Confidence labels match accuracy", result: "small sample" },
  { id: "agents", href: "#agents", status: "neutral", title: "AI coding agents fix bugs better with FixMap", result: "no gain on 6 easy tasks" }
];
const passed = summary.filter((item) => item.status === "pass").length;
const tocSections: Array<[string, string]> = [["features", "Feature tests"], ["languages", "Seven languages"], ["keyword", "Keyword search"], ["unsure", "When it is not sure"], ["labels", "Confidence labels"], ["agents", "AI agents with FixMap"]];

export default function EvidencePage() {
  return (
    <>
      <div className="shell page-head">
        <h1>Evidence</h1>
        <p>
          Every number here comes from a test on real open-source projects FixMap had never seen, checked against an independent
          source of truth, with the pass bar written down before the run. {passed} tests passed. What is still open, and every miss,
          is on this page too.
        </p>
      </div>

      <div className="shell read-layout">
        <nav className="toc" aria-label="Evidence sections">
          {tocSections.map(([id, label]) => <a key={id} href={`#${id}`}><Hash aria-hidden />{label}</a>)}
          <a href="#cases"><Hash aria-hidden />Every case</a>
        </nav>

        <div>
          <div className="checks">
            <div className="checks-head"><strong>{passed} of {summary.length} passed</strong><span>Each one links to its full results below.</span></div>
            {summary.map((item) => (
              <div key={item.id} className={`check ${item.status === "fail" ? "neutral" : item.status}`}>
                {icon(item.status)}
                <div><strong><a href={item.href}>{item.title}</a></strong></div>
                <span className="result">{item.result}</span>
              </div>
            ))}
          </div>

          <article className="prose" style={{ padding: "0" }}>
            <h2 id="features">Feature tests on projects it had never seen</h2>
            <p>
              Each feature is tested on real projects it had never seen, against an independent source of truth, with the pass mark written down before the
              run. The first four rows share one test of {siteStats.featureBench.available} fixes in seven languages; the others each have their own. A feature
              that passes leaves preview; one that misses keeps its preview label until it passes on a new set of projects.
              {" "}<a href={`${repoUrl}/blob/main/docs/HOW-WE-TEST.md`}>How we test</a>.
            </p>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Feature</th><th className="num">FixMap</th><th>Bar</th><th>Result</th></tr></thead>
                <tbody>
                  <tr><td>Verify names every changed file</td><td className="num">{bench.verify.passed}/{bench.verify.of}</td><td>every case</td><td>{bench.verify.meetsBar ? "Met" : "Missed"}</td></tr>
                  <tr><td>Change scope finds the other changed files</td><td className="num">{rate(bench.changeScope.fixmapRecall)}</td><td>above same-folder listing ({rate(bench.changeScope.baselineRecall)})</td><td>{bench.changeScope.meetsBar ? "Met" : "Missed"}</td></tr>
                  <tr><td>Plans for an older commit match a checkout</td><td className="num">{bench.historicalPlans.passed}/{bench.historicalPlans.of}</td><td>every case</td><td>{bench.historicalPlans.meetsBar ? "Met" : "Missed"}</td></tr>
                  <tr><td>Contract checks call a breaking change breaking (vs oasdiff and buf)</td><td className="num">{rate(siteStats.contracts.all.breakingRecall)} caught, {rate(siteStats.contracts.all.falseAlarmRate)} false alarms</td><td>at least 80% caught, at most 15% false alarms</td><td>{siteStats.contracts.all.meetsBar ? "Met" : "Missed"}</td></tr>
                  <tr><td>Architecture drift reports the import edges a commit added and removed (vs go list, grimp and dependency-cruiser)</td><td className="num">{rate(siteStats.architectureDrift.precision)} precision, {rate(siteStats.architectureDrift.recall)} recall</td><td>at least 95% each, 90% of commits exact</td><td>{siteStats.architectureDrift.meetsBar ? "Met" : "Missed"}</td></tr>
                  <tr><td>Architecture rules report the same boundary violations as import-linter (real exceptions removed)</td><td className="num">{rate(siteStats.architectureRules.precision)} precision, {rate(siteStats.architectureRules.recall)} recall</td><td>at least 95% each, 85% of repositories exact</td><td>{siteStats.architectureRules.meetsBar ? "Met" : "Missed"}</td></tr>
                  <tr><td>Dependency risk names the advisory a real security fix resolved (vs osv-scanner)</td><td className="num">{siteStats.dependencyRisk.passed}/{siteStats.dependencyRisk.scored} ({rate(siteStats.dependencyRisk.passRate)})</td><td>at least 80%</td><td>{siteStats.dependencyRisk.meetsBar ? "Met" : "Missed"}</td></tr>
                  <tr><td>Agent conflicts flag the pull-request pairs Git conflicts on</td><td className="num">{rate(siteStats.agentConflicts.recall)} of {siteStats.agentConflicts.realConflicts} found, {rate(siteStats.agentConflicts.precision)} of warnings real</td><td>at least 90% found, warnings 1.5 times as precise as &quot;same file&quot; ({rate(siteStats.agentConflicts.baselinePrecision)})</td><td>{siteStats.agentConflicts.meetsBar ? "Met" : "Missed"}</td></tr>
                  <tr><td>Multiple repositories find the links manifests declare (vs the lockfile)</td><td className="num">{rate(siteStats.workspaceLinks.recall)} found, {rate(siteStats.workspaceLinks.precision)} of reported links in the lockfile</td><td>at least 97% found, 90% in the lockfile</td><td>{siteStats.workspaceLinks.meetsBar ? "Met" : "Missed"}</td></tr>
                  <tr><td>Change dossiers record a real pull request correctly (files, validation, signature, tamper check)</td><td className="num">{siteStats.changeDossier.passed}/{siteStats.changeDossier.scored}</td><td>every case</td><td>{siteStats.changeDossier.meetsBar ? "Met" : "Missed"}</td></tr>
                  <tr><td>Reviewer suggestions include the fix&apos;s author</td><td className="num">{rate(bench.reviewers.fixmapHitRate)}</td><td>above busiest committers ({rate(bench.reviewers.baselineHitRate)})</td><td>{bench.reviewers.meetsBar ? "Met" : "Missed"}</td></tr>
                  <tr><td>Evidence import puts the scanner findings a pull request fixed into its plan (pinned Semgrep)</td><td className="num">{siteStats.evidenceImport.passed}/{siteStats.evidenceImport.scored}</td><td>every case</td><td>{siteStats.evidenceImport.meetsBar ? "Met" : "Missed"}</td></tr>
                  <tr><td>Sensitive-data flows point at real leak fixes</td><td className="num">{rate(siteStats.sensitiveData.fixmap.recall)}</td><td>at least keyword search ({rate(siteStats.sensitiveData.baseline.recall)})</td><td>{siteStats.sensitiveData.bars.meetsBar ? "Met" : "Missed"}</td></tr>
                </tbody>
              </table>
            </div>
            <p>
              Contract checks: on OpenAPI alone they catch {rate(siteStats.contracts.openapi.breakingRecall)} of breaking changes, below the bar; protobuf
              carries the overall result ({rate(siteStats.contracts.protobuf.breakingRecall)}). Sensitive data: FixMap flags far less of each repository than
              keyword search ({rate(siteStats.sensitiveData.fixmap.medianShare)} against {rate(siteStats.sensitiveData.baseline.medianShare)}) but finds fewer
              of the real leak fixes, which were labeled by hand without seeing either result. Multiple repositories: the first fresh set missed
              ({rate(siteStats.workspaceLinks.firstPrecision)} of reported links in the lockfile, bar 90%), mostly real imports that no manifest declares,
              so the lockfile never records them. Links now say declared or import-only, and a second fresh set scored the declared ones.{" "}
              Each test&apos;s rules, cases and results are public: <a href={`${repoUrl}/tree/main/benchmarks/feature-bench`}>first four rows</a>,{" "}
              <a href={`${repoUrl}/tree/main/benchmarks/feature-bench-3`}>contracts and sensitive data</a>,{" "}
              <a href={`${repoUrl}/tree/main/benchmarks/feature-bench-6`}>architecture drift</a>,{" "}
              <a href={`${repoUrl}/tree/main/benchmarks/feature-bench-7`}>architecture rules</a>,{" "}
              <a href={`${repoUrl}/tree/main/benchmarks/feature-bench-8`}>dependency risk</a>,{" "}
              <a href={`${repoUrl}/tree/main/benchmarks/feature-bench-9`}>multiple repositories</a>,{" "}
              <a href={`${repoUrl}/tree/main/benchmarks/feature-bench-10`}>agent conflicts</a>,{" "}
              <a href={`${repoUrl}/tree/main/benchmarks/feature-bench-11`}>change dossiers</a>,{" "}
              <a href={`${repoUrl}/tree/main/benchmarks/feature-bench-12`}>evidence import</a>.
            </p>

            <h2 id="languages">Fresh projects in seven languages</h2>
            <p>{fresh.cases} merged fixes, 15 per language, from open-source projects no FixMap test had used. The projects, cases and bar were committed to GitHub before FixMap ran on them. &ldquo;Top 5&rdquo; means the changed file was in the first five results.</p>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Language</th><th className="num">Cases</th><th className="num">FixMap top 5</th><th className="num">Keyword search top 5</th></tr></thead>
                <tbody>
                  {fresh.rows.map((row) => <tr key={row.language}><td>{row.language}</td><td className="num">{row.cases}</td><td className="num">{row.fixmap}</td><td className="num">{row.bm25}</td></tr>)}
                  <tr><td><strong>All seven</strong></td><td className="num"><strong>{fresh.cases}</strong></td><td className="num"><strong>{count(fresh.fixmapTop5, fresh.cases)} ({rate(fresh.fixmapTop5)})</strong></td><td className="num"><strong>{count(fresh.bm25Top5, fresh.cases)} ({rate(fresh.bm25Top5)})</strong></td></tr>
                </tbody>
              </table>
            </div>

            <h2 id="keyword">Against plain keyword search</h2>
            <p>
              The comparison is BM25 over code files, a standard keyword search, run on exactly the same files. On the {fresh.cases} fresh cases above,
              FixMap is {comparison(fresh.fixmapTop5, fresh.bm25Top5)} keyword search in the top 5 ({rate(fresh.fixmapTop5)} against {rate(fresh.bm25Top5)}) and
              {" "}{comparison(fresh.fixmapTop1, fresh.bm25Top1)} it at the very first result ({rate(fresh.fixmapTop1)} against {rate(fresh.bm25Top1)}).
              {checkStatus.keyword === "pass"
                ? <> The top-5 difference is significant (paired McNemar exact test, p = {fresh.top5PValue}), which met the bar set before the run.</>
                : <> Neither difference is significant (paired McNemar exact test, p = {fresh.top5PValue}). We set the bar for a win before the run, and FixMap did not meet it. <strong>So: about as good as keyword search, not clearly better.</strong></>}
            </p>
            <p>The earlier JavaScript and TypeScript set says the same. On the {unmentioned.cases} tasks that did not name the file:</p>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Method</th><th className="num">Top 1</th><th className="num">Top 3</th><th className="num">Top 5</th></tr></thead>
                <tbody>
                  <tr><td>Read file paths out of the task</td><td className="num">{rate(baselines.pathExtraction.top1HitRate)}</td><td className="num">{rate(baselines.pathExtraction.top3HitRate)}</td><td className="num">{rate(baselines.pathExtraction.top5HitRate)}</td></tr>
                  <tr><td>Literal keyword search</td><td className="num">{rate(baselines.lexical.top1HitRate)}</td><td className="num">{rate(baselines.lexical.top3HitRate)}</td><td className="num">{rate(baselines.lexical.top5HitRate)}</td></tr>
                  <tr><td>BM25 keyword search</td><td className="num">{rate(baselines.bm25.top1HitRate)}</td><td className="num">{rate(baselines.bm25.top3HitRate)}</td><td className="num">{rate(baselines.bm25.top5HitRate)}</td></tr>
                  <tr><td><strong>FixMap</strong></td><td className="num"><strong>{rate(baselines.fixmap.top1HitRate)}</strong></td><td className="num"><strong>{rate(baselines.fixmap.top3HitRate)}</strong></td><td className="num"><strong>{rate(baselines.fixmap.top5HitRate)}</strong></td></tr>
                </tbody>
              </table>
            </div>

            <h2 id="unsure">Saying when it is not sure</h2>
            <p>
              {siteStats.adversarial.cases} tasks were built to tempt a confident wrong answer: made-up function names, the wrong project, tasks with no clues,
              and generated files. FixMap passed {siteStats.adversarial.passed} of {siteStats.adversarial.cases}, with a false-confidence rate of {rate(siteStats.adversarial.falseConfidenceRate)}.
            </p>

            <h2 id="labels">Confidence labels</h2>
            <p>Labels are bands of evidence, not probabilities. In this small sample, high confidence is not reliably more accurate than medium.</p>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Top label</th><th className="num">Cases</th><th className="num">Right first time</th><th className="num">Accuracy</th></tr></thead>
                <tbody>
                  {siteStats.confidenceCalibration.map((band) => <tr key={band.confidence}><td>{band.confidence}</td><td className="num">{band.cases}</td><td className="num">{band.correct}</td><td className="num">{rate(band.accuracy)}</td></tr>)}
                </tbody>
              </table>
            </div>

            <h2 id="agents">AI agents with and without FixMap</h2>
            <p>
              A pilot with the rules written down first: real coding agents on six real issues (vite, jest, immer, socket.io, svelte, mocha), each
              at the commit before its fix, once with FixMap and once without. The measure is whether the agent changed the file the real fix changed.
            </p>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Agent</th><th>FixMap</th><th className="num">Right file</th><th className="num">Tokens</th><th className="num">Time</th></tr></thead>
                <tbody>
                  {siteStats.agentPilot.map((row) => (
                    <tr key={`${row.agent}-${row.arm}`}><td>{row.agent}</td><td>{row.arm === "fixmap" ? "with" : "without"}</td><td className="num">{row.rightFile}/{row.tasks}</td><td className="num">{(row.totalTokens / 1e6).toFixed(2)}M</td><td className="num">{row.minutes} min</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              <strong>No gain on these tasks.</strong> Both agents already found the right file almost every time on their own, and used more tokens
              with FixMap. Claude Code&apos;s one miss came from FixMap ranking the wrong file with high confidence; that is fixed. These issues mostly
              name the code involved, in famous repositories, which leaves little room to help. A harder test is next.{" "}
              <a href={`${repoUrl}/tree/main/benchmarks/agent-pilot`}>Every run, transcript and diff</a>.
            </p>
            <p>You can measure FixMap on your own project&apos;s history any time: <code>fixmap benchmark --repo . --last 50</code>.</p>

            <h2 id="cases">Every JavaScript and TypeScript case</h2>
            <p>The file the merged fix changed, FixMap&apos;s first result, and whether the right file was in its top 3.</p>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Project and issue</th><th>File the fix changed</th><th>FixMap&apos;s first result</th><th>Top 3</th></tr></thead>
                <tbody>
                  {siteStats.heldout.results.map((result) => (
                    <tr key={result.slug}>
                      <td><a href={`https://github.com/${result.slug}/issues/${result.issue}`}>{result.slug} #{result.issue}</a></td>
                      <td><code>{result.expected[0]}</code></td>
                      <td><code>{result.top5Paths[0]}</code></td>
                      <td>{result.top3Hit ? "Hit" : "Miss"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>All raw data, scripts and rules are in the repository: <a href={`${repoUrl}/tree/main/benchmarks`}>benchmarks/</a>.</p>
          </article>
        </div>
      </div>
    </>
  );
}
