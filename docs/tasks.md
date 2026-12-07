# Tasks and the retro

[← README](../README.md)

## Your task list

Each person has a task list, `tasks/<you>/tasks.md`, newest first (`tasks/README.md` has the
format). Teammates each get their own folder, named from `git config user.name`.

Run any task by number or by describing it: `run build on task 4`, or
`run build on add a dark mode toggle`, which adds it to your list first.

## When a run finishes

1. **Retro.** Your agent proposes edits to the repo's skills, tests and instruction file from what
   the run showed: the changes you asked for at your reviews, rules you stated, findings that
   were fixed, and findings the skeptics rejected. You approve the list once.
2. **Result.** A `Result:` line goes under the task, finished tasks past your newest 3 move to
   `archive/`, and the task list is committed together with the retro's edits.

## Settings

Both are on by default. Turn them off in `.shipwise/config.json`:

```json
{ "tasks": { "dir": "tasks", "commit": true, "keep": 3, "archiveSize": 20 }, "retro": true }
```

`"commit": false` keeps tasks local (gitignored); `"tasks": false` turns the task list off;
`"retro": false` skips the retro.
