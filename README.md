# sgb-orchestrator: Spec-Gated Build

**SGB (Spec-Gated Build)** is a spec-to-PR pipeline for Claude Code that works like a
peer-review team. Work starts from an approved spec, and moves forward only through gates.
You draw the workflow (steps, arrows, gates) in the dashboard's editor. A script runs it and
follows the arrows, and each step runs as its own `claude -p` process:

- reviewers always start from a clean context
- the builder resumes one session throughout
- each step's feedback goes to the next step
- a run stops for a person only when a step says one is needed, or a loop hits its limit

The core idea: **the task list is the repo's memory of what was done and why.** Every
finished task keeps a `Result:` line and the reasons behind it under its heading, and every
step can look there when it thinks related work was done before. So the next change starts from the
decisions behind the last one, not just from the code.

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
./sgb-orchestrator/sgb new "Rate-limit the login form"   # adds "## Task 1" to your tasks.md
./sgb-orchestrator/sgb run 1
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
6. Ends with a short GETTING STARTED list: commit, open the dashboard, add a task, run it.
   `init` prints the same list when the session ends.

You review the diff and commit. A fresh repo with no existing process takes the short
path: a few questions, then everything is created new.

## Requirements

Node 20+, bash 4+, git, jq, and the Claude Code CLI, signed in.

## Layout

```
engine/              everything that runs, Node built-ins only:
  sgb.js               the sgb command
  factory.sh           runs a task through its workflow
  schemas/step.json    the reply schema every Skill step uses
  workflow.js gates.js paths.js state.js runlock.js frontmatter.js launch.js
                       shared by the CLI and the dashboard
dashboard/           server.js (Node built-ins only), ui/ (React source), dist/ (built, committed)
templates/           everything copied into or used in a target repo: config, folder README,
                     tasks/Username/ (your user folder: tasks.md, specs/), workflows/ (the
                     default workflow), skills/ (starter skills), docker/ (the Docker-mode
                     launcher and compose file)
setup/               instructions for the setup and import agents, and reference/ guides
test/                unit, API and end-to-end tests (node:test, with a fake claude)
docs/roadmap.md      what comes next
```

## Tasks

Each person has a folder, `sgb-orchestrator/tasks/<your git user name>/`, with one task list:

```markdown
# Tasks

## Next
- [ ] Add a "copy link" button to shared reports

## Task 2: Rate-limit the login form

Spec: specs/login-rate-limit.md

- [ ] Limit failed logins per account and per IP
- [ ] Show a lockout message

## Task 1: Fix the date picker in Safari
Result: iOS Safari now uses the native date input, because the custom picker couldn't open
inside the modal's scroll container.
- Kept the custom picker on desktop Safari, where it works (review finding)

- [x] Use the native input on iOS
```

- **`## Next` is the quickest way in.** Put checkboxes under it and run `sgb run`: they
  become a new numbered task (titled by the first one, or `## Next: title`), which runs, and
  `## Next` is left with a bare `- [ ]` for next time. A bare checkbox is ignored, so a new
  `tasks.md`, which starts with one under `## Next` and a Task 0 sample, runs nothing.
- **Newest first.** Write a new task at the top, above the others, with a `- [ ]` checkbox
  per subtask (`## Task: title`, `## Task 3: title` or `## task-3` all work),
  then start the workflow on it with `sgb run 2` (`sgb run` alone runs the newest). `sgb new
  "<title>"` adds the heading for you. Numbers are optional: write your own (`## Task 12: …`),
  for example when you jot down a few ideas at once, or leave it out (`## Task: …`) and the
  next free number is added when you next run. A number can be used only once, in tasks.md
  or the archive; `sgb run` refuses a task whose number is used twice.
- **Specs for bigger work** go in `specs/`: one file, or a folder of files for a larger
  feature. Link them from the task, and every step of the run reads them.
- **The task file holds only what people wrote.** The plan, progress notes, gate decisions
  and other run state live in `runs/task-N/` while the task runs. A note from "request
  changes" becomes a new checkbox under the task.
- **A finished task says what was done and why, briefly.** The Result step ticks the task's
  checkboxes, removes anything the run added, and writes `Result: <what was done and why>`
  under the heading, plus at most three `- ` lines for decisions a later task needs. Files,
  steps and verification are left out: the code and git history have them. Then the run
  folder is deleted. A task with a Result line and no run folder
  shows as done.
- **Earlier tasks are optional context.** Every Skill step gets a short note that your
  `tasks.md` and `archive/`, and everyone's `sgb-orchestrator/tasks/*/`, record what was done
  and why. It looks there only if it thinks related work was done before. The CLAUDE.md
  section that setup adds tells your interactive sessions the same.
- **Old tasks move to the archive.** Past the newest 3 tasks, the oldest move to the top of
  `archive/1-archive.md` (newest first again), then `2-archive.md` once that's full. Set
  `tasks.keep` and `tasks.archive_size` in `config.json` to change either number.

