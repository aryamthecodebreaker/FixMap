/** First-run help: the core loop only. The full reference stays one flag away (#716). */
export const SHORT_USAGE = `FixMap maps an issue, prompt, or diff to context files, test routes, and review risks.

Usage:
  fixmap plan --issue "Users cannot reset passwords" [--repo <path|url>] [--format agent|json]
  fixmap context --issue "Fix login" --budget 10000
  fixmap plan --issue "Fix login" --format json --output plan.json
  fixmap verify --report plan.json --working-tree
  fixmap setup --agent claude|cursor|copilot|agents|all

Core commands:
  plan                Rank context files, test routes, and risks for a task, issue URL, or diff
  context             Package the highest-value source ranges within a token budget
  verify              Compare a saved plan against the diff that followed it
  setup               Preview workflows, or explicitly install /fixmap for coding agents

More:
  fixmap help --all           Every command (including previews) and every option
  fixmap <command> --help     Help for one command
  fixmap features             The capability catalog, with preview features listed separately
`;
