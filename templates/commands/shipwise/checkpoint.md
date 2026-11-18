# Checkpoints: every time shipwise stops for the user

Whenever /shipwise or /shipwise-setup stops for the user (a plan to approve, a question, work
to review, lessons to approve), it ends with a checkpoint in this shape. The
user should be able to answer in one message without opening the diff or scrolling back, and
the work then carries on from where it stopped.

```
## Task <N>: <title> · <plan to approve | question | ready for you to review | lessons to approve>

**Done:** <2–5 lines: what was built or changed and whether it works, then what the reviews,
tests or your earlier answers changed. Group the change set by area ("calc.js: subtract and
divide, with input checks · calc.test.js: 3 tests"), not file by file.>

**Decisions for you:**
1. **<The question, in a few words>?** <One or two sentences: what's being decided, what it
   affects, and why it isn't obvious.>
   a. <option> (recommended): <what happens>
   b. <option>: <what happens>

**To approve:** (only when you're proposing changes to accept, such as the retro's lessons)
1. <the change, one line> (<why, in a few words>)
2. …

**Next steps:**
1. <the most likely next step, phrased as what the user can say>
2. Commit: `<type>: <subject in this repo's format>` (say "commit", or edit the message)
3. <other likely steps: the next task in tasks.md, re-run a review, open the report>

Reply with your choices ("1a, 2b, skip 3, commit"), "yes" to take every recommendation and
approve everything, or anything else.
```

## Rules

- **Context, briefly.** Each decision carries enough context for someone who didn't watch the
  run: what it is, what it touches (a path, a screen, a behaviour), and what each option
  leads to. One or two sentences, never a paragraph. Name the file or flow; don't paste code.
- **Only real decisions.** List a decision only if a reasonable person might choose differently
  or it changes behaviour the user would notice. Calls you're confident about go in **Done**,
  one line each, so the user can still overrule them.
- **Decisions are choices; "To approve" is a list.** A choice between options goes under
  Decisions. A batch of proposed changes the user accepts or skips by number goes under
  To approve, each one line with its reason.
- **Every decision has a recommendation** and at most four options. Yes/no decisions can skip
  the letters: "**Keep the RangeError?** … Recommended: yes."
- **Always offer the next steps,** even when there are no decisions. Commit is always among them
  with a sample message, unless `shipwise/config.json` has `"commit": true` and the commit
  happens on its own (then say it will). Never push.
- **Leave out empty parts.** No "Decisions for you" heading with nothing under it.
- **Before you stop,** set `run.json` `status` (`waiting` for a plan or question, `review` for
  work to review) and save the checkpoint where the stage says (`plan.md`, `summary.md`).
- **When the user replies,** apply their choices (anything they didn't answer takes your
  recommendation), set `status` to `running`, and carry on from the stage you stopped at. If they
  say "commit", follow `shipwise/skills/commit/SKILL.md` with the message you proposed, or theirs.