## Workflows

A workflow is the path a task takes from spec to PR: boxes (steps) joined by arrows. Each
arrow is labelled with an outcome of the step it leaves. Workflows are files in your repo,
`sgb-orchestrator/workflows/<name>.json`, with box positions kept separately in
`<name>.layout.json`. You edit them in the dashboard, and you can have as many as you like.
Without a `default.json` of your own, sgb uses its built-in default:

```
Triage ▶ Plan? ▶ Your input? ▶ Build ▶ Review ⇄ Fix ▶ Tests ⇄ Fix tests
       ▶ Architecture review? ▶ Your review? ▶ Result ▶ Done
```

Triage decides which of the `?` steps the task needs, so a simple task runs end to end and
a risky or unclear one stops for you. The default never commits; add a Commit step if you
want one.

| Step | What it does | Outcomes |
|---|---|---|
| Skill | One `claude -p` run with skills (names in `.claude/skills/`, patterns like `review-*`, or paths to instruction files), a prompt, or both. "Builder" steps resume one shared session; "fresh" steps start clean; read-only steps review. | pass, fail, its `outcomes` |
| Command | A shell command such as `{test_command}`; exit 0 is pass. It can report an outcome, decisions and named outputs. | pass, fail, its `outcomes` and `exits` |
| Parallel | Runs several fresh Skill steps or Command steps at once | pass (all passed), fail |
| Workflow | Runs another workflow inside this run | pass, fail, the `outcome` of each of that workflow's End steps |
| Gate | Waits for a person: approve, request changes (if it has a changes arrow), or pick one of its `choices` | approved, changes, its `choices` |
| End | The run is done; deletes the run folder unless the step says `keep`. In a workflow that a Workflow step runs, it goes back to that step with its `outcome` instead. | |

Every step ends with an outcome and feedback, and the feedback goes into the next step's
prompt: a review's problems go to the fix step, a failing command's output goes to the step
after it, and a note you give at a gate goes to the step after the gate. A review is a read-only
Skill step with `changes: true`: it fails when something must change.

If an outcome has no arrow, the run waits for a person there. An arrow can set `max`, the
number of times a run may take it, and every loop that doesn't pass through a gate needs one.

```bash
sgb new "Fix the typo" --workflow quick-fix   # or a "Workflow: quick-fix" line under the task
sgb run 3                                     # runs the workflow; waits at gates for you
sgb run 3 --workflow quick-fix                # or pick the workflow now (overrides the task's line)
sgb approve 3                                 # or: sgb changes 3 "what to change"
sgb choose 3 ship "looks fine"                # pick one of a gate's choices
sgb run 3 --set scope=api                     # give the run an input
sgb workflows                                 # list and check the workflows
```

The dashboard's editor covers everything below. For the full reference, see
`setup/reference/architecture.md`.

### Outcomes

Besides the built-in outcomes, a step can name its own, and each one can have an arrow:

```json
{ "id": "classify", "type": "skill", "session": "fresh", "prompt": "Classify the change.",
  "outcomes": { "large": "the change touches more than one module" } }
```

- **Skill:** the model picks the outcome that fits, from pass, fail and the step's
  `outcomes`, using the descriptions you give.
- **Command:** the command writes `outcome=large` to `$SGB_OUTPUT`, or `exits` maps exit
  codes to outcomes (`"exits": { "2": "flaky" }`).
- **Gate:** `"choices": { "ship": "Ship it" }` adds a button in the dashboard and
  `sgb choose <N> ship ["note"]`. The note goes to the next step as feedback.
- **Workflow:** the step ends with the `outcome` of the End step its workflow reached.

Outcome names use lowercase letters, digits, `-` and `_`, and can't reuse a built-in name
(pass, fail, approved, changes, retry, skipped).

### Decisions

A workflow names its decisions (`"human_review": "when it applies"`). A Skill or Command
step with `decides` sets them, and once true they stay true for the run. A step with
`when: <decision>` is skipped unless that decision is true: it follows its `skipped` arrow
if it has one, and otherwise counts as passed (approved, for a gate).

### Command steps

A Command step runs with `SGB_TASK` (the task number), `SGB_TASK_FILE`, `SGB_RUN` (the run
folder), `SGB_BASE` (the commit the run started from), `SGB_STEP`, `SGB_FEEDBACK` (what the
previous step passed on) and `SGB_OUTPUT` in its environment. It reports back by writing
`key=value` lines to `$SGB_OUTPUT`:

```bash
# scripts/detect.sh, run by a Command step with "decides": ["data_review"]
echo "files=$(git diff --name-only "$SGB_BASE" | grep -c .)" >> "$SGB_OUTPUT"
git diff --quiet "$SGB_BASE" -- migrations/ || echo "data_review=true" >> "$SGB_OUTPUT"
```

