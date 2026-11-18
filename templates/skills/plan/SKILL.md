---
name: plan
description: Turn a task and the specs it links into phased, checkable items in a plan file before any code is written. Used by /shipwise for tasks that need planning; also useful by hand when starting a feature.
---

Starting point from shipwise. Fill in "This repo" for this codebase, then delete this line.

- Read the spec's numbered requirements, then the code they touch. Find modules, helpers and patterns to reuse before planning anything new.
- Write the feature as 3–5 plain sentences first: who acts, what triggers it, what's checked, what undoes it. Plan exactly that; every extra path (background jobs, toggles, fallbacks) needs a stated need.
- Prefer an action the user triggers over automation that guesses.
- For user-facing work, name the person arriving, where they came from, and their single next action.
- Settle what the code can answer. Put what only a person can decide under "## Open questions"; if one blocks the plan, report blocked.
- Write the plan to the run's `plan.md` (or the file you were given), not tasks.md: `- [ ]` items, grouped under `### Phase 1` … when there are phases. tasks.md keeps only what people wrote and the final result.
- One item is one change a reviewer can check in one diff: name the files or modules and the requirement numbers.
- Each phase leaves the repo working. Data model changes and deploy-order steps get their own items.
- Tests only where they earn it (see the test-writing skill). Don't write code.

This repo
- Usual phase order: <e.g. migration → API → web>
- Tests live in <path> and run with <command>
