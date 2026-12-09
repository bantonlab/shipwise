# Installing and upgrading

[← README](../README.md)

## Set up

In your repo, paste this to your coding agent:

```
Check out a new branch called "shipwise", then set up shipwise in this repo: follow https://github.com/bantonlab/shipwise/blob/main/SETUP.md
```

It runs `npx -y github:bantonlab/shipwise init`, sets the models your agent can use, and
tailors the starter skills to your repo, asking you once for what it can't tell, then opens
the editor in your browser. Setup needs
Node 20 or later and git.

To set up without an agent, run `npx github:bantonlab/shipwise init` from the repo's root. It
does the setup alone, without tailoring the skills or opening the editor. Add
`--instructions AGENTS.md` if your agent reads `AGENTS.md` rather than `CLAUDE.md`.

Commit what setup adds, so teammates get the same workflows, skills and task history.

## What it adds

| Path | What it is |
|---|---|
| `.agents/skills/shipwise/` | The `shipwise` skill: how the agent runs a workflow on a task, keeps its record, and writes the task's result |
| `.agents/skills/shipwise-workflows/` | The `shipwise-workflows` skill: how the agent builds a workflow from your description, and checks it |
| `.agents/skills/shipwise-setup/` | `shipwise-setup`, which sets the models and tailors the starter skills to your repo (setup runs it; ask your agent to rerun it to check for drift) |
| `.agents/skills/shp-<name>/` | Starter skills, prefixed so they don't clash with yours: `shp-build`, `shp-plan`, `shp-commit-testing`, `shp-ui-review`, `shp-review-*`, `shp-test-writing`, `shp-commit` |
| `.shipwise/workflows/` | Default workflows: `build`, `feature`, `review` |
| `.shipwise/config.json` | Settings for tasks and the retro, and the models workflow steps can use |
| `CLAUDE.md` or `AGENTS.md` | A short shipwise section, so your agent uses the skills when you ask to run or build a workflow, in any words. In the file your agent reads (`init --instructions <file>`); without that, in each one the repo has, else a new `CLAUDE.md` |
| `.shipwise/installed.json` | What shipwise has added, so a starter skill or workflow you delete stays deleted |
| `tasks/<you>/tasks.md` | Your task list, with a sample task (`shp-tasks/` if the repo has a `tasks/` of its own). A teammate's starts empty |
| `.claude/skills/<name>` | On Linux and macOS, when the repo has a `CLAUDE.md`: a link to each skill in `.agents/skills/`, since Claude Code only looks in `.claude/skills/`. Optional; on Windows, or without links, the instruction-file section points every agent at `.agents/skills/` |
| `.gitignore` | A line for `/.shipwise/runs/`, where run records go (and in `.dockerignore`, if the repo has one) |

It's safe to run again. Skills and workflows your repo already has are kept, and a starter
skill or workflow you delete stays deleted (`init --restore` puts it back).

## Teammates

A teammate needs nothing installed: the skill and workflows come with the repo. Their task
list starts the first time they run setup or ask for a workflow.

## Upgrading

Setup never changes shipwise's own skills or its instruction-file section once they're there,
so a repo keeps the instructions it was set up with. `npx github:bantonlab/shipwise upgrade`
replaces them with the latest, and adds new starter skills and workflows. Review the diff and
commit it.
