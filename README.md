# shipwise

Workflows for Claude Code that you draw on a canvas and run on your tasks, with skills that
learn your repo.

## The five shipwise principles

1. **You design the workflow; Claude Code follows it.** On a canvas, choose the skill or
   command for each step, loops such as "review and fix until it's clean, up to four times",
   and the exact points where you review. Between them, the run carries on by itself.
2. **The repo is the memory.** Tasks and their results, workflows and skills are files
   committed with the code, so the whole team shares them and reviews them like code.
3. **Every task is a file.** Write your tasks down in your task list, then run any of them
   from Claude Code with whichever workflow fits: "run build on task 4".
4. **Skills belong to the repo.** Agents do their best work with a small, precise context, so
   each step follows skills written for this codebase: its architecture, its commands and its
   conventions, not generic advice.
5. **Feedback makes the skills bette over time.** Trust in an agent is built on feedback. After each
   run, your feedback and the reviews' findings become proposed edits to the repo's skills, so
   over time the agents get it right more often and you need to step in less and less.

## How it's different

**From Claude Code on its own:**

- **The order is written down.** Left to itself, the model decides when to test, review or
  stop, and can skip a step. A shipwise run follows the workflow you drew, node by node, and
  keeps a record of where it is.
- **Reviews start fresh.** A review late in a long session judges the work with the same
  context that wrote it. shipwise reviewers see only the task and the code.
- **Lessons last.** What you correct in a chat is gone next session. shipwise writes it into
  the repo's skills, for every teammate.
- **Tasks are on record.** Each task, and what was done and why, is committed next to the
  code instead of buried in a chat history.

**From other approaches:**

- **Agent frameworks** run outside Claude Code, with their own API keys and pipelines written
  in code. shipwise runs inside your own Claude Code session, with your plan and tools, and its
  workflows are drawn, not programmed. There's no service to run and nothing to install: a
  workflow is a JSON file, and a skill tells Claude how to run it.
- **Skill packs** such as gstack and pstack give you good general skills. shipwise gives
  skills an order, keeps copies in the repo and improves them there. Use both: any step can
  use any skill, and `npx github:bantonlab/shipwise import gstack` copies a pack's skills into
  the repo.

## Quick start

In your repo, paste this to your coding agent (Claude Code, Antigravity, Codex, Cursor…):

```
Set up shipwise in this repo: follow https://github.com/bantonlab/shipwise/blob/main/SETUP.md
```

It runs `npx -y github:bantonlab/shipwise init`, sets the models your agent can use, and
tailors the starter skills to your repo, asking you once for what it can't tell. Then ask for
things in your own words:

```
run build on add a footer                  # run a workflow on a task
run build on task 4                        # Task 4 in your task list
create a workflow that plans, builds, then loops on review until it passes
```

To see the workflows drawn, and their runs: `npx github:bantonlab/shipwise` opens the editor
in your browser (on `127.0.0.1`, behind a one-time link), where you can also make small edits.

Commit what setup adds so teammates get the same workflows, skills and task history. Setting
up needs Node 20 or later and git; running a workflow needs only your agent.

### What it adds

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
`npx github:bantonlab/shipwise init` does the setup alone, without opening the editor.

A teammate needs nothing installed: the skill and workflows come with the repo. Their task
list starts the first time they run setup or ask for a workflow.

### Upgrading

Setup never changes shipwise's own skills or its instruction-file section once they're there, so a
repo keeps the instructions it was set up with. `npx github:bantonlab/shipwise upgrade`
replaces them with the latest, and adds new starter skills and workflows. Review the diff and
commit it.

## Run a workflow on a task

Ask your agent in your own words. The task is the seed prompt: every agent gets it, and every
prompt can use it as `{{task}}`.

```
what workflows are there?
run build on add a dark mode toggle         # adds it to your task list, then runs it
run build on task 4                         # Task 4 from your task list
run build                                   # your newest unfinished task
run feature on docs/tasks/0-tasks.md task 8
run review base=release on the new billing page
continue the last run                       # pick up a run where it stopped
```

