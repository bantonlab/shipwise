# CLAUDE.md

Every session loads CLAUDE.md: interactive ones, and every workflow step (the builder,
triage, every reviewer and test author). So it's the place for rules that apply to **all**
work.

## Where a piece of guidance belongs

| Kind of guidance | Where it goes |
|---|---|
| A rule or rationale that steers all work in the repo (conventions, boundaries, deployment facts) | CLAUDE.md |
| A check that only one discipline needs (frontend, data, infra and so on) | `.claude/skills/review-<area>/SKILL.md` (see `review-skills.md`) |
| How a pipeline stage should be done (planning, summaries, test writing) | `.claude/skills/<stage>/SKILL.md` |
| What one feature, screen, filter or method does | The code, or a test if the test-writing skill's criteria call for one. Otherwise a code comment. |
| General engineering practice the model already follows | Nowhere |

## Installing: how to change the repo's CLAUDE.md

1. Read the existing CLAUDE.md fully, including any nested ones in subdirectories.
2. **Keep the user's content.** Don't reword or reorder existing rules. Add the sections
   below if they're missing, and merge with an existing section if one covers the same
   ground.
3. **Move rules that only one discipline needs**, such as a frontend-only token rule, into
   that area's review skill. Ask the user before moving anything.
4. **Don't duplicate.** If a rule is already stated, don't add it again in different words.
5. **Keep it short.** Aim for one line per rule and under about 150 lines in total. If
   it's longer, propose moving discipline-specific content into skills.
6. Show the user the diff to CLAUDE.md before finishing the install.

## Sections to add

Copy these as they are, replacing the `<…>` placeholders with the repo's own details.

````markdown
## Deployment context
- <Runtime: e.g. 3–20 pods behind a load balancer, no sticky sessions, rolling deploys>
- <Shared state: e.g. Postgres primary + read replica, Redis for cache and locks, SQS queues>
- <Environments: e.g. dev, staging, prod; config from env vars via config/env.ts>
- <Anything every change must respect: e.g. migrations run before the new code deploys>

## Factory
- Tasks live in `sgb-orchestrator/tasks/<your git user name>/tasks.md`, newest first: a
  `## Task N: title` heading with `- [ ]` checkboxes. Add new tasks at the top (or
  `sgb new "<title>"`), and only work on the task you were given.
- Longer specs go in that user folder's `specs/` (a file, or a folder per bigger feature),
  linked from the task.
- Earlier tasks record what was done and why: a `Result:` line and its reasons under each
  finished task. If you think related work was done before, look in the task lists
  (`sgb-orchestrator/tasks/*/tasks.md` and `sgb-orchestrator/tasks/*/archive/`) and follow
  the decisions they record unless the new task says otherwise. Otherwise skip them.
- Features go through `sgb run <N>`. People decide at the workflow's gates with
  `sgb approve <N>`, `sgb changes <N> "<note>"` or `sgb choose <N> <choice>` (or in the
  dashboard). A note from `sgb changes` becomes a checkbox under the task. Never record
  gate decisions in markdown files.
- QA issues go under the task as `- [ ] [qa] <what's wrong, where, what's expected>`.
- A run stops for you only where a step flagged that a person is needed (or a loop hits
  its limit); otherwise it runs to the end. Each run's files are in
  `tasks/<user>/runs/task-N/` while it runs.
- A finished run adds `Result: <what was done and why>` under the task's heading, with up
  to five `- ` lines of reasons (decisions, review findings, what a person asked for), and
  deletes its run folder. Runs don't commit; review the changes and commit them yourself.

## Maintaining this file
- One line per rule, written as an instruction, under the heading it belongs to.
- When adding a rule, sharpen or merge an existing line in preference to adding a new one.
- Remove rules that no longer apply. Shorter files are followed more reliably.
````

## Optional: Suggestions

The engine doesn't use suggestions. Offer this section to the user for interactive
sessions, where it turns corrections into proposed rules. Add it only if they want it, and
if the repo already has suggestion or feedback rules, merge them into one section. The user
adopts a suggestion by asking Claude to apply it.

````markdown
## Suggestions
When the user corrects your work, and at the end of every review, check whether the
correction or finding implies a general rule. If it does, end your message with one line
per rule:

Suggestion of addition to [CLAUDE.md | .claude/skills/<name>/SKILL.md] - "<thing to look out for, or way to do something>"

- A suggestion is a general building guideline: a rule or rationale that would steer future
  work on other features or requests. It is not a record of one feature's behaviour.
- A specific behaviour (what a filter, screen, or method does) belongs in the code or a
  test. Where the test-writing skill warrants one, suggest a test; otherwise the code
  comment covers it.
- Generalise the correction before suggesting it. "Recommended shows on first load only"
  becomes nothing, or a broader rule only if it applies across features (e.g. "a default
  view the user did not choose ends at their first change").
- If the correction yields no general rule, suggest nothing.
- Target CLAUDE.md when the rule applies to all work, and the skill file when only that
  discipline or stage needs it. Check that the target doesn't already cover it.
- Don't apply a suggestion yourself unless asked.
````
