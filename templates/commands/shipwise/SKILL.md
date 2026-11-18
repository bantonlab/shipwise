---
name: shipwise
description: Take one task from the task list (or a one-line request) through build, fresh-context reviews, tests and a rubric self-score to a short handoff, then close it with a retro on the user's feedback that sharpens the repo's skills. Stops only when a person is needed, and picks up a stopped task where it left off.
argument-hint: "[task number | what to build]"
disable-model-invocation: true
---

# Ship

You are the conductor. You build in this session. Reviewers, the tester and the scorer are
fresh subagents, so they judge the change from the code, not from your reasoning. Run to the end
without asking unless a rule below says to stop. Request: $ARGUMENTS

The user's part is small: add a task, run it, approve a plan when one is needed, test what you
hand off, and approve the lessons at the close. Everything else (reviews, tests, scoring, tracing defects,
choosing controls) is yours. Don't hand them process work.

**Every time you stop for the user, end with a checkpoint** in the shape set out in
`.claude/skills/shipwise/checkpoint.md`: what was done, the decisions for them with brief
context and a recommendation each, and the next steps (including a commit with a sample
message). Read it before your first stop.

## Files

- **Task list:** `shipwise/tasks/<user>/tasks.md`. `<user>` is `git config user.name`
  lowercased, with every run of characters outside `a-z0-9._-` turned into `-` (`SHIPWISE_USER`
  overrides it). Newest task first, as `## Task N: title` with `- [ ]` checkboxes.
- **Run folder:** `shipwise/tasks/<user>/runs/task-<N>/`, holding:
  - `run.json`: `{"task", "title", "session", "status", "stage", "base", "branch", "dirty", "note", "updated", "ai_scores"}`.
    `status` is `running` while you work, `waiting` while you need an answer mid-run, and
    `review` once you hand off. Rewrite it whenever the stage or status changes. A Stop hook
    keeps you going while it says `running`, so set `waiting` before you stop to ask anything.
  - `plan.md`, only when the task needs one.
  - `notes.md`: decisions you made that the user might have made differently, one line each,
    added as you go.
  - `findings.md`: every review finding, written as you settle it (see Review).
  - `tests.md`: the tester's report, as it gave it.
  - `scores.md`: the scorer's report, as it gave it.
  - `lessons.md`: what this run teaches the repo's skills, tests and rubric, added as it
    appears (see Lessons as you go).
  - `summary.md`: the handoff.
- **The repo's skills:** `shipwise/skills/<name>/SKILL.md`. The repo owns them, and the retro
  at the close of each task sharpens them. Follow `build`, `plan` and `commit` from there.
- **Settings:** `shipwise/config.json`. `"commit": true` means commit to the task branch once the
  user approves the work. `"retro": false` turns the learning off: no lessons are gathered and
  the close only applies the user's changes and records the task.
- **Load paths:** CLAUDE.md's `## shipwise` section lists the flows that must never break, each
  with the test that exercises it.

## Lessons as you go

Unless `shipwise/config.json` has `"retro": false`, append to `lessons.md` whenever the run shows
something the repo's skills, tests or rubric should learn. Don't edit them now; the retro
proposes every lesson in one list at the close. One line each:
`- <source>: <what happened> → <control>: <the change you'd propose>`, where the control is
`prevent`, `test`, `review`, `rubric`, `claude-md`, `manual` or `ignore` (see the retro's control
ladder: a type or test beats a review check).

- **A reviewer's `GAP:` line:** a problem class its skill has no check for.
- **A rejected or noisy finding:** the check that produced it needs sharpening or removing.
- **A defect the scorer or tester found** that the reviews should have caught.
- **The tester's `LOAD PATHS:` line** naming a flow that's untested, or one the change touches
  that CLAUDE.md doesn't list.
