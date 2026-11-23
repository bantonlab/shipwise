# Retro: what this run teaches the repo's skills

The last step of a `/shipwise` run, before its result is written. This is how the repo's skills,
tests and CLAUDE.md get better with every task. The person's whole job is to approve one list.
Do the analysis yourself: never ask them which skill should have caught something, or why.

## 1. Gather

Read the run's record, `.claude/shipwise/runs/<run>/run.json` (every step's output, and what
the person said at each review), and `lessons.md` next to it (what you noted as the run went).
The lessons come from:

- **The person's feedback** at a review: each change they asked for is a defect that reached
  them, and any rule they stated ("we never call the API from components") is standard work
  that isn't written down yet.
- **Code review:** a finding that was fixed is a defect the build should have avoided; a
  finding the skeptics rejected, or that was noise, points at a check to sharpen or remove; a
  reviewer's `GAP:` line is a problem class its skill has no check for.
- **Tests and UI review:** a failure or a fix they made is a defect that got past the build.

Skip anything only this feature needs: its behaviour belongs in its code and tests.

## 2. Trace each defect (three whys)

For each defect that reached the person, and each one a later step caught, answer from the
record and the code. Stop at three; the point is the fix.

1. **What went wrong in the code?** The input, state or path that breaks.
2. **Why was it written that way?** An unclear task, a gap in the build skill, a convention
   that isn't written down.
3. **Why did nothing catch it?** No test on that path, or a review skill with no check for it.

## 3. Choose controls

Lock each lesson in with the strongest control that's practical:

1. **Prevent:** make the mistake impossible: a type, a constraint, a shared helper.
2. **Test:** a test or lint rule that fails the build.
3. **Review:** a check in the review skill that should have caught it, naming real paths,
   helpers and values.
4. **Manual:** a step in a skill's "Test by hand", when nothing above can see it.

A check a reviewer has to remember is the weakest control: prefer 1 and 2. When the same kind
of defect comes back (`git log -p .claude/skills` shows the earlier lesson), move it up the
ladder and delete the review check the new test replaces. A noisy check gets sharpened or
removed. A rule for all work goes in CLAUDE.md. Sharpen an existing line rather than adding a
near-duplicate, and follow `skill-writing.md` next to this file. If nothing general was
learned, propose nothing.

**Edit only files in this repo.** Never edit `~/.claude/`, a plugin, or a skill installed on
the machine. To change an installed skill, import it first
(`npx -y github:bantonlab/shipwise#ebfaa39af32fc9f0ce83606dd3697be55cb55eda import <pack>:<name>`), then edit the repo's copy.

## 4. One approval

If there's nothing to propose, skip to step 5. Otherwise ask once, in the chat:

```
**Lessons from Task <N>**, from your feedback and the reviews. Approve all, or say which to drop:
1. test: <file>: <what it checks> (the empty-state crash you found)
2. shp-review-frontend: add <the check> (the reviewer had no check for it)
3. shp-review-core: drop <the check> (all 3 of its findings were rejected)
4. CLAUDE.md: <the rule> (you said it at the review)
```

Apply what they approve (anything they don't mention is approved), and run any test you added.

## 5. Record

Write the run's result with the `done` action's `next` command. Add `--also <path>` for each
skill, test or CLAUDE.md file the retro changed, so they're committed with the task. Mention
the lessons in the result's lines only when a later task needs them.
