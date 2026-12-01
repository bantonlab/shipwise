---
name: shp-commit-testing
description: Make the work on this branch pass its checks, add the tests it needs, then commit it. Used by shipwise workflows after building and after review feedback, and by hand.
---

- Look at what's uncommitted (`git status`, `git diff HEAD`) and what the task asked for. If nothing is uncommitted, say so and stop.
- Run the checks: typecheck, lint, then the tests nearest the change, then the full suite if it's fast.
- Add the tests the change needs, following the shp-test-writing skill: few, from the task, able to fail for a reason someone would care about.
- Fix failures at their root cause, up to 5 rounds. When a test matches the task and the code doesn't, fix the code. Never skip, delete or weaken a test or a check to get past it.
- If it still fails after 5 rounds, don't commit: report what fails and what you tried.
- When everything passes, commit following the commit skill: stage only this work's files, a message in this repo's format.
- Report: the commands you ran and their result, the tests you added, the commit's hash and subject, and anything not verified.

This repo
- Checks, fastest first: `npx tsc -p jsconfig.json` and `npx tsc -p ui/jsconfig.json` (1s each), `npm run jsdoc`, then `node --test test/<nearest>.test.js`
- Full suite: `npm run check`, about 15 seconds; always run it before committing
- If `ui/src/` changed: `npm run build:ui`, and commit `ui/dist/` with the change
