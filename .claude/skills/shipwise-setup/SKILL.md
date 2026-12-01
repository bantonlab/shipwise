---
name: shipwise-setup
description: Tailor this repo's starter skills and default workflows from shipwise to this codebase after `shipwise init`, or check them for drift later. Use when the user says /shipwise-setup.
disable-model-invocation: true
---

# shipwise setup

`shipwise init` added to this repo:
- the `/shipwise` command, which runs a saved workflow
- starter skills in `.claude/skills/`, such as `shp-build`, `shp-commit-testing`, `shp-ui-review` and `shp-review-*`
- default workflows in `.claude/shipwise/workflows/` (`build`, `feature`, `review`)

The workflows' agents follow those skills. Your job is to make the skills this repo's own:
specific to its architecture, data, UI and commands. Git is the safety net. The user reviews
the diff, so never commit.

## Rules

- **Keep the user's content.** Don't reword, reorder or delete existing rules, skills or docs.
  Editing or moving anything that existed before init needs the user's yes.
- **One home per rule.** CLAUDE.md holds what all work needs, and every workflow agent loads it.
  A skill holds only what its step needs, and *points to* CLAUDE.md rather than copying from it.
- **Specific beats complete.** Follow `.claude/skills/shipwise/skill-writing.md`. Every check
  names real paths, helpers, components, tables or commands. Keep a generic check only if this
  repo has a history of getting it wrong.

## Steps

1. **Study the repo (read-only).** Find:
   - the stack, layout and module boundaries
   - the data layer, if any
   - the UI layer and how to run it locally
   - the test, lint and typecheck commands
   - the existing instruction files and skills
   - `git log` for the areas that change most and the fixes that keep recurring
2. **Ask once** (with AskUserQuestion if it's available), only what the repo can't tell you,
   each with your best guess:
   - how to run the app and sign in, for `shp-ui-review`
   - the commit message format, if `git log` doesn't make it obvious
   - the areas that always deserve a person's look
3. **Fill in the skills.** For each starter skill shipwise added, fill in its "This repo" lines
   and delete its "Starting point" line:
   - `shp-commit-testing`: the real check commands, fastest first
   - `shp-ui-review`: how to run the app, and the reference screens
   - `shp-review-architecture`: the real module map
   - `shp-review-data` and `shp-review-frontend`: the real conventions
   Delete skills for areas the repo doesn't have, after checking that no workflow names them:
   `grep -l '"<name>"' .claude/shipwise/workflows/*.json`.
4. **Check the workflows.** Run `npx -y github:bantonlab/shipwise#0eef256d584cbf7f467e16a273c4b7f792d5522c check`. If you deleted a skill a
   default workflow uses, take it out of that workflow: remove its name from the node's
   `"skills"` list (or the node's `"skill"` line, in older workflows), or the reviewer from a
   parallel node's `agents`. Change nothing else in the workflow
   files; the user shapes them on the canvas (`npx github:bantonlab/shipwise`).
5. **Finish** in at most five lines:
   - what you filled in
   - what you deleted
   - anything you couldn't place
   - next steps: review the diff, commit it, then try `/shipwise build <a small task>`

## Rerunning

Look for drift:
- skills that name paths or commands that no longer exist
- new areas no review skill covers
- a CLAUDE.md that's grown past about 150 lines

Propose fixes and ask once, as above.
