# shipwise

Workflows for Claude Code that you draw on a canvas and run on a task, with your reviews
built in, and the skills they use, all kept in the repo they're for.

- **Draw workflows** on a canvas of agents, parallel reviewers, commands and your reviews,
  joined by transitions such as pass, fail, approved and changes.
- **Choose each agent's context:** continue an earlier agent with everything it knows, start
  fresh, or start fresh with a handoff such as "look at the commit just made: `{{commit.commit}}`".
- **Run them on a task in Claude Code:** `/shipwise build add a dark mode toggle`. Your Claude
  Code session conducts the run, and asks you at each review.
- **Follow runs and sessions** on the same page: where each run is, what every step returned,
  and a `claude --resume` command for each session.
- **Everything is in the repo:** workflows in `.claude/shipwise/workflows/`, skills in
  `.claude/skills/`. Teammates get the same ones, and they're reviewed like code. Run records
  stay local (`.claude/shipwise/runs/` is gitignored).

## Quick start

From the root of your repo:

```bash
npx github:bantonlab/shipwise
```

The first time, this sets the repo up. Every time, it opens the page (on `127.0.0.1`, behind a
one-time link). Then, in Claude Code:

```
/shipwise-setup                          # tailor the starter skills to this repo (once)
/shipwise build add a footer             # run a workflow on a task
```

Commit `.claude/` so teammates get the same workflows and skills. It needs Node 20 or later
and git.

### What it adds

| Path | What it is |
|---|---|
| `.claude/skills/shipwise/` | The `/shipwise` command, which runs a workflow on a task |
| `.claude/skills/shipwise-setup/` | `/shipwise-setup`, which tailors the starter skills to your repo |
| `.claude/skills/<name>/` | Starter skills: `build`, `plan`, `commit-testing`, `ui-review`, `review-*`, `test-writing`, `commit` |
| `.claude/shipwise/workflows/` | Default workflows: `build`, `feature`, `review` |
| `.gitignore` | A line for `/.claude/shipwise/runs/` |

Skills and workflows your repo already has are kept. Each run updates only shipwise's own
commands, so `/shipwise` stays in step with the version you run. `npx github:bantonlab/shipwise init`
does the setup alone, without opening the page.

### In a container

The page also runs in Docker, if you'd rather not run it on Node:

```bash
npx github:bantonlab/shipwise --docker
```

This builds the image and runs it with the repo mounted read-only, except the workflow folders,
plus read-only mounts of your Claude folder's `projects/`, `skills/` and `plugins/cache/` (not
your login).

Without Node at all, use the published image. Set the repo up, then open the page:

```bash
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:$PWD" -w "$PWD" ghcr.io/bantonlab/shipwise init
docker run --rm -it -p 127.0.0.1:4317:4317 --user "$(id -u):$(id -g)" -v "$PWD:$PWD" -w "$PWD" \
  ghcr.io/bantonlab/shipwise
```

- `-v "$PWD:$PWD" -w "$PWD"` mounts the repo at its own path, so paths and resume commands
  match your machine.
- `--user` makes the files it writes yours. Leave it out with Docker Desktop on macOS or
  Windows.
- To see sessions and your installed skills, add read-only mounts of those folders, only the
  ones that exist (Docker creates a missing one, owned by root):
  `-v "$HOME/.claude/projects:/claude/projects:ro"`, `-v "$HOME/.claude/skills:/claude/skills:ro"`,
  `-v "$HOME/.claude/plugins/cache:/claude/plugins/cache:ro"`.

`init` run from the image also writes `.claude/shipwise/cli`, a `docker run` line that
`/shipwise` uses instead of npx, so Claude Code needs Docker but not Node.

## Run a workflow on a task

```
/shipwise <workflow> [key=value ...] <task>
```

The task is the seed prompt: every agent gets it, and every prompt can use it as `{{task}}`. It
can be plain words or a file; `/shipwise` reads a file and passes its full text.

```
/shipwise                                  # list the workflows
/shipwise build add a dark mode toggle to settings
/shipwise feature docs/tasks/0-tasks.md task 8
/shipwise review base=release the new billing page
/shipwise 20261123-101500-build-3f9c       # pick up a run where it stopped
```

How a run works:

1. `shipwise start` checks the workflow, records the run, and says what to do first.
2. Your Claude Code session does it, using the tool that fits:
   - an agent node that starts fresh: a new subagent
   - an agent node that continues an earlier one: `SendMessage` to that same agent
   - a parallel node: a Claude Code workflow script, so the reviewers and skeptics run at once
   - a command: Bash
   - your review: a question in the chat, with a recap of the run
3. `shipwise next` records the result, follows the matching transition, and says what to do
   next. The order is decided by the workflow, not by the model.

Transitions can have a limit. A loop that runs past it, such as a fourth round of changes,
stops the run as stuck, and Claude Code asks you where to go.

## The default workflows

