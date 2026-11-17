# Factory architecture

## Principles

1. **A script decides and models do the work.** All branching lives in the engine (`engine/factory.sh`).
   Models report an outcome, feedback and decisions through schema-validated JSON
   (`--json-schema`), and the script follows the arrows. Models never start the next step
   themselves.
2. **Reviewers start fresh and the builder resumes.** Every reviewer and triage step is a
   new `claude -p` process with no memory of the build. The builder is one long-lived
   session, continued with `--resume`, so it keeps its understanding of what it built.
   This mirrors peer review: the author knows the code, and the reviewer opens the PR cold.
3. **Files and feedback are the only channels between steps.** The task and its specs live
   in `sgb-orchestrator/tasks/<user>/` (`tasks.md`, `specs/`); state, logs and feedback live
   in its run folder, `runs/task-<N>/`. Each step passes a short feedback text to the next.
   A fresh session rebuilds its context from those, the repository and the git diff,
   nothing else.
4. **Give reviewers paths, not conclusions.** Prompts point at the spec, the diff command
   and the skills. They never include the builder's own account of what it did.
5. **Run deterministic tools first.** Lint, typecheck, tests, scanners and visual or a11y
   tools run as commands. AI reviewers shouldn't spend effort on anything a tool can check.
6. **Keep human review minimal.** A run stops for a person only at a gate a step decided
   it needs, or when the workflow doesn't route an outcome or a loop hits its limit.
   Everything else gets fixed automatically and logged.
7. **Bound every loop.** Fix loops, cost per run and total cost all have caps. Hitting a
   cap waits for a person and never weakens the checks.
8. **Skills are brief and specific to the repo.** The models already know general best
   practice. Skills hold only this repo's rules, locations and known pitfalls.
9. **Nothing is committed for you.** Runs leave their changes in the working tree. A
   workflow that should commit adds a Commit step.
10. **The task list is the repo's memory.** A finished task keeps what was done and why
    under its heading, and every Skill step is told it can look there when it thinks
    related work was done before. Reasons that would otherwise be lost with the run folder stay with the task.

## Workflows

The steps a task goes through are a workflow: a file in the target repo,
`sgb-orchestrator/workflows/<name>.json`, which people edit in the dashboard's Workflow
Setup mode. The engine (`engine/factory.sh`) runs whichever workflow the task names
(a `Workflow: <name>` line under its heading in tasks.md, default `default`). Without a repo
copy, it uses the package's `templates/workflows/default.json`. Steps marked `if` run only
when that decision is true:

```
Triage ▶ Plan (if plan) ▶ Your input (gate, if spec_review) ▶ Build
                                                                │
        ┌───────────────────────────────────────────────────────┘
        ▼
      Review ⇄ Fix              (fail, max 3)
        │ pass
        ▼
      Tests ⇄ Fix tests         (fail, max 5)
        │ pass
        ▼
      Architecture review (if architecture_review) ─fail (max 2)─▶ Fix
        │ pass
        ▼
      Your review (gate, if human_review) ─changes─▶ Build
        │ approved
        ▼
      Result ▶ Done
```

| Step type | Who runs it | Outcomes |
|---|---|---|
| skill | `claude -p`: the builder (resumed), or fresh; `readOnly` makes it fresh and unable to edit | pass, or fail (blocked, or a review found something to change), and its `outcomes` |
| command | the script (`bash -c`), output in `logs/<step>-<n>.log` | pass on exit 0, else fail; its `exits` and `outcomes` |
| parallel | the script, running its `steps` at once | pass when every step passed, else fail |
| workflow | the script, running another workflow inside this run | pass, fail, and the `outcome` of each of that workflow's End steps |
| gate | a person, through `sgb approve` / `sgb changes` / `sgb choose` or the dashboard; the decision is kept with the run | approved, changes (only with a `changes` arrow), and its `choices` |
| end | – (deletes the run folder unless `keep: true`; in a workflow a Workflow step runs, returns its `outcome`) | – |

The dashboard's editor has a control for every field below.

### Fields

A workflow file:

| Field | Meaning |
|---|---|
| `start` | The step a run starts at |
| `nodes`, `edges` | The steps, and the arrows between them (`{from, to, on, max?}`; `on` is an outcome of `from`) |
| `decisions` | `{name: "when it applies"}`: what steps can decide (see below) |
| `inputs` | `{name: "default"}`: values a run can be given with `sgb run N --set name=value` |
| `name`, `description` | Shown in the dashboard |

Any step takes `id`, `type`, `title` and `when: <decision>` (except End). Then, by type:

