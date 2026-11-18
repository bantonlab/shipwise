<!-- shipwise:start (managed by shipwise: `shipwise upgrade` updates it but keeps the lines you fill in) -->
## shipwise
- Tasks live in `shipwise/tasks/<your git user name>/tasks.md`, newest first: a
  `## Task N: title` heading with `- [ ]` checkboxes. Longer specs go in `specs/` next to it,
  linked from the task.
- Earlier tasks record what was done and why: a `Result:` line under each finished task, in
  tasks.md for the newest three and in `archive/` after that. If related work was done before,
  follow the decisions they record unless the new task says otherwise.
- `/shipwise [N | "what to build"]` builds a task, reviews, tests and scores it with
  fresh-context agents, and hands off. When the user replies, its retro turns their feedback
  and the run's lessons into changes, tests and edits to this repo's skills (`shipwise/skills/`)
  and rubric (`shipwise/rubric.md`).
- Skills from gstack, pstack or other packs are used as they are, from where they're installed.
  Never edit them: `./shipwise/cli override <name>` copies one into `shipwise/skills/`, and the
  copy is what shipwise runs and edits from then on.
- Test command: <fill in with /shipwise-setup>
- Deployment: <fill in with /shipwise-setup: instances, shared state, environments>
- Load paths: <fill in with /shipwise-setup: the flows that must never break, as "flow: entry point → test">
<!-- shipwise:end -->