How a run works: Claude reads the workflow and conducts it node by node, following the
`shipwise` skill:

- an agent node that starts fresh: a new subagent, with a prompt built the same way each time
- an agent node that continues an earlier one: `SendMessage` to that same agent
- a parallel node: several subagents at once, then skeptics that vote on each finding
- a command: Bash
- your review: a question in the chat, with a recap of the run

After each step it records the result in `.shipwise/runs/<id>/run.json` and takes the
transition that matches it. Transitions can have a limit. A loop that runs past it, such as a
fourth round of changes, stops the run as stuck, and Claude asks you where to go. The record
is also what lets a later session continue a run, and what the editor shows.

## Build a workflow

Describe it to your agent:

```
create a workflow that starts with a task, implements it, runs the tests, fixes and tests
again up to three times when they fail, then asks me to review
```

It follows the `shipwise-workflows` skill: it writes `.shipwise/workflows/<name>.json`,
reusing the repo's skills for its steps, runs `npx -y github:bantonlab/shipwise check <name>`
and fixes what that finds, then tells you the steps, the loops and where you review. Open the
editor to see it drawn and make small changes.

Steps can name a model only from `models` in `.shipwise/config.json`, which setup
fills with the models your agent offers. The editor offers those, and `check` warns about a
step naming any other.

## Tasks and the retro

Each person has a task list, `tasks/<you>/tasks.md`, newest first (`tasks/README.md` has the
format). Teammates each get their own folder, named from `git config user.name`.

When a run finishes:

1. **Retro.** Claude Code proposes edits to the repo's skills, tests and CLAUDE.md from what the
   run showed: the changes you asked for at your reviews, rules you stated, findings that were
   fixed, and findings the skeptics rejected. You approve the list once.
2. **Result.** A `Result:` line goes under the task, finished tasks past your newest 3 move to
   `archive/`, and the task list is committed together with the retro's edits.

Both are on by default. Turn them off in `.shipwise/config.json`:

```json
{ "tasks": { "dir": "tasks", "commit": true, "keep": 3, "archiveSize": 20 }, "retro": true }
```

`"commit": false` keeps tasks local (gitignored); `"tasks": false` turns the task list off;
`"retro": false` skips the retro.

## The default workflows

