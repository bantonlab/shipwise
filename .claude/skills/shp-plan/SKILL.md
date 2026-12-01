---
name: shp-plan
description: Turn a task and the specs it links into phased, checkable items in a plan file before any code is written. Used by shipwise workflows (the plan step) and by hand when starting a feature.
---

- Read the spec's numbered requirements, then the code they touch. Find modules, helpers and patterns to reuse before planning anything new.
- Write the feature as 3–5 plain sentences first: who acts, what triggers it, what's checked, what undoes it. Plan exactly that; every extra path (background jobs, toggles, fallbacks) needs a stated need.
- Prefer an action the user triggers over automation that guesses.
- For user-facing work, name the person arriving, where they came from, and their single next action.
- Settle what the code can answer. Put what only a person can decide under "## Open questions"; if one blocks the plan, report blocked.
- Write the plan where you were asked to (a file, or your reply), not into a task list: `- [ ]` items, grouped under `### Phase 1` … when there are phases.
- One item is one change a reviewer can check in one diff: name the files or modules and the requirement numbers.
- Each phase leaves the repo working. Data model changes and deploy-order steps get their own items.
- Tests only where they earn it (see the shp-test-writing skill). Don't write code.

This repo
- Usual phase order: `lib/` → `bin/shipwise.js` → `templates/` → `ui/src/` (then `npm run build:ui`) → README
- Tests live in `test/*.test.js` and run with `node --test test/<file>.test.js`; all of them with `npm test`
