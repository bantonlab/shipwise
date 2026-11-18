# Your task folder

`shipwise init` names this folder after you: your git user name, lowercased with dashes, or
`username` if git has no name set. Set `SHIPWISE_USER` to choose another. Teammates each get
their own folder next to it.

```
tasks.md            your tasks, newest first: "## Task N: title" with "- [ ]" checkboxes
archive/            finished tasks past the newest 3: 1-archive.md, then 2-archive.md …,
                    newest first in each
specs/              longer specs the tasks link to: one file, or a folder per bigger feature
runs/task-N/        a /shipwise run while it's going: run.json, plan.md, notes.md, findings.md,
                    summary.md. The retro deletes it once the task's Result line is written.
```

- **Run a task:** `/shipwise 4` in Claude Code, `/shipwise` for the newest unfinished task, or
  `/shipwise "what to build"` to add the task and run it.
- **Add a task by hand** at the top, as `## Task: title` with `- [ ]` checkboxes. Leave the number
  out: `/shipwise` and `./shipwise/cli tasks --tidy` give it the next free one. Don't reuse a number.
- **Keep tasks short** and link a spec for anything bigger: `Spec: specs/login-rate-limit.md`.
- **When a run finishes,** the retro writes a `Result:` line under the heading: what was done
  and why, plus at most three decisions a later task needs. That's the task's lasting summary;
  the run folder is deleted.
- **Each extra stage is logged under its task.** When a review, the tests, the scorer or the
  retro finds something or changes code, `/shipwise` adds a `### Task N.1` entry (then N.2, …)
  below the checkboxes: what it found, what changed and why.
- **Old tasks archive themselves.** After each retro, finished tasks past the newest three move to
  the top of the newest archive file, and a new file starts every 20 tasks. Unfinished tasks
  always stay in tasks.md. Change both numbers in `shipwise/config.json`:
  `{"tasks": {"keep": 3, "archive_size": 20}}`.
- `./shipwise/cli tasks` lists your tasks (✓ finished) and warns about a number used twice.
