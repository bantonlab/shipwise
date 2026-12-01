---
name: shipwise
description: Run one of this repo's shipwise workflows (.claude/shipwise/workflows/*.json) on a task, conducting it node by node, or continue a run. Use when the user types /shipwise.
argument-hint: "[workflow] [key=value ...] [task]"
disable-model-invocation: true
---

# Conduct a shipwise workflow

Request: $ARGUMENTS

A shipwise workflow is a graph, drawn in the shipwise canvas. You conduct a run: you do each
node's work, and the shipwise CLI decides everything else. It decides which node is next, the
exact prompt, which agent to continue, and when a loop has used up its tries. The user typing
this command is their request to run it, so you may start agents and run workflow scripts for
it.

`<cli>` below means `{{SHIPWISE_CLI}}`: shipwise's CLI, the version this repo uses, installed
on this machine, so it never needs the network. Every action the CLI prints includes a `next`
field holding the exact command for reporting back; use it.

If `<cli>` or a `next` command fails because its file doesn't exist, that version isn't on
this machine yet (a teammate set the repo up, or the copy was deleted). Run
`npx -y github:bantonlab/shipwise install` once: it installs the version this repo records and
changes nothing in the repo. Then run the failed command again and carry on. If the install
fails too (offline, say), stop and tell the person: shipwise couldn't be installed, so the run
is paused where it was, and `/shipwise <run>` picks it up once it can be.

## Start

The syntax is `/shipwise <workflow> [key=value ...] [task]`. For example:
`/shipwise build add a dark mode toggle`, `/shipwise build 4`, `/shipwise build`, or
`/shipwise review base=main the billing page`.

- **No arguments:** run `<cli> list` and show the workflows, one line each, with the syntax.
  Then stop.
- **`/shipwise status`, or a run id:** run `<cli> status [run]` and continue that run from its
  action.
- **Otherwise:**
  - The first word is the workflow.
  - Leading `key=value` words are args.
  - The rest is the **task**, the seed every node works from. Usually the repo keeps a task
    list (`tasks/<you>/tasks.md`), and the CLI handles it:
    - A task number (`4`, `task 4`, `#4`) runs that task from the person's own list. Pass
      it as given.
    - Nothing runs their newest unfinished task. Pass nothing on standard input.
    - Anything else is added to their list as a new task, and run. Expand it first: if it
      names a file or a task elsewhere (`docs/tasks/0-tasks.md task 8`), read it and pass its
      full text, with the path at the top; if it refers to this conversation, write out what it
      means. Put a short title on the first line.
  - Pass the task on standard input:
    ```
    <cli> start <workflow> [--arg key=value ...] <<'SHIPWISE_TASK'
    <the task>
    SHIPWISE_TASK
    ```
  - Say in one line what you started.

## The loop

Each CLI call prints JSON: `{ run, status, action }`. Do the action, report the result with
its `next` command, and repeat until the action is `done`, `stopped` or `stuck`.

- **`agent`:**
  - With `mode` "fresh": start a new agent with the Agent tool. Use `description` = the
    action's `title` and `prompt` = the action's `prompt`, exactly as given. If `model` is set,
    pass it too.
  - With `mode` "continue": send `prompt` to `agentId` with SendMessage.
  - Wait for the agent's final reply. Then report it with `--agent-id <its id>`, passing its
    reply verbatim on stdin between the `SHIPWISE_REPLY` markers.
  - Never do the node's work yourself, and never edit the prompt.
- **`workflow`:** call the Workflow tool with `scriptPath`. Report its result as JSON on stdin.
- **`command`:** run `run` with Bash. Report `--exit-code` and the last 50 lines of output on
  stdin.
- **`gate`:**
  - Show the person the `title`, the `recap` and the `question`. Ask with AskUserQuestion if
    it's available (options "Approve" and "Request changes"), or in the chat.
  - Report `--outcome approved`, or `--outcome changes --feedback "<their words>"`.
  - Wait for their real answer. Never answer a gate yourself.
- **`stuck`:** show `message` and ask the person where to go, offering `options`. Then run
  `<cli> goto <run> <node>`, or `<cli> stop <run>`.
- **`done` or `stopped`:** finish (below).

Between steps, give the person one short line: which node finished and how, and which node is
next.

## Lessons as you go

The run ends with a retro that sharpens the repo's skills, so note lessons when they appear:
append one line each to `.claude/shipwise/runs/<run>/lessons.md`, as
`- <source>: <what happened> → <the change you'd propose>`. Sources:

- **The person at a review:** each change they ask for (a defect that reached them), and any
  rule they state beyond this task. Follow such a rule for the rest of the run at once.
- **Reviewers:** a finding that was fixed, a finding the skeptics rejected (in `results` but
  not `confirmed`), and any `GAP:` line.
- **Tests and UI review:** a failure, or a fix they had to make.

Don't edit skills during the run; the retro proposes them all in one list.

## Finish

When the `done` action has a `retro`, follow that file first: it turns the run's lessons into
proposed edits to the repo's skills, tests and CLAUDE.md, with one approval from the person.

When the `done` action names a `task`, write its result, with the action's `next`
command: what was done and why in a sentence or two on the first line, then at most three
lines, each a decision a later task needs to know. The CLI writes it under the task, archives
older finished tasks, and commits the task list, with the retro's edits passed as
`--also <path>` (unless the repo turned commits off). Don't write the task file yourself.

Then summarize in a few lines:
- what changed and what was committed (hashes)
- decisions the person might make differently
- what's left for them to check
- anything that failed or wasn't verified

The run's record is in `.claude/shipwise/runs/<run>/run.json`. The shipwise UI
(`npx github:bantonlab/shipwise`) shows the run on its graph.
