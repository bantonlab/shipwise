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

| Step type | Session | Outcomes |
|---|---|---|
| skill | builder (resumed), or fresh; `readOnly` makes it fresh and unable to edit | pass, or fail (blocked, or a review found something to change) |
| command | the script (`bash -c`), output in `logs/<step>-<n>.log` | pass on exit 0, else fail |
| gate | a person, through `sgb approve` / `sgb changes` or the dashboard; the decision is kept with the run | approved, or changes (only with a `changes` arrow) |
| end | – (deletes the run folder unless `keep: true`) | – |

A Skill step takes these fields:

| Field | Meaning |
|---|---|
| `skills` | Skill names in `.claude/skills/`, name patterns like `review-*`, or repo paths to a file or folder of instructions |
| `prompt` | What the step should do; can use the placeholders below |
| `session` | `builder` (resume the shared session) or `fresh` |
| `readOnly` | Fresh, and denied Edit and Write. Used for reviews and triage |
| `changes` | Point the prompt at the change set: `git diff <base_sha> -- . ':(exclude)sgb-orchestrator/tasks'` plus `git status --short`, so everything since the run started, committed or not |
| `decides` | Decisions this step makes (see below) |
| `tools` | Extra allowed tools on top of `tools.builder` or `tools.reviewer` in config.json |
| `model` | A model for this step; otherwise `models.<step id>`, then `models.<role>` |

Any step can take `when: <decision>`. The engine follows the arrow for each outcome. An
arrow's `max` caps how often a run takes it, and every loop without a gate in it must have
one.

Prompts can use `{task}`, `{tasks}`, `{spec}`, `{run}`, `{changes}`, `{feedback}`,
`{last_log}` and `{test_command}`.

## Feedback, reviews and decisions

**Feedback.** Every Skill step replies `{outcome: pass | fail, feedback, flags?}`. The
engine puts the feedback into the next step's prompt, whichever step that is. A failing
command passes on the last 40 lines of its output. A person's note from "request changes"
passes to the step after the gate, and also becomes a checkbox under the task. Each
feedback is appended to the run's `feedback.md`.

**Reviews.** A review is a read-only Skill step with `changes: true` and review skills in
`skills` (see `review-skills.md`). It fails when something must change, with each problem
in its feedback: file:line, what's wrong, the fix. The fail arrow goes to a builder Fix
step, which gets that feedback and goes back to the review. The arrow's `max` bounds the
loop. A fixer that disagrees with a problem leaves it and says why, and the next review
sees the reason.

**Decisions.** The workflow declares `decisions: {name: "when it applies"}`. A Skill step
with `decides: [names]` must set each one true or false in `flags`. Once true, a decision
stays true for the rest of the run, so a later step can raise it but not clear it. A step
with `when: <name>` is skipped unless that decision is true: it counts as passed, or as
approved for a gate. So the same workflow runs a one-line fix end to end, and stops for a
person only when triage or a review flagged that one is needed.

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

Both write `runs/task-N/raw/decision.json` (`{node, outcome, note}`). A waiting engine
takes it straight away; otherwise the next `sgb run` does. Gate state is never kept in
markdown.

## Tests

In the default workflow, a Command step runs `test_command`. On failure the output goes to
a builder step that fixes the implementation (not the tests), up to five times, then waits
for a person. Workflows can add a fresh test-writing step (the `test-writing` skill,
`session: fresh`) before the tests run, and a read-only `test-review` step after them.

## Finishing a run

The Result step writes a `Result: <what was done and why>` line right under the task's
heading in tasks.md. The End step then deletes the run folder, unless it has `keep: true`.
A task with a Result line and no run folder shows as done. The changes stay uncommitted in
the working tree for you to review and commit, unless the workflow has a Commit step.

## Operating it

- **Isolation.** Run each task on its own branch, ideally its own git worktree. The
  script refuses to run on the main branch.
- **Permissions.** Every run uses `--permission-mode dontAsk` with explicit allowlists
  from config, plus the step's `tools`. Read-only steps are also denied Edit and Write.
  Only use `bypassPermissions` inside a container.
- **Cost.** `--max-budget-usd` applies to each run. Total spend is summed from
  `raw/*.json` and gated at `limits.max_cost_usd`.
- **Audit trail.** While a task runs, its raw JSON output stays in `raw/`, which is
  gitignored, and `factory.log`, `feedback.md` and command logs sit beside it. Use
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
