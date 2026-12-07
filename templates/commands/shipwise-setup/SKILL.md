---
name: shipwise-setup
description: Tailor this repo's starter skills and default workflows from shipwise to this codebase after `shipwise init`, set the models workflows can use, or check them for drift later. Use when setting shipwise up (SETUP.md sends you here), or when asked to check the skills for drift.
---

# shipwise setup

`shipwise init` added to this repo:
- the `shipwise` skill, which runs a saved workflow when someone asks for one; the
  `shipwise-workflows` skill, which builds one from a description; and a section in the
  agent's instruction file (CLAUDE.md or AGENTS.md) that points to both
- starter skills in `.agents/skills/`, such as `shp-build`, `shp-commit-testing`, `shp-ui-review` and `shp-review-*`
- default workflows in `.shipwise/workflows/` (`build`, `feature`, `review`)

The workflows' agents follow those skills. Your job is to make the skills this repo's own:
specific to its architecture, data, UI and commands. Git is the safety net. The user reviews
the diff, so never commit.

## Rules

- **Keep the user's content.** Don't reword, reorder or delete existing rules, skills or docs.
  Editing or moving anything that existed before init needs the user's yes.
- **One home per rule.** CLAUDE.md holds what all work needs, and every workflow agent loads it.
  A skill holds only what its step needs, and *points to* CLAUDE.md rather than copying from it.
- **Specific beats complete.** Follow `.agents/skills/shipwise/skill-writing.md`. Every check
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

   Don't ask what the person should always review or be asked about: the workflows' gates and
   the skills decide that, and the person shapes them later.
3. **Set the models.** In `.shipwise/config.json`, set `"models"` to the models you
   can start a separate agent with, by the names your harness takes (Claude Code: `opus`,
   `sonnet`, `haiku`), keeping the file's other settings. Workflow nodes can name only these,
   and the editor offers only these. Leave a list that's already there unless asked.
4. **Fill in the skills.** For each starter skill shipwise added, fill in its "This repo" lines
   and delete its "Starting point" line:
   - `shp-commit-testing`: the real check commands, fastest first
   - `shp-ui-review`: how to run the app, and the reference screens
   - `shp-review-architecture`: the real module map
   - `shp-review-data` and `shp-review-frontend`: the real conventions
   Delete skills for areas the repo doesn't have, after checking that no workflow names them:
   `grep -l '"<name>"' .shipwise/workflows/*.json`.
5. **Check the workflows** with `npx -y github:bantonlab/shipwise check`. If you deleted a skill a
   default workflow uses, take it out of that workflow: remove its name from the node's
   `"skills"` list (or the node's `"skill"` line, in older workflows), or the reviewer from a
   parallel node's `agents`. Change nothing else in the workflow
   files; the user shapes them on the canvas (`npx github:bantonlab/shipwise`).
6. **Finish** in at most five lines:
   - what you filled in
   - what you deleted
   - anything you couldn't place
   - next steps: review the diff, commit it, then try "run build on <a small task>"

## Rerunning

Look for drift:
- skills that name paths or commands that no longer exist
- new areas no review skill covers
- a CLAUDE.md that's grown past about 150 lines

Propose fixes and ask once, as above.
