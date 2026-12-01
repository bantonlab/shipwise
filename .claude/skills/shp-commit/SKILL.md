---
name: shp-commit
description: Stage and commit the work for a task, with a message in this repo's format. Use only when the user asks for a commit.
---

- Stage only the files this task changed (`git add <paths>`); check `git status` first and leave unrelated changes alone.
- Never stage secrets, local config or build output.
- One commit per task unless the task's phases are separate, reviewable changes.
- Subject: imperative, under 72 characters, says what changed for the user or the code. Body: why, briefly.
- Don't amend, rebase, push or skip hooks. If a hook fails, report blocked with its output.

This repo
- Message format: `Task <N>: <title>` when the work is a task from the task list, else a short imperative summary; then a blank line and a body saying why
- Commit `ui/dist/` together with the `ui/src/` change it was built from
