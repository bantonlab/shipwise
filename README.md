# sgb-orchestrator: Spec-Gated Build

**SGB (Spec-Gated Build)** is a spec-to-PR pipeline for Claude Code that works like a
peer-review team. Work starts from an approved spec, and moves forward only through gates.
You draw the workflow (steps, arrows, gates) in the dashboard's editor. A script runs it and
makes every decision, and each step runs as its own `claude -p` process:

- reviewers always start from a clean context
- the builder resumes one session throughout
- people decide only at the gates you put in the workflow

## Install into a repo

Run this from the root of your repo, on a new branch:

```bash
git checkout -b sgb-setup
npx github:bantonlab/sgb-orchestrator init
```

No global install is needed, and no tool code is added to your repo. `init` adds a small
`sgb-orchestrator/sgb` wrapper that runs the pinned version through `npx`, so teammates
use the same version with nothing to install:

```bash
./sgb-orchestrator/sgb new my-feature
./sgb-orchestrator/sgb run my-feature
```

To upgrade, change the version in `sgb-orchestrator/sgb` (and in `sgb.json`). To work on
sgb-orchestrator itself, clone this repo and set `SGB_HOME=/path/to/checkout`. The
wrapper then runs your local copy.

`init` scaffolds `sgb-orchestrator/`, then starts a Claude Code session that:

1. Inventories the repo: instruction files (CLAUDE.md, AGENTS.md, Cursor rules), Claude
   skills, commands and hooks, knowledge guides, task lists, specs and process docs.
2. Plans how to rearrange them so the existing agent process keeps working, with every
   piece of content mapped to a new home. It writes the plan to
   `sgb-orchestrator/setup/migration-plan.md`.
3. Asks you once: approve the plan, which instruction file is canonical, who owns
   existing tasks, and the deployment facts it couldn't find.
4. Applies the plan. It archives originals first, moves files with `git mv`, updates
   every reference to a moved path, writes the config, generates the shared review and
   stage skills, and adds the CLAUDE.md sections.
5. Verifies that nothing was lost, unit by unit against the archive, then runs `sgb doctor`.

You review the diff and commit. A fresh repo with no existing process takes the short
path: a few questions, then everything is created new.

## Requirements

Node 20+, bash 4+, git, jq, and the Claude Code CLI, signed in.

## Layout

```
engine/              everything that runs, Node built-ins only:
  sgb.js               the sgb command
  factory.sh           runs a task through its workflow
  schemas/             JSON schemas for every structured Claude reply
  workflow.js gates.js paths.js state.js runlock.js frontmatter.js launch.js
                       shared by the CLI and the dashboard
dashboard/           server.js (Node built-ins only), ui/ (React source), dist/ (built, committed)
templates/           everything copied into or used in a target repo: config, spec, tasks,
                     folder README, tasks/Username/ (your user folder), workflows/ (the
                     default workflow), skills/ (starter skills), docker/ (the Docker-mode
                     launcher and compose file)
setup/               instructions for the setup and import agents, and reference/ guides
test/                unit, API and end-to-end tests (node:test, with a fake claude)
docs/roadmap.md      what comes next
```

## Workflows

A workflow is the path a task takes from spec to PR: boxes (steps) joined by arrows. Each
arrow is labelled with an outcome of the step it leaves. Workflows are files in your repo,
`sgb-orchestrator/workflows/<name>.json`, with box positions kept separately in
`<name>.layout.json`. You edit them in the dashboard, and you can have as many as you like.
Without a `default.json` of your own, sgb uses its built-in default: spec approval, plan,
build, review, tests (with a fix loop), QA, then the suggestion loop.

| Step | What it does | Outcomes |
|---|---|---|
| Skill | One `claude -p` run with a skill from `.claude/skills/`, a prompt, or both. "Builder" steps resume one shared session; "fresh" steps start clean. | pass, fail (blocked) |
| Review | Review skills in parallel (picked by changed paths, or listed), an adjudicator, then the builder fixes, for up to N rounds | pass, fail (escalation, dispute or round cap) |
| Command | A shell command such as `{test_command}`; exit 0 is pass | pass, fail |
| Gate | Waits for a person: approve, or request changes | approved, changes |
| End | The run is done | |

If an outcome has no arrow, the run waits for a person there. An arrow can set `max`, the
number of times a run may take it, and every loop that doesn't pass through a gate needs one.
Prompts can use `{task}`, `{spec}`, `{tasks}`, `{last_log}`, `{last_review}` and
`{test_command}`.

```bash
sgb new my-feature --workflow quick-fix   # or set "workflow: quick-fix" in spec.md
sgb run my-feature                        # runs the workflow; waits at gates for you
sgb approve my-feature                    # or: sgb changes my-feature "what to change"
sgb workflows                             # list and check the workflows
```

`sgb run` stays running while it waits, so you can decide in another terminal or in the
dashboard and the run carries on. Several runs can go at once, one per task. Use
`--no-wait` to exit at the first wait instead (exit code 10); the next `sgb run` picks up
where it stopped.

## Dashboard

```bash
./sgb-orchestrator/sgb dashboard            # or: sgb dashboard [--port N] [--no-open]
```

The dashboard has two modes:

