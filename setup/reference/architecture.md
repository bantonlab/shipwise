# Factory architecture

## Principles

1. **A script decides and models do the work.** All branching lives in the engine (`engine/factory.sh`).
   Models report facts through schema-validated JSON (`--json-schema`), and the script acts
   on them. Models never start the next stage themselves.
2. **Reviewers start fresh and the builder resumes.** Every reviewer, adjudicator, test
   author and router is a new `claude -p` process with no memory of the build. The builder
   is one long-lived session, continued with `--resume`, so it keeps its understanding of
   what it built. This mirrors peer review: the author knows the code, and the reviewer
   opens the PR cold.
3. **Files are the only channel between stages.** The spec, tasks, architecture, findings,
   verdicts, summaries and state all live in `sgb-orchestrator/tasks/<user>/<task>/`. A fresh session rebuilds its
   context from those files and the git diff, nothing else.
4. **Give reviewers paths, not conclusions.** Prompts point at the spec, the diff command
   and the skill. They never include the builder's own account of what it did.
5. **Run deterministic tools first.** Lint, typecheck, tests, scanners and visual or a11y
   tools run as commands. AI reviewers shouldn't spend effort on anything a tool can check.
6. **Keep human review minimal.** People see the gates their workflow has, plus anything
   the workflow doesn't route. Everything else gets fixed automatically and logged.
7. **Bound every loop.** Review rounds, test rounds, cost per run and total cost all have
   caps. Hitting a cap escalates to a person and never weakens the checks.
8. **Skills are brief and specific to the repo.** The models already know general best
   practice. Skills hold only this repo's rules, locations and known pitfalls.
9. **Corrections become rules, and a person decides.** Every human correction and review
   finding is a chance to make a general rule. Sessions suggest additions to CLAUDE.md or a
   skill, a person picks which to adopt, and feature-specific behavior goes into code or
   tests instead (see `claude-md.md`).

## Workflows

The steps a task goes through are a workflow: a file in the target repo,
`sgb-orchestrator/workflows/<name>.json`, which people edit in the dashboard's Workflow
Setup mode. The engine (`engine/factory.sh`) runs whichever workflow the task names
(`workflow:` in spec.md, default `default`). Without a repo copy, it uses the package's
`templates/workflows/default.json`:

```
Spec approval (gate) ▶ Plan ▶ Build ▶ Review ▶ Tests ─fail (max 5)─▶ Fix tests ─┐
                                ▲                 ▲ pass ◀───────────────────────┘
                                │                 ▼
                                └── changes ── QA (gate) ─approved─▶ Retro ▶ Adopt suggestions (gate)
                                                                           ├─approved─▶ Apply learnings ▶ Done
                                                                           └─changes──▶ Done
```

| Step type | Session | Outcomes |
|---|---|---|
| skill | builder (resumed) or fresh; optionally read-only | pass, or fail when the reply is `blocked` |
| review | fresh reviewers per bundle, fresh adjudicator, builder fixes (see below) | pass, or fail on escalation, dispute, reviewer failure or round cap |
| command | the script (`bash -c`), output in `logs/<step>-<n>.log` | pass on exit 0, else fail |
| gate | a person: a frontmatter key in a task file | approved, or changes |
| end | – | – |

The engine follows the arrow for each outcome. An arrow's `max` caps how often a run takes
it, and every loop without a gate in it must have one. A step with `commit: true` makes a
git checkpoint when it passes.

## Waiting for people

A run waits, and keeps running, when it reaches a gate, or when a step's outcome has no
arrow (for example a blocked build or a review escalation), or when a loop hits its `max`.
`sgb run --no-wait` exits 10 there instead.

