# Roadmap

## v0.3: skills first (this version)

- `/shipwise` conducts a task in the user's own session: build, fresh-context reviews (one
  `shipwise-reviewer` per review skill, picked by description), a fresh `shipwise-tester`, and a
  one-screen handoff.
- **One command, start to close.** The retro is `/shipwise`'s last stage: the user's reply to the
  handoff turns into applied changes, scores and skill edits, and the task's Result line.
  `/shipwise N` picks up a stopped task at any stage. Lessons are gathered through the run
  (`lessons.md`: review gaps, rejected findings, scorer finds, untested load paths, rules the
  user states) and proposed together at the close. `"retro": false` turns the learning off.
- **Checkpoints.** Every stop has the same shape: what was done, decisions with brief context
  and a recommendation, anything to approve, and next steps with a sample commit message.
- A Stop hook keeps a run going until it hands off or asks.
- **Repo-owned skills and rubric.** `/shipwise-setup` builds the repo's own architecture, data, UI
  and risk-area skills, and its rubric, from the starter framework. The retro keeps sharpening
  them.
- **Self-scoring with measured accuracy.** A fresh `shipwise-scorer` rates every run against the
  rubric (spec, bugs, design, ui, data, tests) and the user corrects it in the retro.
  `scores.jsonl` tracks the self-score gap per dimension and each review skill's precision
  and recall, and the retro sharpens an anchor when the gap is 2 or more, or leans the same way
  three retros running.
- **Skills from other packs, in place.** Installed gstack, pstack and plugin skills are review
  candidates as they are; a same-named skill in `shipwise/skills/` overrides one
  (`shipwise override`), and only overrides are ever edited. `shipwise import` records a pack
  for teammates in `packs.json`, fetching GitHub packs to a gitignored cache.
- **Toyota principles, applied** ([principles.md](principles.md)): load paths with mandatory
  tests, the control ladder and three whys in the retro, small batches, and first-pass yield
  and escapes per task in the report.
- **A smaller user role.** A plan gate only for multi-phase work or real decisions; a retro with
  no questions and one approval list; commit on approval as a setting.
- **`shipwise upgrade`** replaces shipwise's own files while unedited, keeping the repo's.
- **Tasks archive themselves.** `shipwise tasks --tidy` (run by /shipwise)
  numbers new tasks and moves finished ones past the newest 3 into `archive/<n>-archive.md`.
- `shipwise report`: a static page with runs in progress, the five measures, quality over
  time, and per-dimension and per-skill tables.
- **Removed:** the bash workflow engine, the workflow editor and dashboard server, Docker
  mode, `sgb import` and the migration setup agent. They're on the `v0.2-workflow-engine` branch.

## Next

- **Use it for real.** Ship about five real tasks in this repo and one other, and score
  every run. The scores decide what comes next.
- **If runs stop early or skip stages,** add a thin `shipwise run` that chains `claude -p` steps
  in a fixed order and ends with `claude --resume` into the retro.
- **Skill and rubric evals:** branches with planted bugs, run against the review skills and
  the scorer after each edit, so recall and the self-score gap are measured on known cases
  as well as on live ones.
- **`shipwise uninstall`:** remove exactly what `init` added.
- **Claude Code plugin** as a second way in. The skills must stay in the repo's
  `.claude/skills/` so the retro can edit them, so the plugin would install them rather than
  serve them.

## Later

- Publish to npm with provenance, so `npx shipwise init` works and the wrapper pins
  a version.
- PR triggers: run the reviewers in CI on PR open and post their findings as a comment.
