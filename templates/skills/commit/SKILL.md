---
name: commit
description: Stage and commit the work for a task, with a message in this repo's format. Used by a Commit step, only in workflows that should commit.
---

Starting point from sgb-orchestrator. Fill in "This repo" for this codebase, then delete this line.

- Stage only the files this task changed (`git add <paths>`); check `git status` first and leave unrelated changes alone.
- Never stage secrets, local config, build output or sgb-orchestrator/tasks/*/runs/.
- One commit per task unless the task's phases are separate, reviewable changes.
- Subject: imperative, under 72 characters, says what changed for the user or the code. Body: why, briefly.
- Don't amend, rebase, push or skip hooks. If a hook fails, report blocked with its output.

This repo
- Message format: <e.g. "feat(web): …", ticket prefix>