- **Workflow Setup**, a draw.io-style editor. Drag steps from the palette, and drag from
  the edge of one box onto another to add an arrow. Select a box or arrow to edit it in
  the side panel: skill, prompt, session, command, gate file and values, outcome, and loop
  limit. The editor checks the workflow as you go (start step, outcomes, loops without a
  limit, unreachable steps, unknown skills) and won't save a broken one. You can create,
  duplicate and delete workflows.
- **Active Runs**, every task and where it is in its workflow, drawn on the same diagram:
  the steps it has done, the arrows it took, and the step it's on. A step that waits on you
  pulses. Click it, or use the side panel, to approve or request changes, and a waiting run
  carries on straight away. The run's `factory.log` updates live.

The dashboard reads the files on every request and watches them, so edits you make by hand
and runs in your terminal show up as they happen. It writes only workflow files (through
the editor) and gate decisions (the same code as `sgb approve` and `sgb changes`).

**Security.** The server binds to `127.0.0.1` only and rejects other `Host` headers. The
URL it prints carries a random token, which the browser exchanges for an HttpOnly,
SameSite=Strict cookie, and every request needs that cookie. Requests that change anything
must come from the dashboard's own origin with a JSON body. Writes are allowed only inside
`sgb-orchestrator/workflows/` and `sgb-orchestrator/tasks/`, with symlinks resolved first.

## Docker: nothing to install but Docker

If you'd rather not install Node or keep a `node_modules` around, use Docker mode. The
dashboard and the sgb CLI run in a small image (about 180 MB). Runs happen on your machine,
so every `claude -p` uses your own Claude Code as you've set it up: your login, skills,
plugins, MCP servers and browser. The image holds no Claude login and no API key.

From the root of your repo, on a new branch:

```bash
docker run --rm -it --user "$(id -u):$(id -g)" -v "$PWD:/work" \
  ghcr.io/bantonlab/sgb-orchestrator:0.1.0 init --docker
./sgb-orchestrator/sgb doctor    # checks Docker, bash 4+, git, jq and claude on this machine
./sgb-orchestrator/sgb setup     # the setup agent, with your local claude
./sgb-orchestrator/sgb up        # start the dashboard in the background and open it
```

`init --docker` writes two files you commit: `sgb-orchestrator/sgb`, a bash launcher, and
`sgb-orchestrator/compose.yaml`. On a repo that already uses sgb, the same command just
replaces the npx wrapper with the launcher.

- **`sgb up` / `sgb down`** start and stop the dashboard container, published on
  `http://127.0.0.1:4317` only (set `SGB_PORT` to change the port). `sgb open` opens it
  again.
- **`sgb run <task>`** runs the engine in your terminal.
- **Every other command** (`new`, `status`, `approve`, `changes`, `workflows`) runs in a
  throwaway container with no network.
- **`setup` and `import`** start the agent with your own `claude`.

The launcher copies the engine out of the image into the gitignored
`sgb-orchestrator/local/`, so the engine always matches the dashboard. The dashboard
container is read-only and drops all Linux capabilities.

What your machine needs: Docker, bash 4+ (on macOS, `brew install bash`), git, jq and
Claude Code, which runs need anyway. On Windows, use WSL. Docker Desktop doesn't pass
file-change events into containers reliably, so in Docker mode the dashboard checks the
files every second instead.

## Import other systems

```bash
sgb import gstack          # or a name, or any repository URL
sgb packs                  # list what's imported
```

`sgb import` starts a Claude session that finds the repo (and asks you to confirm which
one), clones it at a pinned commit, and reviews every skill, hook and install script before
anything runs. It then copies the skills and commands in with namespaced names, builds the
pack's CLI tools once you approve, and drafts the pack's workflow as sgb steps. Imported
review skills can join the review stage straight away through a config bundle with
`"skill": "<pack>-<skill>"`. From then on, the material belongs to your repo: customise it,
and the suggestion loop keeps refining it.

## Status

v0.2: workflows you configure in the dashboard's editor. See `docs/roadmap.md` for what
comes next.

## Developing

The tool has no runtime dependencies. The dev dependencies (React, React Flow, Vite,
TypeScript) are only for building the dashboard UI and type-checking, and the build is
bundled into `dashboard/dist/`, which is committed.

```bash
npm install
npm test             # unit, API and end-to-end tests (node:test, with a fake claude)
npm run typecheck    # tsc over the JSDoc types (@ts-check)
npm run build:ui     # rebuild dashboard/dist after changing dashboard/ui
npm run check:ui     # fails if dashboard/dist is stale
npm run check        # all of the above checks
SGB_DOCKER_TEST=1 node --test test/docker.test.js   # Docker mode end to end (needs Docker)
```

Without a local Node install, `npm run build:ui:docker` (or
`docker build --target ui-dist --output dashboard/dist .`) rebuilds `dashboard/dist` in
Docker; the result is byte-identical to a local build. Pushing a `v*` tag publishes the
image to `ghcr.io/bantonlab/sgb-orchestrator` for amd64 and arm64.

To work on the UI with hot reload, run `sgb dashboard --port 4317 --no-open` in a target
repo, then `npm run dev:ui` here, and open `http://localhost:5173/auth?token=<token>`
with the token from the dashboard URL.