| Workflow | What it does |
|---|---|
| `build` | Implement (following CLAUDE.md and the repo's skills), commit-testing, then ui-review with a handoff naming the commit. Then your review: approve and it runs commit-testing again; ask for changes and the implementer continues with your feedback. |
| `feature` | For bigger work. A plan you approve, then the planner implements it. Commit-testing, one fresh reviewer per review skill with three skeptics per finding, and fixes by the implementer. Then ui-review and your review, as in `build`. |
| `review` | Review a branch with one reviewer per review skill, keep only findings that survive skeptics, and report. Changes nothing. |

Open them on the canvas to change their steps, prompts, skills or limits, or copy one as a
starting point.

## The page

`npx github:bantonlab/shipwise` opens it. It has three tabs, in light or dark (it follows your system; the button at
the top right switches):

- **Workflows:** the repo's workflows on a canvas.
  - Drag a node kind from the palette onto the canvas, and drag from a node's bottom handle to
    another node to connect them. Select a node or transition to edit it on the right.
  - **Agent nodes** have a context (Fresh, Handoff or Continue), a skill, a prompt, an optional
    yes/no question that picks the pass or fail transition, output fields later nodes can use,
    and a model and effort.
  - **Placeholders:** texts take `{{task}}`, `{{args.name}}`, and `{{node}}` or
    `{{node.field}}` for an earlier node's output. While a text box has focus, the ones it can
    use show under it.
  - Problems show as you edit. A workflow saves with problems, as a draft, but won't run until
    they're fixed.
  - Plain Claude Code workflow scripts in `.claude/workflows/` are listed too, and open as code.
- **Runs:** each `/shipwise` run, with its workflow lit up by where the run has been, each
  step's output, and a resume command for the session conducting it. Claude Code's own workflow
  runs are listed below.
- **Sessions:** this repo's Claude Code sessions, the active ones first, each with its resume
  command.

The page is read-only for runs: approvals happen in Claude Code, not on the page.

It answers only on `127.0.0.1`, to requests carrying the one-time link's token, and writes
only workflow files. It holds no Claude login and runs no agents.

## Skills from gstack, pstack and elsewhere

The skill picker lists the repo's skills and the ones installed on your machine: your personal
skills (`~/.claude/skills/`, where gstack links its skills) and installed plugins' skills
(`pstack:deslop`). In a container, they're listed when those folders are mounted (see Quick start).

An agent follows the repo's copy of a skill when there is one
(`.claude/skills/<name>/SKILL.md`). Otherwise it loads the skill by name with the Skill tool.
An installed skill works only for people who have it installed, and a skill marked
`disable-model-invocation` (such as pstack's `poteto-mode`) can't be loaded by an agent at all.
To give teammates the same skills, or to change one for this repo, import it:

```bash
npx github:bantonlab/shipwise skills                  # the repo's skills, and the packs installed here
npx github:bantonlab/shipwise import gstack           # an installed pack (~/.claude/skills or a plugin)
npx github:bantonlab/shipwise import pstack:ship      # one skill from a pack
npx github:bantonlab/shipwise import owner/repo --only review,qa
npx github:bantonlab/shipwise import ./path/to/skills
```

`import` copies instruction files only (`.md`, `.txt`). It never copies scripts or binaries,
and it never follows a link out of the skill. Skills the repo already has are kept unless you
pass `--force`. The repo's copy then wins over the installed one. Tailor it to the repo
in place.

## Commands

Run them as `npx github:bantonlab/shipwise <command>`, or `node bin/shipwise.js <command>` from
a checkout.

| Command | What it does |
|---|---|
| `shipwise` | Set the repo up the first time, then open the page (`--port n`, `--no-open`, `--docker`) |
| `shipwise init` | Add the commands, starter skills and default workflows |
| `shipwise ui` | Open the page, without setting anything up |
| `shipwise list` | List the workflows |
| `shipwise check [name]` | Check workflows; exits 1 on errors |
| `shipwise start <workflow> [--arg k=v] < task` | Start a run on the task from standard input (used by `/shipwise`) |
| `shipwise next <run> --node <id> …` | Record a node's result (used by `/shipwise`) |
| `shipwise status [run]` | Recent runs, or one run's next step |
| `shipwise goto <run> <node>` / `stop <run>` | Send a stuck run to a node, or stop it |
| `shipwise import <ref> [--only a,b] [--force]` | Copy skills into `.claude/skills/` |
| `shipwise skills` | List the repo's skills and the packs installed on this machine |

## Layout

```
bin/shipwise.js      the CLI (Node built-ins only)
lib/flow.js          the workflow format, its checks and its placeholders
lib/engine.js        runs: start, record a result, choose the next node, write parallel scripts
lib/sessions.js      the repo's Claude Code sessions
lib/runs.js          Claude Code's own workflow run records
lib/workflows.js     plain .claude/workflows/*.js scripts
lib/skills.js        the repo's skills, installed packs, and importing
lib/ui.js            the local server
ui/src/              the page: React, React Flow and Tailwind
ui/dist/             the built page, committed so installing needs no build
templates/           the commands, starter skills and default workflows
Dockerfile           the image: the page and the CLI
Makefile             commands for working on shipwise
test/                node:test
```

## Developing

```bash
npm install
npm run check        # typecheck (tsc over JSDoc), the JSDoc check, and tests
npm run build:ui     # rebuild ui/dist/ after changing ui/src/
```

The Makefile has the same, plus the image (`make help` lists the targets). `REPO` is the
repo to try it on, this one by default:

```bash
make check                             # npm run check
make build                             # rebuild ui/dist/ (commit it; CI checks it matches)
make image                             # build the image as shipwise:dev
make run REPO=~/code/my-app            # run shipwise:dev on that repo, as the Install command does
make run-init REPO=~/code/my-app       # run the dev image's init there
make local REPO=~/code/my-app          # run this checkout there, as npx would
```

Pushing to `main` publishes `ghcr.io/bantonlab/shipwise:latest`, and a `v*` tag publishes
that version (`.github/workflows/image.yml`).

The code is plain modern JavaScript with JSDoc types, checked by TypeScript in strict mode.
[docs/code-style.md](docs/code-style.md) has the conventions. To try a checkout in another
repo, run `node <checkout>/bin/shipwise.js init` there.
