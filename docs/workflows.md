# Workflows

[← README](../README.md)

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

[How it works](how-it-works.md#how-a-run-works) explains how your agent conducts a run.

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

## The default workflows

| Workflow | What it does |
|---|---|
| `build` | Implement (following CLAUDE.md and the repo's skills), then one agent with commit-testing and ui-review that looks at the UI, fixes what's clearly wrong, tests and commits. Then your review: approve and it's done; ask for changes and the implementer continues with your feedback. |
| `feature` | For bigger work. A plan you approve, then the planner implements it. Commit-testing with ui-review, as in `build`. Then three fresh reviewers (core, architecture, backend and data in one; frontend; tests) with one skeptic per finding, and fixes by the implementer. Then your review, as in `build`. |
| `review` | Review a branch with one reviewer per review skill, keep only findings that survive skeptics, and report. Changes nothing. |

Open them on the canvas to change their steps, prompts, skills or limits, or copy one as a
starting point.

## The workflow editor

`npx github:bantonlab/shipwise` opens it in your browser, on `127.0.0.1` behind a one-time
link. It has three tabs, in light or dark (it follows your system; the button at the top right
switches):

- **Workflows:** the repo's workflows on a canvas.
  - Drag a node kind from the palette onto the canvas, and drag from a node's side to another
    node to connect them. Select a node or transition to edit it on the right.
  - **Agent nodes** have a context (Fresh, Handoff or Continue), a skill, a prompt, an optional
    yes/no question that picks the pass or fail transition, output fields later nodes can use,
    and a model (from the repo's `models`) and effort.
  - **Placeholders:** texts take `{{task}}`, `{{args.name}}`, and `{{node}}` or
    `{{node.field}}` for an earlier node's output. While a text box has focus, the ones it can
    use show under it.
  - Problems show as you edit. A workflow saves with problems, as a draft, but won't run until
    they're fixed.
  - If you use Claude Code, its own workflow scripts in `.claude/workflows/` are listed too, and
    open as code.
- **Runs:** each workflow run, with its workflow lit up by where the run has been, each
  step's output, and a resume command for the session conducting it. Claude Code's own workflow
  runs are listed below, if you use it.
- **Sessions:** if you use Claude Code, this repo's sessions, the active ones first, each with
  its resume command.

Runs are read-only here: approvals happen in your agent's chat. [Security](security.md#the-local-editor)
covers how the editor is locked down.
