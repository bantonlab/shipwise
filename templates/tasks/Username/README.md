# Your task folder

`sgb init` names this folder after you: your git user name, lowercased with dashes, or
`username` if git has no name set. Set `SGB_USER` to choose another. Teammates each get
their own folder next to it.

```
tasks.md            your tasks, newest first: "## Task N: title" with "- [ ]" checkboxes
archive/            older tasks: 1-archive.md, then 2-archive.md …, newest first in each
specs/              longer specs the tasks link to: one file, or a folder per bigger feature
runs/task-N/        a run of Task N while it's going: state.json, factory.log, feedback.md,
                    logs/ (raw/ holds raw Claude output and is gitignored). Deleted when the
                    run finishes; the task's Result line says what was done.
```

- **Quickest: put checkboxes under `## Next`** at the top of `tasks.md`, then `sgb run`. They
  become a new numbered task (titled by the first one, or `## Next: title`), which runs, and
  `## Next` is left with a bare `- [ ]` for next time (an empty checkbox is ignored).
- **Or add a task section** at the top, above the others: `## Task: title` (or `## task-12`),
  with a `- [ ]` checkbox per subtask, or use `sgb new "<title>"`. The number is optional: leave
  it out and the next free one is added when it runs. Don't reuse a number. Start it with
  `sgb run <N>` (`sgb run` alone runs the newest).
- **Task 0 is a sample.** It never runs, and moves to the archive like any other task.
- **Keep tasks short** and link a spec for anything bigger: `Spec: specs/login-rate-limit.md`.
  Every step of the run reads the specs a task links.
- **The builder ticks the checkboxes** under the task as it works. When you request changes at a
  gate, your note is added under the task as a new checkbox, and the next step gets it too.
- **When the run finishes**, a `Result:` line right under the heading says what was done and why.
- **Only the newest 3 tasks stay in `tasks.md`.** `sgb new`, `sgb run` and `sgb archive` move
  the rest to the top of the newest archive file. Change the number with `tasks.keep` (and the
  archive file size with `tasks.archive_size`) in `sgb-orchestrator/config.json`.
- `workflows/` and `skills/` are reserved for your own workflows and skills.