| Type | Field | Meaning |
|---|---|---|
| skill | `skills` | Skill names in `.claude/skills/`, name patterns like `review-*`, or repo paths to a file or folder of instructions |
| | `prompt` | What the step should do; can use the placeholders below |
| | `session` | `builder` (resume the shared session) or `fresh` |
| | `readOnly` | Fresh, and denied Edit and Write. Used for reviews and triage |
| | `changes` | Point the prompt at the change set: `git diff <base_sha> -- . ':(exclude)sgb-orchestrator/tasks'` plus `git status --short`, so everything since the run started, committed or not |
| | `decides` | Decisions this step makes (see below) |
| | `outcomes` | `{name: "when to pick it"}`: outcomes of its own, which the model picks from along with pass and fail |
| | `tools` | Extra allowed tools on top of `tools.builder` or `tools.reviewer` in config.json |
| | `model` | A model for this step; otherwise `models.<step id>`, then `models.<role>`. Can use `{input.<name>}` |
| | `timeout`, `retries` | See "Timeouts and retries" |
| command | `run` | The shell command; can use the placeholders below |
| | `outcomes` | `{name: "when it applies"}`: outcomes the command can report with `outcome=<name>` |
| | `exits` | `{"<exit code>": "<outcome>"}`, e.g. `{"2": "flaky"}` |
| | `decides` | Decisions the command can make with `<decision>=true` |
| | `sendOutput` | `true`: pass the last 40 lines of output to the next step on pass too (fail always does) |
| | `timeout`, `retries` | See "Timeouts and retries" |
| parallel | `steps` | The ids of the steps it runs at once |
| | `retries` | Runs all its steps again if any failed |
| workflow | `workflow` | The name of the workflow it runs |
| gate | `message` | What the person is asked; can use the placeholders below |
| | `file` | A file in the run folder to show with it |
| | `choices` | `{name: "button label"}`: outcomes a person can pick besides approve and request changes |
| end | `keep` | Keep the run folder |
| | `outcome` | What a Workflow step that ran this workflow ends with (default `pass`); ignored at the top |

The engine follows the arrow for each outcome. An arrow's `max` caps how often a run takes
it, and every loop without a gate in it must have one. Outcome, choice and exit-outcome
names use lowercase letters, digits, `-` and `_`, and can't be a built-in name (pass, fail,
approved, changes, retry, skipped).

### Placeholders

Prompts, commands, gate messages and a Skill step's `model` can use:

| Placeholder | Becomes |
|---|---|
| `{task}` | "Task N in `<file>`" |
| `{tasks}` | The file holding the task: tasks.md, or an archive file |
| `{spec}` | The `specs/` files the task links, or a note that the task is the whole spec |
| `{run}` | The run folder (`logs/`, `feedback.md` …) |
| `{changes}` | How to see the change set |
| `{feedback}` | What the previous step passed on |
| `{decided}` | The decisions made so far, comma-separated, or "none" |
| `{last_log}` | The newest command log |
| `{test_command}` | `test_command` from config.json |
| `{input.<name>}` | A run input |
| `{out.<step>}` | A step's latest output: a Skill step's feedback, the last 40 lines of a Command step's output, or a Parallel step's combined feedback |
| `{out.<step>.<key>}` | A value a Command step wrote to `$SGB_OUTPUT` |

An unknown `{input.…}` or `{out.…}` becomes empty.

### Command steps

The command runs with `bash -c` from the repo root, with these in its environment:

| Variable | Value |
|---|---|
| `SGB_TASK` | The task number |
| `SGB_TASK_FILE` | The file holding the task |
| `SGB_RUN` | The run folder |
| `SGB_BASE` | The commit the run started from |
| `SGB_STEP` | This step's id |
| `SGB_FEEDBACK` | What the previous step passed on |
| `SGB_OUTPUT` | A file the command writes `key=value` lines to (kept as `raw/<step>-<n>.out`) |

Each `key=value` line in `$SGB_OUTPUT` is one of:

- `outcome=<name>`: the step's outcome. It wins over the exit code; the last one counts.
  Declare the name in `outcomes` so arrows can use it.
- `<decision>=true`: makes a decision listed in the step's `decides`.
- anything else: a named output, read later as `{out.<step>.<key>}`.

Without `outcome=`, the outcome comes from `exits` for the exit code, else pass on 0 and
fail otherwise. On a non-zero exit the next step gets the last 40 lines of output and the
log's path as feedback; with `sendOutput: true` it gets them on exit 0 too.