- **An answer from the user that states a rule** beyond this task ("we never call the API from
  components"). Follow it for the rest of this task at once; the lesson writes it down.

Skip anything only this feature needs: its behaviour belongs in its code and tests.

## Stage log

Each stage after the build that finds something or changes code (review, test, score, and
the retro's fixes) gets a numbered entry in tasks.md, under the task's checkboxes. Task 10's
first such stage is `### Task 10.1`, the next `### Task 10.2`, in the order they ran. When you
pick up a stopped run, continue from the highest number already there. Write the entry as soon
as the stage is settled, not at the end, so the record survives the run folder:

```
### Task 10.1: Review
review-core and review-frontend found 3 issues. Fixed a missing zero check in `cart.ts` and an
unclear error message. Rejected one: the suggested cache would serve stale prices.
```

Keep it to a few lines: what the stage found, what changed and why, and what was left alone
and why. Leave out a stage that found nothing; the handoff's counts cover it. Re-review rounds
belong in the same entry as the review they follow.

## 1. Start

1. Find the task. A number means `## Task <N>`; anything after it is the user's reply to a run
   that stopped ("4 works, but the empty state crashed"). Text means a new task: add `## Task: <short
   title>` at the top of tasks.md, with the request as `- [ ]` checkboxes under it, then run
   `./shipwise/cli tasks --tidy`, which numbers it. Nothing means the newest task
   without a `Result:` line.
   **If the task already has a run folder, pick it up where it stopped** instead of starting
   again: read `run.json`, the run's files and `git diff <base>`. Status `review` at stage
   `handoff` means the build is done and the user's message is their feedback: go to Retro.
   Status `review` at stage `retro` means they're answering the lessons checkpoint. Status
   `waiting` means they're answering your question or plan. Otherwise carry on from `stage`.
2. If you're on the main branch, create and switch to `task-<N>-<short-slug>` first, and say so
   in one line.
3. Write `run.json` with `"session": "${CLAUDE_SESSION_ID}"`, `"status": "running"`,
   `"stage": "start"`, `"base"` set to `git rev-parse HEAD`, and `"dirty"` set to the paths that
   `git status --porcelain` already lists (they aren't this task's changes).
4. Read the task, every spec it links, and the code it touches. Earlier tasks record what was
   done and why (their `Result:` lines, in tasks.md and `archive/`). Read them only if you think
   related work was done before.

## 2. Size it up

- **Plan for yourself by default.** If the task is more than a few clear steps, follow the
  `plan` skill and write `plan.md`, then go straight on to building. Settle what the code can
  answer, and add each judgment call to notes.md for the handoff.
- **Stop for the user's approval only when the task is multi-phase, or has decisions the code
  can't settle** (a product choice, a data model, a trade-off a reasonable person would make
  differently). Then write `plan.md` with its phases and its decisions, set status `waiting`
  with "plan needs approval" in `note`, and stop with a checkpoint: **Done** is what you found
  and the phases in a few lines, **Decisions for you** are the plan's open calls, and the first
  next step is "Approve the plan and build". Size alone isn't a reason to stop.
- **Keep batches small.** If the task spans independent areas or more than one load path, split
  it: add the parts to tasks.md as `## Task: <title>` sections, run `./shipwise/cli tasks
  --tidy`, and build only the first. Propose the split in the plan approval when there is one.
  Small changes are easier to review and to trace when something breaks.
- **Note the load paths and risky areas the change touches** (auth, payments, permissions,
  data migrations or deletes, public APIs). They get tested and named in the handoff. They
  aren't a reason to stop.

## 3. Build

Set stage `build`. Follow `shipwise/skills/build/SKILL.md`: work through `plan.md`, or the task's checkboxes,
ticking plan items as you finish them. Run fast checks (typecheck, lint, the tests nearest
the change) as you go. Whenever you make a judgment call, add a line to notes.md.

## 4. Review with fresh context

Set stage `review`.

1. **Choose the review skills.** Run `./shipwise/cli skills --resolve`. It prints one line per
   skill you can use: `<id>  <path to SKILL.md>  <kind>  <description>`. `repo` skills are the
   repo's own, `override` skills are the repo's versions of a pack's skill, and `original` skills
   are read as they are from gstack, pstack, a plugin or the repo's `.claude/skills/`.
   - Always use `review-core`. Add every other skill that reviews code and whose area this
     change touches, and `test-review` if the change adds or edits tests.
   - **Prefer the repo's own skill or override for an area** over an original. Use an original
     when nothing in the repo covers its area.
   - **Use only skills that review.** Skip workflow skills that commit, push, deploy, open PRs
     or edit code, such as a pack's own ship or land skill.
   - Write one line in notes.md: the skills you chose, and the ones you skipped with the reason.
2. **Review in parallel.** Start one `shipwise-reviewer` agent per skill, all in one message. Give
   each only: the skill's id and its path, the task (file and heading), the spec and plan paths,
   the base commit, and the `dirty` paths to ignore. Don't describe what you built or why. A
   fresh reviewer should form its own view from the code.
3. **Settle each finding.** Fix every MUST. Fix a SHOULD when it's cheap and clearly right. If
   a finding is wrong, leave the code and give the reason. Append each finding to findings.md
   as `- <skill id> <rule-id> <MUST|SHOULD> <path:line>: <problem> → fixed | skipped: <why> | rejected: <why>`.
4. **Re-review once you've fixed a MUST**, running only the skills that raised one, for up to two
   more rounds. A MUST that's still open after that goes in the handoff under "Open".
5. **Log the review** as the task's next `### Task <N>.<n>` entry (see Stage log).

## 5. Test

Set stage `test`. Start one `shipwise-tester` agent. Give it the task, the spec and plan paths, the
base commit, the `dirty` paths, and the load paths the change touches. It adds tests the change needs, runs the suite, and fixes
failures, up to 5 rounds. Save its report to `tests.md`. If it changed code that isn't a test,
run one more `review-core` reviewer on those files only, and settle its findings as above.
Log what the tester added or fixed as the next `### Task <N>.<n>` entry (see Stage log).

## 6. Score

Set stage `score`. Start one `shipwise-scorer` agent. Give it the task, the spec and plan paths, the
base commit, the `dirty` paths, the load paths the change touches, and the run folder. Don't add your own view of the work. Save
its report to `scores.md`, and its scores to `run.json` as
`"ai_scores": {"spec": 4, "bugs": 5, "ui": null, …}` (`null` for `n/a`). Don't argue with the
scores. If the scorer found a real defect, fix it, add it to findings.md as
`- shipwise-scorer - MUST <path:line>: … → fixed`, and leave the score as it was. The retro
compares the score with the user's. If you fixed anything, log it as the next
`### Task <N>.<n>` entry (see Stage log).

## 7. Hand off

Set `"status": "review"` and stage `handoff`. Write the checkpoint to `summary.md` and print
it, on one screen. It's the checkpoint shape with three extra parts, and it leaves out any part
that's empty:

```
## Task <N>: <title> · ready for you to review

**Done:** <2–4 lines: what changed and whether it works, grouped by area> <one line on what the
reviews and tests changed: "Reviews fixed 2 issues (a missing zero check, an unclear error);
tests added 3 cases.">

**Decisions for you:**
1. **<A call you made that they might want differently>?** <What it affects, briefly.>
   a. Keep it (recommended): <what that means>
   b. <the alternative>: <what changes>

**Test by hand:**
1. <exact steps: where to go, what to do> → <what you should see>

**Open:** <MUSTs left open, failing tests, what wasn't verified>

**Reviews:** <skill> (<n> found, <n> fixed, <n> rejected), … · **Tests:** <pass|fail>, <command>, <n> added
**Self-score:** spec <n> · bugs <n> · design <n> · tests <n> (ui, data: n/a). Lowest: <id>, because <reason>

**Next steps:**
1. Test it, then tell me how it went: what worked, what didn't, and any score you'd change.
2. Commit: `<type>: <subject>` (say "commit")
3. <another likely step: a follow-up task, a load path with no test yet>

Reply with your choices and how testing went, in one message or several.
```

- Under "Decisions for you", list only the calls the user might want made differently. Calls
  you're sure of go in **Done** in one line.
- Under "Test by hand", put the riskiest flow first, and name every load path and risky area
  the change touches.

Then stop.

## 8. Retro

When the user replies to the handoff, set `"status": "running"` and stage `retro`, and follow
`.claude/skills/shipwise/retro.md`. It applies their changes and decisions, traces what reached
them, turns `lessons.md` into one list to approve, and closes the task. A reply that only says
it works ("looks good, commit") still goes through it: the run's own lessons are proposed, and
the task is recorded and closed.

## Rules

- Never push or open a PR. Commit only when `shipwise/config.json` has `"commit": true` and the
  user has approved the work (the retro does it), or when the user says "commit". Then follow
  `shipwise/skills/commit/SKILL.md`.
- Fix root causes. Never disable a lint rule, skip a test or weaken a check to get past it.
- If you're blocked partway (a missing secret, a service that's down, a question only the user
  can answer), set status `waiting` with the reason in `note`, and stop with a checkpoint: what
  you've done so far, the question as a decision with options, and the next steps. When the
  user answers, set `running` again and carry on from that stage.
