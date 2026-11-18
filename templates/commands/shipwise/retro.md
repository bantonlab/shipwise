# Retro: closing a task

The last stage of `/shipwise`. The user has tested the handoff and is telling you how it went,
often by dictation: long, loose and unpunctuated. Read for meaning. This is how the repo's
skills, tests and rubric get better. The user's whole job here is to give feedback and approve
one list. Do the analysis yourself: never ask them which skill should have caught something, or
why.

Load the run: `shipwise/tasks/<user>/runs/task-<N>/` (`run.json` with its `ai_scores`, plus
`summary.md`, `notes.md`, `findings.md`, `tests.md`, `scores.md`, `lessons.md` and `plan.md`),
then `shipwise/rubric.md`, `shipwise/config.json` and the last few lines of
`shipwise/scores.jsonl`.

**If `shipwise/config.json` has `"retro": false`,** do only the short close: step 1 without the
Lessons part, then step 5 with no `controls` or `edits` in the record. If the user's changes
were more than small, hand off again (stage 7) instead of closing, so they can test the fix.

## 1. Read the feedback

Sort what the user said into the parts below. Their reply may also answer the handoff's
decisions ("1b") or pick a next step ("commit"): apply a decision like any other change, take
the recommendation for each decision they didn't mention, and remember the next step for the end.
A reply that doesn't mention testing ("looks good", "1a, commit") means nothing reached them.

- **Changes to this work:** bugs they found, or things to do differently. Apply them now, with
  status `running`. If a change is more than small, run the `shipwise` skill's review and test
  stages again on it. Log what you changed and why as the task's next `### Task <N>.<n>` entry
  in tasks.md (the `shipwise` skill's Stage log); a review or test run on it gets its own.
- **Escaped defects:** each problem the user found that should not have reached them. Count
  them; `escaped` in the record is that number.
- **Scores:** the user rarely gives numbers, and doesn't have to. Take any they give. For the
  rest, read the feedback against the rubric's anchors: a defect they found moves `bugs` to the
  anchor it fits, a missed requirement moves `spec`, a screen that feels off moves `ui`. A
  dimension the feedback doesn't touch keeps the self-score. You'll show your reading in the
  approval list, where they can correct it.
- **Lessons:** anything that says how the work should have been built, reviewed, tested or
  scored. Add them to the ones already in `lessons.md` from the run.

## 2. Trace each defect (three whys)

For every escaped defect, and every defect the scorer or tester found, answer three questions
from the run's files and the code. Stop at three; the point is the fix, not the essay.

1. **What went wrong in the code?** (the input, state or path that breaks)
2. **Why was it written that way?** The spec was unclear, the plan missed a case, the `build`
   skill allows it, or a convention the repo relies on isn't written down.
3. **Why did nothing catch it?** No test on that path, a review skill with no check for it
   (findings.md and each reviewer's CHECKED line show what it looked at), a load path that
   isn't listed, or a rubric anchor that let the scorer pass it.

Name the skill that should have caught it; `missed` in the record counts these.

## 3. Choose the controls

Go through `lessons.md` and the defects you traced. Drop a lesson that turned out wrong, merge
duplicates, and lock each one in with the strongest control that's practical, top first:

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

Then the other edits, following `.claude/skills/shipwise/skill-writing.md`:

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

If there's nothing to approve (no lessons, no proposed edits, and your reading of the scores
matches the self-score), don't stop: go straight to step 5. Otherwise set status `review`, and
stop with a checkpoint in the shape set out in `.claude/skills/shipwise/checkpoint.md`. Leave
out any part that's empty:

```
## Task <N>: <title> · lessons to approve

**Done:** <what you changed from their feedback, one line each> · Reached you: 1 defect.
<what>. Cause: <the three whys in one line>.

**Decisions for you:**
1. **Your scores?** I read your feedback as bugs 3 (I said 4: the empty state crashed); the rest
   as I scored them. Recommended: keep this reading.
2. **<A proposed change that alters behaviour the user would notice>?** <What changes for whom.>
   a. <option> (recommended): <what happens>
   b. <option>: <what happens>

**To approve:** every lesson from this task, from your feedback and from the run itself
1. test: <file>: <what it checks> (the empty-state crash you found; fails the build from now on)
2. review-frontend: add FE-12 <the check> (the reviewer flagged this as a gap)
3. review-core: drop CORE-7 (it raised 3 findings that were all rejected)
4. rubric, bugs 3: <the sharper anchor> (the scorer gave a 4 for this)

**Next steps:**
1. Apply what you approve, record the scores and close Task <N>.
2. Commit: `<type>: <subject>` for the task and its lessons (say "commit")
3. Next: /shipwise <M>, "<title of the next unfinished task>"
```

Then stop. When the user replies, apply what they accept (anything they don't mention takes your
recommendation), and run any test you added. Every file is in the repo, so nothing else needs
approving.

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
   Keep the task's `### Task <N>.<n>` stage entries below the checkboxes as they are.
3. **Archive old tasks:** run `./shipwise/cli tasks --tidy`.
4. **Delete the run folder.**
5. **Commit if the repo asks for it, or the user said "commit".** If `shipwise/config.json` has
   `"commit": true`, or the user chose the commit step, follow `shipwise/skills/commit/SKILL.md`
   to commit the task's changes, the skill and rubric edits, tasks.md and scores.jsonl on the
   task branch. Never push.
6. **End with a short checkpoint:** **Done** in a line or two (what changed in the skills, tests
   and rubric, and the commit if you made one), then **Next steps**: commit with a sample
   message if you didn't, the next unfinished task in tasks.md as `/shipwise <M>`, and
   anything the run left open.