```json
{ "id": "detect", "type": "command", "title": "Detect", "decides": ["data_review"],
  "outcomes": { "docs_only": "only documentation changed" },
  "exits": { "3": "flaky" }, "sendOutput": true, "run": "scripts/detect.sh" }
```

### Parallel steps

A Parallel step runs its `steps` at the same time and waits for all of them. It can run
Command steps and Skill steps that start fresh (`session: fresh` or `readOnly`); a builder
step can't, because there's one builder session. The steps it runs need no arrows of their
own. One with
`when` is skipped unless its decision is true; each one's `timeout` and `retries` apply.

The Parallel step passes when every step it ran passed, and fails otherwise. Each step's
decisions and output are kept as usual (`{out.<step>}`), and their feedback goes on
together, one `### <title> (<outcome>)` heading per step with something to say, so a single
Fix step can work through all of it. `factory.log` has a `branch: <id>` line for each step
started.

### Workflow steps

A Workflow step runs the workflow named in `workflow` inside the same run. The run keeps
one state: feedback, decisions, inputs (the inner workflow's input defaults fill any not
set), outputs, the builder session and the base commit. Decisions are shared by name, so
an inner step can use `when` on a decision made outside, as long as the inner workflow
declares it too. The engine pushes a frame onto
`stack` in state.json and moves to the inner workflow's start step; the inner workflow's
arrow counts start from zero each time it's entered.

When the inner workflow reaches an End step, the run goes back to the Workflow step and
follows the arrow for that End's `outcome` (default `pass`). So an inner workflow with End
steps `shipped` and `dropped` gives the Workflow step `shipped` and `dropped` arrows. A gate
or a stuck step inside waits like any other, and `sgb approve`, `sgb choose` and the
dashboard act on the inner step.

Workflows nest up to 5 deep. Validation stops a workflow from running itself directly;
a longer cycle stops at the depth limit.

Use Workflow steps for a loop you want in several workflows (review and fix, tests and fix
tests), and to reuse an imported pack's workflow inside your own.

### Timeouts and retries

- `timeout` (Skill and Command steps): seconds before the step is stopped. A timed-out step
  fails with "timed out after <N>s" in its feedback. The engine uses `timeout` (or
  `gtimeout`) from GNU coreutils, which stops the command and everything it started.
  Without it (macOS without `brew install coreutils`), a fallback stops only the command
  and its direct children; `sgb doctor` warns about this.
- `retries` (Skill, Command and Parallel steps, 0–10): how many times to run a failed step
  again before following its fail arrow. Only `fail` is retried, not other outcomes.
  `factory.log` shows `<title>: failed; trying again (1 of 2)`.

### Run inputs

A workflow's `inputs` declare values a run can be given, with their defaults (text). Give
them with `sgb run N --set name=value`, repeated for each input; `--set` also works when
you resume, and in Docker mode. They're used as `{input.name}`, including in a Skill step's
`model`. An input named after one of the workflow's decisions and set to `true` makes that
decision up front: `sgb run 4 --set human_review=true` makes the default workflow stop for
your review whatever triage decides.

## Feedback, reviews and decisions

**Feedback.** Every Skill step replies `{outcome, feedback, flags?}`, where `outcome` is
pass, fail or one of the step's `outcomes`. The engine puts the feedback into the next
step's prompt, whichever step that is. A failing command passes on the last 40 lines of its
output (a passing one too, with `sendOutput`), and a Parallel step passes on its steps'
feedback together. A person's note from "request changes" passes to the step after the
gate, and also becomes a checkbox under the task; a note with `sgb choose` passes on the
same way but isn't added to the task. Each feedback is appended to the run's `feedback.md`.
Every step's latest output also stays readable as `{out.<step>}`.

**Task history.** Every Skill step's prompt has an optional note that earlier tasks record
what was done and why (the user's `tasks.md` and `archive/`, and everyone's
`sgb-orchestrator/tasks/*/`). The step looks there only if it thinks related work was done
before.

**Reviews.** A review is a read-only Skill step with `changes: true` and review skills in
`skills` (see `review-skills.md`). It fails when something must change, with each problem
in its feedback: file:line, what's wrong, the fix. The fail arrow goes to a builder Fix
step, which gets that feedback and goes back to the review. The arrow's `max` bounds the
loop. A fixer that disagrees with a problem leaves it and says why, and the next review
sees the reason.

