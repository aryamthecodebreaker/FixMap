import Link from "next/link";
import {
  ArrowRight,
  CheckCircle,
  CircleDashed,
  FileCode,
  GitCommit,
  GitMerge,
  GitPullRequest,
  ListChecks,
  MinusCircle
} from "@phosphor-icons/react/ssr";
import { Install } from "./_components/install";
import { LoopFilm } from "./_components/loop-film";
import { Mark } from "./_components/logo";
import { PrTabs } from "./_components/pr-tabs";
import { actionWorkflow, repoUrl, siteStats } from "./_lib/site-data";
import { loadUsageStats, USAGE_REFRESH_SECONDS } from "./_lib/usage-stats";
import { checkCounts, stillMeasuring, wins } from "./_lib/checks";
import { Review } from "./demo";

export const revalidate = 300;

const topWins = wins.slice(0, 4);
const { proven, total } = siteStats.roadmap;

export default async function Home() {
  const usage = await loadUsageStats().catch(() => null);
  const downloads = usage?.sinceLaunchWithCore ?? usage?.sinceLaunch;

  return (
    <>
      <div className="shell pr-head">
        <div className="pr-top">
          <h1 className="pr-title">
            Tell your AI coding tool which files to check first <span className="num">#{siteStats.version}</span>
          </h1>
          <div className="pr-actions">
            <a className="btn btn-quiet" href="#conversation">Try it</a>
            <a className="btn btn-primary" href="#merge">Install FixMap</a>
          </div>
        </div>
        <div className="pr-meta">
          <span className="state"><GitPullRequest size={16} weight="bold" aria-hidden /> Ready to review</span>
          <span>Free and open source. Runs on your computer: no account, no API key, no AI model.</span>
        </div>
        <p className="pr-lede">
          Describe the bug. FixMap tells <strong>Claude Code, Codex, Cursor</strong> or any AI coding tool which files to open, which test to run and what else to check.
        </p>
        <a className="proof" href="#checks" aria-label={`${wins.length} tests passed on projects FixMap had never seen; see them all`}>
          <span className="proof-label"><CheckCircle weight="fill" aria-hidden /> {wins.length} tests passed on projects it had never seen</span>
          <span className="proof-grid">
            {topWins.map((win) => (
              <span className="proof-item" key={win.id}>
                <b>{win.headline}</b>
                <span>{win.title}</span>
              </span>
            ))}
          </span>
        </a>
        <p className="roadmap">
          <span className="roadmap-bar" aria-hidden><span style={{ width: `${Math.round((proven / total) * 100)}%` }} /></span>
          <span><strong>Road to v0.10.0:</strong> {proven} of {total} features finished. The other {total - proven} are previews, and each must pass a test on projects it has never seen before v0.10.0 ships. <Link href="/changelog">Follow the releases</Link></span>
        </p>
      </div>

      <PrTabs checks={wins.length} />

      <div className="shell pr-layout" id="conversation">
        <Review />
        <aside className="side" aria-label="About FixMap">
          <div className="side-block">
            <h2>Reviewer</h2>
            <div className="reviewer"><Mark className="mark" /> FixMap <CheckCircle className="ok" weight="fill" aria-label="approved" /></div>
          </div>
          <div className="side-block">
            <h2>Checks</h2>
            <a className="side-checks" href="#checks">
              {checkCounts.pass ? <span><CheckCircle className="pass" weight="fill" aria-hidden /> {checkCounts.pass} passed</span> : null}
              {checkCounts.neutral ? <span><MinusCircle className="neutral" weight="fill" aria-hidden /> {checkCounts.neutral} about even</span> : null}
              {checkCounts.skip ? <span><CircleDashed className="skip" weight="bold" aria-hidden /> {checkCounts.skip} no claim</span> : null}
            </a>
          </div>
          <div className="side-block">
            <h2>Works with</h2>
            <div className="labels">
              <span className="label">Claude Code</span>
              <span className="label">Codex</span>
              <span className="label">Cursor</span>
              <span className="label">GitHub Copilot</span>
              <span className="label">any MCP client</span>
            </div>
          </div>
          <div className="side-block">
            <h2>Runs</h2>
            <div className="labels">
              <span className="label g">on your computer</span>
              <span className="label g">no API key</span>
              <span className="label g">no AI model</span>
              <span className="label g">open source</span>
            </div>
          </div>
          <div className="side-block">
            <h2>Activity</h2>
            {usage && downloads !== undefined && downloads !== null ? (
              <>
                <div className="stat-line"><span>Downloads since July</span><b>{downloads.toLocaleString("en-US")}</b></div>
                <div className="stat-line"><span>Last 7 days</span><b>{usage.lastWeek.toLocaleString("en-US")}</b></div>
                <p className="note">Live from npm (CLI and engine), refreshed every {USAGE_REFRESH_SECONDS / 60} minutes. A download is not a person.</p>
              </>
            ) : (
              <p>npm could not be reached just now, so no number is shown.</p>
            )}
          </div>
        </aside>
      </div>

      <div className="shell">
      <div className="timeline flow">
      <section className="event" id="commits" aria-labelledby="commits-heading">
        <div className="avatar" aria-hidden><GitCommit weight="bold" /></div>
        <div>
        <div className="section-head">
          <h2 id="commits-heading">How FixMap builds the list</h2>
          <p>No AI model. Every item comes with the evidence behind it, from your own project.</p>
        </div>
        <div className="commits">
          <div className="commit">
            <FileCode aria-hidden />
            <div><strong>Matches the task to names in the code</strong><p>Function names, constants, file paths and error text from your task, found where they are defined.</p></div>
          </div>
          <div className="commit">
            <GitCommit aria-hidden />
            <div><strong>Follows imports and finds the nearest tests</strong><p>What the file uses, what uses it, and which test command checks it.</p></div>
          </div>
          <div className="commit">
            <GitMerge aria-hidden />
            <div><strong>Checks which files change together</strong><p>Recent Git history shows code that usually moves with the file, so it is worth a look too.</p></div>
          </div>
        </div>
        </div>
      </section>

      <section className="event" id="checks" aria-labelledby="checks-heading">
        <div className="avatar" aria-hidden><ListChecks weight="bold" /></div>
        <div>
        <div className="section-head">
          <h2 id="checks-heading">Proven on projects it had never seen</h2>
          <p>Every test below ran on real open-source work FixMap had never touched, against a pass bar written down before the run, and checked against the reference tools teams already trust.</p>
        </div>
        <div className="checks">
          <div className="checks-head">
            <strong>{wins.length} tests passed</strong>
            <span>pass bars set before each run</span>
          </div>
          {wins.map((win) => (
            <div className="check pass" key={win.id}>
              <CheckCircle weight="fill" aria-hidden />
              <div>
                <strong>{win.title}</strong>
                <p>{win.detail}</p>
              </div>
              <span className="result">{win.headline}</span>
            </div>
          ))}
          <div className="checks-foot"><Link href="/evidence">Every result, test case and script <ArrowRight size={14} weight="bold" aria-hidden style={{ display: "inline", verticalAlign: "-2px" }} /></Link></div>
        </div>
        </div>
      </section>

      <section className="event merge" id="merge" aria-labelledby="merge-heading">
          <div className="avatar" aria-hidden><GitMerge weight="bold" /></div>
          <div className="merge-box">
            <div className="merge-status">
              <div className="status-row">
                <CheckCircle className="pass" weight="fill" aria-hidden />
                <div><strong>{checkCounts.pass} tests passed</strong><p>Measured on real work it had never seen. <a href="#checks">See the results</a></p></div>
              </div>
              <div className="status-row">
                <CheckCircle className="pass" weight="fill" aria-hidden />
                <div><strong>Nothing leaves your computer</strong><p>No account, no API key, no AI model.</p></div>
              </div>
            </div>
            <div className="merge-top">
              <h2 id="merge-heading">Ready to use on your own project</h2>
              <p>Pick where you want the starting list to show up.</p>
            </div>
            <Install workflow={actionWorkflow} />
            <div className="merge-actions">
              <Link className="btn btn-primary" href="/docs">Read the setup guide <ArrowRight size={16} weight="bold" aria-hidden /></Link>
              <a className="btn btn-quiet" href={repoUrl}>View the source</a>
            </div>
          </div>
      </section>

      <section className="event" id="measuring" aria-labelledby="measuring-heading">
        <div className="avatar" aria-hidden><CircleDashed weight="bold" /></div>
        <div>
        <div className="section-head">
          <h2 id="measuring-heading">Still being measured</h2>
          <p>Claims we do not make.</p>
        </div>
        <div className="checks">
          {stillMeasuring.map((item) => (
            <div className={`check ${item.status}`} key={item.id}>
              {item.status === "neutral" ? <MinusCircle weight="fill" aria-hidden /> : <CircleDashed weight="bold" aria-hidden />}
              <div>
                <strong>{item.title}</strong>
                <p>{item.detail}</p>
              </div>
              <span className="result">{item.id === "agents" ? "no gain yet" : item.status === "neutral" ? "about even" : "no claim"}</span>
            </div>
          ))}
        </div>
        </div>
      </section>
      </div>
      </div>

      <section className="shell closing" aria-labelledby="closing-heading">
        <div>
          <h2 id="closing-heading">Give your AI coding tool a better first step.</h2>
          <p>It still writes the fix. FixMap helps it start in the right place, and says so when it does not know.</p>
          <div className="actions">
            <a className="btn btn-primary" href="#conversation">Try it on the sample</a>
            <Link className="btn btn-quiet" href="/docs">Install FixMap</Link>
          </div>
        </div>
        <LoopFilm />
      </section>
    </>
  );
}
