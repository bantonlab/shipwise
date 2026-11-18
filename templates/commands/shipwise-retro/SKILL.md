---
name: shipwise-retro
description: After a /shipwise handoff, take the user's feedback on the result: apply the changes they ask for, trace every defect to its cause, lock each lesson in with the strongest practical control, and improve the repo's skills and rubric, with one approval from the user. Use when the user responds to a shipwise handoff, or says /shipwise-retro.
argument-hint: "[task number]"
---

# Retro

The user has tested a shipped task and is telling you how it went, often by dictation: long,
loose and unpunctuated. Read for meaning. This is how the repo's skills, tests and rubric get
better. The user's whole job here is to give feedback and approve one list. Do the analysis
yourself: never ask them which skill should have caught something, or why.

Load the run: `shipwise/tasks/<user>/runs/task-<N>/` (`run.json` with its `ai_scores`, plus
`summary.md`, `notes.md`, `findings.md`, `tests.md`, `scores.md` and `plan.md`), then
`shipwise/rubric.md`, `shipwise/config.json` and the last few lines of `shipwise/scores.jsonl`.
Use the task in $ARGUMENTS, or the one this session shipped, or the only run with status `review`.

## 1. Read the feedback

Sort what the user said into:

- **Changes to this work:** bugs they found, or things to do differently. Apply them now, with
  status `running`. If a change is more than small, run the `shipwise` skill's review and test
  stages again on it.
- **Escaped defects:** each problem the user found that should not have reached them. Count
  them; `escaped` in the record is that number.
- **Scores:** the user rarely gives numbers, and doesn't have to. Take any they give. For the
  rest, read the feedback against the rubric's anchors: a defect they found moves `bugs` to the
  anchor it fits, a missed requirement moves `spec`, a screen that feels off moves `ui`. A
  dimension the feedback doesn't touch keeps the self-score. You'll show your reading in the
  approval list, where they can correct it.
- **Lessons:** anything that says how the work should have been built, reviewed, tested or scored.

## 2. Trace each defect (three whys)

For every escaped defect, and every defect the scorer found, answer three questions from the
run's files and the code. Stop at three; the point is the fix, not the essay.

1. **What went wrong in the code?** (the input, state or path that breaks)
2. **Why was it written that way?** The spec was unclear, the plan missed a case, the `build`
   skill allows it, or a convention the repo relies on isn't written down.
