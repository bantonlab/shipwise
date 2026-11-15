---
name: plan
description: Turn a task's spec.md into phased, checkable tasks in tasks.md before any code is written. Used by the Plan step; also useful by hand when starting a feature.
---

Starting point from sgb-orchestrator. Fill in "This repo" for this codebase, then delete this line.

- Read the spec's numbered requirements, then the code they touch. Find modules, helpers and patterns to reuse before planning anything new.
- Write the feature as 3–5 plain sentences first: who acts, what triggers it, what's checked, what undoes it. Plan exactly that; every extra path (background jobs, toggles, fallbacks) needs a stated need.
- Prefer an action the user triggers over automation that guesses.
- For user-facing work, name the person arriving, where they came from, and their single next action.
- Settle what the code can answer. Put what only a person can decide under "## Open questions"; if one blocks the plan, report blocked.
- Write tasks.md as phases (`## Phase 1` …) of `- [ ]` tasks. Keep the frontmatter.
- One task is one change a reviewer can check in one diff: name the files or modules and the requirement numbers.
- Each phase leaves the repo working. Data model changes and deploy-order steps get their own tasks.
- Tests only where they earn it (see the test-writing skill). Don't write code.

This repo
- Usual phase order: <e.g. migration → API → web>
- Tests live in <path> and run with <command>