| Where it waits | Approve (`sgb approve`, or the step in Active Runs) | Request changes (`sgb changes "<note>"`) |
|---|---|---|
| A gate | Sets the gate's key to its approved value, then follows the `approved` arrow | Sets the key to its changes value and adds the note to tasks.md as a task, then follows the `changes` arrow. The engine resets the key to `pending`, so the run waits there again next time |
| An outcome with no arrow | Continues as if the step passed | Adds the note as a task and runs the step again |

## Review loop

1. `git add -A`. Reviewers review exactly what's staged against `review_base`, with the
   spec folder excluded.
2. **Route.** A glob map in config picks bundles from the changed paths. `when_flags`
   adds bundles based on plan flags (first cycle only). An optional cheap model pass can
   add bundles the globs miss, such as a utility that now handles PII.
3. **Review.** One fresh `claude -p` per bundle, all in parallel. Each is read-only and
   can start subagents, and each returns `findings.json`.
4. **Adjudicate.** A fresh session verifies every finding against the code, merges
   duplicates, rejects false positives, and sends genuine judgment calls to `escalate`.
5. **Fix.** The resumed builder fixes confirmed blocker, major and minor findings. It
   may dispute a finding instead of fixing it.
6. **Re-review** only the bundles that had blocker or major findings, on the full change
   set. Stop after `limits.review_rounds`.
7. **Escalate** to a person on any escalation, dispute, reviewer failure or round cap.
8. **Checkpoint.** Commit and move `review_base` to HEAD, so the next cycle reviews only
   new changes.

## Tests

In the default workflow, a Command step runs `test_command`. On failure it goes to a
builder step that fixes the implementation (not the tests), up to five times, then waits
for a person. Workflows can add a fresh test-writing step (the `test-writing` skill,
`session: fresh`) before the tests run, and a `test-review` review step after them.

## Learning loop (suggestions)

The full rules and the format are in `claude-md.md`. In short:

- **While it runs.** Any reply can carry suggestions:
  - reviewers, though the adjudicator filters theirs before they're kept
  - the builder, when it acts on a human correction or a finding
  - the test author and test reviewer

  The script appends each one to `suggestions.md` as
  `- [ ] Suggestion of addition to <target> - "<rule>"`, with exact duplicates removed.
- **Retro.** After QA sign-off, a fresh session consolidates the collected suggestions.
  It adds what the human corrections imply (QA tasks, gate notes, disputes) and what QA
  caught that review missed. It generalises each item, or drops it, and rewrites the
  file as a clean checklist with a `Why:` line under each suggestion.
- **Learn gate.** The person ticks what to adopt. A fresh session applies only the ticked
  lines, and the edits land in the same PR.
- **Interactive sessions.** The Suggestions section in CLAUDE.md makes any session end a
  correction or review reply with suggestion lines, so the loop works outside the
  factory too.

Over time QA rounds should shrink, and that's the measure of whether the factory is
improving.

## Operating it

- **Isolation.** Run each spec on its own branch, ideally its own git worktree. The
  script refuses to run on the main branch.
- **Permissions.** Every run uses `--permission-mode dontAsk` with explicit allowlists
  from config. Reviewers are also denied Edit and Write. Only use `bypassPermissions`
  inside a container.
- **Cost.** `--max-budget-usd` applies to each run. Total spend is summed from
  `runs/*.json` and gated at `limits.max_cost_usd`.
- **Audit trail.** Every run's raw JSON output stays in `runs/`, which is gitignored.
  Findings, verdicts, fixes and test logs are committed with the branch.

## Later (not in v1)

- **PR triggers.** Run the review stage from CI on PR open, using the same script
  functions. Post `verdict.json` as a PR comment.
- **Skill evals.** Keep a folder of branches with deliberately planted bugs, one per
  bundle check category. Run the reviewers against them after skill changes and track the
  catch rate.
- **Model diversity.** Set a different model for `review-core` and security-heavy
  bundles than for the builder, so blind spots aren't shared.
- **Tools inside bundles.** Have the frontend bundle run Playwright screenshots and axe,
  and compare computed styles to design tokens, then review the results.