**Decisions.** The workflow declares `decisions: {name: "when it applies"}`. A Skill step
with `decides: [names]` must set each one true or false in `flags`; a Command step with
`decides` makes one by writing `<name>=true` to `$SGB_OUTPUT`; a run input named after one
and set to `true` makes it from the start. Once true, a decision stays true for the rest of
the run, so a later step can raise it but not clear it. A step with `when: <name>` is
skipped unless that decision is true: it follows its `skipped` arrow if it has one, and
otherwise counts as passed, or as approved for a gate. So the same workflow runs a one-line
fix end to end, and stops for a person only when triage or a review flagged that one is
needed. `{decided}` lists the decisions made so far.

In the default workflow, Triage decides `plan`, `spec_review`, `architecture_review` and
`human_review`, and both review steps can also raise `human_review`.

## Waiting for people

A run waits, and keeps running, when it reaches a gate (one that isn't skipped), when a
step's outcome has no arrow (for example a blocked build), or when a loop hits its `max`.
`sgb run --no-wait` exits 10 there instead.

| Where it waits | Approve (`sgb approve`, or the step in Active Runs) | Request changes (`sgb changes "<note>"`) |
|---|---|---|
| A gate | Follows the `approved` arrow | Adds the note as a checkbox under the task in tasks.md, then follows the `changes` arrow with the note as feedback. Only a gate with a `changes` arrow takes it |
| An outcome with no arrow, or a loop at its `max` | Continues as if the step passed | Adds the note as a checkbox under the task and runs the step again |

At a gate with `choices`, a person can also pick one with `sgb choose <N> <choice>
["<note>"]` or the choice's button in Active Runs. The run follows that choice's arrow, and
the note goes to the next step as feedback.

All of them write `runs/task-N/raw/decision.json` (`{node, outcome, note}`). A waiting engine
takes it straight away; otherwise the next `sgb run` does. Gate state is never kept in
markdown.

## Tests

Tests run only in workflow steps: Build and Fix steps don't run them. In the default
workflow, a Command step runs `test_command`; remove that step to run no tests. On failure the output goes to
a builder step that fixes the implementation (not the tests), up to five times, then waits
for a person. Workflows can add a fresh test-writing step (the `test-writing` skill,
`session: fresh`) before the tests run, and a read-only `test-review` step after them.

## Finishing a run

The Plan step writes its plan to the run's `plan.md`, and Build keeps its notes there, so
tasks.md holds only what people wrote. The Result step ticks the task's completed
checkboxes, removes anything the run added under the task, and writes a `Result: <what was
done and why>` line right under the heading, plus at most three `- ` lines for decisions a
later task needs (`{decided}`, and what a person asked for, from the run's `feedback.md`).
It leaves out what the code and git history show. The End
step then deletes the run folder, unless it has `keep: true`; what the Result step wrote is
what later tasks find.
A task with a Result line and no run folder shows as done. The changes stay uncommitted in
the working tree for you to review and commit, unless the workflow has a Commit step.

## Operating it

- **Isolation.** Run each task on its own branch, ideally its own git worktree. The
  script refuses to run on the main branch.
- **Permissions.** Every run uses `--permission-mode dontAsk` with explicit allowlists
  from config, plus the step's `tools`. Read-only steps are also denied Edit and Write.
  Only use `bypassPermissions` inside a container.
- **Cost.** `--max-budget-usd` applies to each run. Total spend is summed from
  `raw/*.json` and gated at `limits.max_cost_usd`. Claude reports an API-price figure even on
  a subscription, where nothing is billed per token, so the caps then act as usage limits and
  the dashboard and log show a cost only when `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`,
  `CLAUDE_CODE_USE_BEDROCK` or `CLAUDE_CODE_USE_VERTEX` is set (recorded as `api_billing`
  in `state.json`).
- **Timeouts.** Install GNU coreutils (`brew install coreutils` on macOS) so a step's
  `timeout` also stops everything the step started.
- **Audit trail.** While a task runs, its raw JSON output and each command's `$SGB_OUTPUT`
  file stay in `raw/`, which is gitignored, and `factory.log`, `feedback.md` and command
  logs sit beside it. Use
  `keep: true` on the End step to keep them after the run.

## Later (not in v1)

- **PR triggers.** Run a review step from CI on PR open, using the same script
  functions. Post its feedback as a PR comment.
- **Skill evals.** Keep a folder of branches with deliberately planted bugs, one per
  review skill area. Run the review step against them after skill changes and track the
  catch rate.
- **Model diversity.** Set a different model for review steps than for the builder, so
  blind spots aren't shared.
- **Tools inside reviews.** Have a frontend review run Playwright screenshots and axe,
  and compare computed styles to design tokens, then review the results.