| Workflow | What it does |
|---|---|
| `build` | Implement (following CLAUDE.md and the repo's skills), commit-testing, then ui-review with a handoff naming the commit. Then your review: approve and it runs commit-testing again; ask for changes and the implementer continues with your feedback. |
| `feature` | For bigger work. A plan you approve, then the planner implements it. Commit-testing, one fresh reviewer per review skill with three skeptics per finding, and fixes by the implementer. Then ui-review and your review, as in `build`. |
| `review` | Review a branch with one reviewer per review skill, keep only findings that survive skeptics, and report. Changes nothing. |

Open them on the canvas to change their steps, prompts, skills or limits, or copy one as a
starting point.

## The workflow editor

`npx github:bantonlab/shipwise` opens it. It has three tabs, in light or dark (it follows your
system; the button at the top right switches):

- **Workflows:** the repo's workflows on a canvas.
  - Drag a node kind from the palette onto the canvas, and drag from a node's bottom handle to
    another node to connect them. Select a node or transition to edit it on the right.
  - **Agent nodes** have a context (Fresh, Handoff or Continue), a skill, a prompt, an optional
    yes/no question that picks the pass or fail transition, output fields later nodes can use,
    and a model (from the repo's `models`) and effort.
  - **Placeholders:** texts take `{{task}}`, `{{args.name}}`, and `{{node}}` or
    `{{node.field}}` for an earlier node's output. While a text box has focus, the ones it can
    use show under it.
  - Problems show as you edit. A workflow saves with problems, as a draft, but won't run until
    they're fixed.
  - Plain Claude Code workflow scripts in `.claude/workflows/` are listed too, and open as code.
- **Runs:** each workflow run, with its workflow lit up by where the run has been, each
  step's output, and a resume command for the session conducting it. Claude Code's own workflow
  runs are listed below.
- **Sessions:** this repo's Claude Code sessions, the active ones first, each with its resume
  command.

Runs are read-only here: approvals happen in Claude Code.

It answers only on `127.0.0.1`, to requests carrying the one-time link's token, and writes
only workflow files. It holds no Claude login and runs no agents.

## Skills from gstack, pstack and elsewhere

The skill picker lists the repo's skills and the ones installed on your machine: your personal
skills (`~/.claude/skills/`, where gstack links its skills) and installed plugins' skills
(`pstack:deslop`).

An agent follows the repo's copy of a skill when there is one
(`.agents/skills/<name>/SKILL.md`). Otherwise it loads the skill by name with the Skill tool.
An installed skill works only for people who have it installed, and a skill marked
`disable-model-invocation` (such as pstack's `poteto-mode`) can't be loaded by an agent at all.
To give teammates the same skills, or to change one for this repo, import it:

```bash
npx github:bantonlab/shipwise import gstack           # an installed pack
npx github:bantonlab/shipwise import pstack:ship      # one skill from a pack
```

It also takes a GitHub repo (`owner/repo`, with `--only a,b`) or a folder.

`import` copies instruction files only (`.md`, `.txt`). It never copies scripts or binaries,
and it never follows a link out of the skill. Skills the repo already has are kept unless you
pass `--force`. The repo's copy then wins over the installed one. Tailor it to the repo
in place.

## Reference

You rarely need these: `npx github:bantonlab/shipwise` and asking Claude cover the everyday
work. Run them as `npx github:bantonlab/shipwise <command>`.

| Command | What it does |
|---|---|
| (none) | Set the repo up the first time, then open the editor (`--port n`, `--no-open`) |
| `init` | Set the repo up without opening the editor. `--instructions <file>` names the instruction file your agent reads; `--restore` puts back deleted starter skills and workflows; `--reset <name>` replaces one with the starter copy |
| `upgrade` | Replace shipwise's own skills and CLAUDE.md section with the latest (see [Upgrading](#upgrading)) |
| `ui` | Open the editor without setting anything up |
| `list` / `check [name]` | List the workflows / check them (exits 1 on errors); agents run `check` after building one |
| `skills` / `import <ref>` | List skills and installed packs / copy skills into the repo |

## Layout

```
bin/shipwise.js      setup, upgrade, the editor and importing skills (Node built-ins only)
lib/flow.js          the workflow format, its checks, and reading and saving workflows
lib/records.js       the run records Claude writes, read for the editor
lib/config.js        .shipwise/config.json, and each person's task folder name
lib/sessions.js      the repo's Claude Code sessions
lib/runs.js          Claude Code's own workflow run records
lib/workflows.js     plain .claude/workflows/*.js scripts
lib/skills.js        the repo's skills, installed packs, and importing
lib/ui.js            the local server
ui/src/              the page: React, React Flow and Tailwind
ui/dist/             the built page, committed so installing needs no build
templates/           the shipwise skill, CLAUDE.md section, starter skills and default workflows
Makefile             commands for working on shipwise
test/                node:test
```

## Developing

```bash
npm install
npm run check                    # typecheck (tsc over JSDoc), the JSDoc check, and tests
npm run dev                      # the editor with hot reload (127.0.0.1:5173), on this repo
npm run dev -- ~/code/my-app     # the same, on another repo
npm run build:ui                 # rebuild ui/dist/ after changing ui/src/ (commit it)
```

`make help` lists the same as Makefile targets, plus `make local REPO=~/code/my-app`, which
runs this checkout on another repo as npx would.

The code is plain modern JavaScript with JSDoc types, checked by TypeScript in strict mode.
[docs/code-style.md](docs/code-style.md) has the conventions. To try a checkout in another
repo, run `node <checkout>/bin/shipwise.js init` there.