3. **Why did nothing catch it?** No test on that path, a review skill with no check for it
   (findings.md and each reviewer's CHECKED line show what it looked at), a load path that
   isn't listed, or a rubric anchor that let the scorer pass it.

Name the skill that should have caught it; `missed` in the record counts these.

## 3. Choose the controls

Lock each lesson in with the strongest control that's practical, top first:

1. **Prevent:** make the mistake impossible. A type, a database constraint, an API that can't
   be called wrongly, a shared helper every caller goes through.
2. **Test:** catch it automatically. A test or a lint rule that fails the build, ideally on the
   load path involved.
3. **Review:** a check in the review skill that should have caught it, naming real paths,
   helpers and values, with the next free ID in that skill (`FE-11`).
4. **Manual:** a step in "Test by hand" for this kind of change, when nothing above can see it.

Controls 1 and 2 are code changes in this task. Control 3 is a skill edit. Prefer 1 and 2: a
check a reviewer has to remember is the weakest control. **Promote repeat offenders:** if
scores.jsonl shows the same kind of defect or the same review check firing before, propose
moving it up the ladder, and retire the review check the new test makes redundant.

Then the other edits, following `.claude/skills/shipwise-retro/skill-writing.md`:

- **A rejected or noisy finding** sharpens or removes the check that produced it (its rule ID is
  in findings.md; for a skill with no IDs, sharpen the passage behind it).
- **A score gap of 2 or more** between your reading of the user's score and the self-score
  sharpens that dimension's anchors in `rubric.md`, naming the evidence the scorer should have
  weighed. Also sharpen an anchor when scores.jsonl shows the same dimension a point off in the
  same direction three retros running, counting this one: that's a bias, not noise.
- **A flow that broke and isn't a load path** becomes one: add it to CLAUDE.md's `Load paths`
  line with the test that exercises it.
- **A rule for all work** goes in CLAUDE.md. A whole area with no skill gets a proposed new
  `shipwise/skills/review-<area>/`, whose description says when it applies.
- Sharpen an existing line rather than adding a near-duplicate. If nothing general was
  learned, propose nothing. One feature's behaviour belongs in its code or tests, not a skill.

**Edit only files in this repo.** The skills you edit are in `shipwise/skills/`. If the skill to
change is an original from a pack (`./shipwise/cli skills --resolve` shows its kind), first run
`./shipwise/cli override <name>`, which copies it into `shipwise/skills/<name>/`, then edit the
copy. Never edit a file in `~/.claude/`, a plugin, or a skill in `.claude/skills/`. To stop
using a skill that keeps missing things or raising noise next to the repo's own skill for the
same area, propose adding it to `skills.ignore` in `shipwise/config.json`.

## 4. One approval

Set status `review`. Show one message, and leave out any part that's empty:

```
**Changes made:** <what you changed from their feedback, one line each>

**Scores:** bugs 3 (I said 4: the empty state crashed) · the rest as I scored them

**Reached you:** 1 defect. <what>. Cause: <the three whys in one line>.

**Proposed:**
1. test: <file>: <what it checks>, so this fails the build from now on
2. review-frontend: add FE-12 <the check>
3. rubric, bugs 3: <the sharper anchor>

Apply all? Or tell me which to skip or change, or correct a score.
```

Then stop. Apply what the user accepts, and run any test you added. Every file is in the repo,
so nothing else needs approving.

## 5. Record and close

1. **Append one line to `shipwise/scores.jsonl`** (create it if missing):
   ```json
   {"date":"YYYY-MM-DD","user":"<user>","task":N,"title":"…","rubric":{"spec":{"ai":4,"user":4},"bugs":{"ai":4,"user":3},"ui":{"ai":null,"user":null}},"skills":{"review-core":{"found":3,"fixed":2,"rejected":1,"missed":0},"review-frontend":{"found":1,"fixed":1,"rejected":0,"missed":1}},"escaped":1,"controls":["test: empty state renders without a project","review: review-frontend FE-12"],"edits":["review-frontend: added FE-12 …","rubric: bugs 3 now covers …"],"note":"<one line: the main lesson>"}
   ```
   - `rubric` has every dimension in rubric.md: `ai` from `run.json`, `user` as approved. Use
     `null` for n/a.
   - `skills` counts every skill the run used, by its id. `found`, `fixed` and `rejected` come
     from findings.md (the reviewers' findings only); `missed` is the defects traced to it.
   - `escaped` is the number of defects the user found. `controls` lists each accepted control as
     `<prevent | test | review | manual>: <what>`. `edits` lists every accepted edit, each
     starting with the file's short name.
2. **Close the task in tasks.md.** Tick the checkboxes the run completed. Directly under the
   heading, write `Result: <what was done and why, in one or two sentences>`, plus at most three
   `- ` lines for decisions a later task needs (a person's call, a finding that changed the
   design). Leave out files, steps and verification: the code and git history have them.
3. **Archive old tasks:** run `./shipwise/cli tasks --tidy`.
4. **Delete the run folder.**
5. **Commit if the repo asks for it.** If `shipwise/config.json` has `"commit": true`, follow
   `shipwise/skills/commit/SKILL.md` to commit the task's changes, the skill and rubric edits,
   tasks.md and scores.jsonl on the task branch. Never push.
6. **End with at most three lines:** what changed in the skills, tests and rubric, and either the
   commit you made or "Review the diff and commit when you're ready."
