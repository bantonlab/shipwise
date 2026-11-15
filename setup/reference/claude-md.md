# CLAUDE.md

Every session loads CLAUDE.md: interactive ones, the builder, every reviewer, adjudicator
and test author. So it's the place for rules that apply to **all** work, and the only
place the suggestion mechanism needs to be defined.

## Where a piece of guidance belongs

| Kind of guidance | Where it goes |
|---|---|
| A rule or rationale that steers all work in the repo (conventions, boundaries, deployment facts) | CLAUDE.md |
| A check that only one discipline needs (frontend, data, infra and so on) | `.claude/skills/review-<bundle>/SKILL.md` |
| How a pipeline stage should be done (planning, summaries, test writing) | `.claude/skills/<stage>/SKILL.md` |
| What one feature, screen, filter or method does | The code, or a test if the test-writing skill's criteria call for one. Otherwise a code comment. |
| General engineering practice the model already follows | Nowhere |

## Installing: how to change the repo's CLAUDE.md

1. Read the existing CLAUDE.md fully, including any nested ones in subdirectories.
2. **Keep the user's content.** Don't reword or reorder existing rules. Add the sections
   below if they're missing, and merge with an existing section if one covers the same
   ground.
3. **Move rules that only one discipline needs**, such as a frontend-only token rule, into
   that bundle's skill. Ask the user before moving anything.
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
- Features go through `sgb run <task>`. Start from `sgb new <task>`.
- Human gates: approve spec.md, approve architecture.md (multi-phase only), approve
  summary.md, then QA. Approve by setting the frontmatter `status:` (or `qa:` in tasks.md)
  and rerunning the script.
- QA issues go in tasks.md as `- [ ] [qa] <what's wrong, where, what's expected>`.
- Suggestions collected while building land in `sgb-orchestrator/tasks/<user>/<task>/suggestions.md`. Tick the ones
  to adopt at the end.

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
- Don't apply a suggestion yourself unless asked. In factory runs, put suggestions in the
  reply's `suggestions` field instead of the message text.

## Maintaining this file
- One line per rule, written as an instruction, under the heading it belongs to.
- When adding a rule, sharpen or merge an existing line in preference to adding a new one.
- Remove rules that no longer apply. Shorter files are followed more reliably.
````

## How suggestions flow

1. **Interactive sessions.** When the user corrects Claude, the `Suggestions` rules make it
   end its reply with suggestion lines. The user adopts them by asking Claude to apply
   them.
2. **Factory runs.** Reviewers, the adjudicator, the builder (when it acts on human-added
   tasks, notes or disputes) and the test author return suggestions in their JSON replies.
   Reviewer suggestions go through the adjudicator before they're kept. The script appends
   everything to `sgb-orchestrator/tasks/<user>/<task>/suggestions.md`, with exact duplicates removed.
3. **Retro.** After QA sign-off, a fresh session consolidates `suggestions.md` together with
   the human corrections (QA tasks, gate notes, disputes) and what QA caught that review
   missed. It applies the rules above strictly and rewrites the file as a clean checklist.
4. **Learn gate.** The person ticks the suggestions to adopt, edits their wording if needed,
   and sets `status: approved`. A fresh session then applies only the ticked lines to
   CLAUDE.md or the skills, and they land in the PR.