`outcome=<name>` sets the step's outcome, `<decision>=true` makes a decision the step
`decides`, and any other key is a named output that later steps read as `{out.detect.files}`.
A failing command passes the last 40 lines of its output to the next step; set
`sendOutput: true` to pass them on when it passes too.

### Parallel steps

```json
{ "id": "reviews", "type": "parallel", "steps": ["review_core", "review_data", "lint"] }
```

A Parallel step runs its `steps` at once: fresh or read-only Skill steps (a builder step
can't share its session), and Command steps. The steps it runs need no arrows of their own,
and one with `when` is skipped unless its decision is true. The Parallel step passes when
every step passed, and their feedback goes on together under a `### <title> (<outcome>)`
heading each, so one Fix step can work through all of it.

### Workflow steps

```json
{ "id": "ship", "type": "workflow", "workflow": "ship-check" }
```

A Workflow step runs another workflow inside the same run, sharing the run's feedback,
decisions, inputs and builder session. When that workflow reaches an End step, the run goes back to
the Workflow step with that End's `outcome` (default `pass`), so an End with
`"outcome": "dropped"` gives the Workflow step a `dropped` arrow. A gate inside waits like
any other. Use it for a loop you want in several workflows, such as review and fix, or to
drop an imported pack's workflow into your own. Workflows nest up to 5 deep, and a workflow
can't run itself.

### Timeouts and retries

```json
{ "id": "e2e", "type": "command", "run": "npm run e2e", "timeout": 600, "retries": 2 }
```

`timeout` (seconds, Skill and Command steps) stops a step that runs too long; it fails with
"timed out after 600s" as its feedback. `retries` (0–10, Skill, Command and Parallel steps)
runs a failed step again before taking its fail arrow. Timeouts use `timeout` from GNU
coreutils. Without it, on macOS, a timeout stops the command but not everything it started,
so run `brew install coreutils`.

### Run inputs

```json
"inputs": { "scope": "all", "review_model": "sonnet" }
```

A workflow's `inputs` are values a run can be given, with their defaults. Set them with
`sgb run 4 --set scope=api` (repeat `--set` for more, also when you resume), and use them as
`{input.scope}` in prompts and commands, or in a step's `model` (`"{input.review_model}"`).
An input named after a decision and set to `true` makes that decision up front:
`sgb run 4 --set human_review=true` makes the default workflow stop for your review.

### Placeholders

Prompts, commands and gate messages can use `{task}` ("Task 2 in …/tasks.md"), `{tasks}`
(that file), `{spec}` (the specs the task links), `{run}` (its run folder), `{changes}` (how
to see the change set), `{feedback}`, `{decided}` (the decisions made so far), `{last_log}`,
`{test_command}`, `{input.<name>}`, `{out.<step>}` (a Skill step's feedback, the last 40
lines of a Command step's output, or a Parallel step's combined feedback) and
`{out.<step>.<key>}` (a value a Command step wrote to `$SGB_OUTPUT`).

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
  the side panel: skills, prompt, session, read-only, changes, the decisions it makes,
  "Runs: only if <decision>", its own outcomes, command, exit codes, timeout, retries, the
  steps a Parallel step runs, the workflow a Workflow step runs, gate message and choices,
  an End step's outcome, and each arrow's outcome and loop limit. You edit the workflow's
  decisions and inputs there too. The editor checks the workflow as you go (start step,
  outcomes, loops without a limit, unreachable steps, unknown skills) and won't save a
  broken one. You can create, duplicate and delete workflows.
- **Active Runs**, every task and where it is in its workflow, drawn on the same diagram:
  the steps it has done or skipped, the arrows it took, the step it's on, its decisions and
  the feedback passed between steps. A step that waits on you pulses. Click it, or use the side panel, to approve, request changes or pick one of
  the gate's choices, and a waiting run carries on straight away. The run's `factory.log` updates live.

The dashboard reads the files on every request and watches them, so edits you make by hand
and runs in your terminal show up as they happen. It writes only workflow files (through
the editor) and decisions at gates (the same code as `sgb approve`, `sgb changes` and `sgb choose`: the
decision goes in the run folder, and a note becomes a checkbox under the task).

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
- **`sgb run [N] [--set key=value]`** runs the engine in your terminal.
- **Every other command** (`new`, `archive`, `status`, `approve`, `changes`, `choose`, `workflows`) runs in a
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
review skills join a workflow when you add them to a review step's `skills` (by name, or a
pattern such as `<pack>-review-*`), and the pack's whole workflow can run inside another
workflow as a Workflow step. From then on, the material belongs to your repo:
customise it like any other skill.

## Status

v0.2: workflows you configure in the dashboard's editor, with steps that decide what each
task needs, their own outcomes, parallel steps, workflows inside workflows, timeouts,
retries and run inputs. See `docs/roadmap.md` for what comes next.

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
