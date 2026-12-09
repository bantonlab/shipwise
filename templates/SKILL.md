---
name: shipwise
description: Run one of this repo's shipwise workflows (.shipwise/workflows/*.json) on a task, or continue, show or stop a run. Use when someone asks for a workflow in any words ("run build on task 5", "use the review workflow on this branch", "continue the last run", "what workflows are there?").
---

# Conduct a shipwise workflow

A shipwise workflow is a graph drawn in the shipwise editor: nodes that do work, joined by
edges that say where to go next. You conduct a run. You do each node's work the way this file
says, keep the run's record on disk, and follow the graph exactly: which node is next, the
prompt each agent gets, which agent to continue and when a loop has used up its tries are all
decided by the rules below, never by what seems best. Someone asking for a workflow is their
request to run it, so you may start agents for it.

Read `run-record.md` next to this file before you start or continue a run: it's the record's
format, and the shipwise editor shows runs from it.

## Start

1. **Which workflow.** The workflows are `.shipwise/workflows/<name>.json`. Match the
   name the person gave, or their description of it against each workflow's `description`
   and `whenToUse`. When it's unclear, or they asked what there is, list them (name, then
   `description`, one line each) and ask. A request to continue, show or stop a run goes to
   [Continue a run](#continue-a-run).
2. **Read the workflow file** and check it: exactly one `start` node, at least one `end` node,
   and every edge's `from` and `to` naming a node. If it's broken, say what's wrong and stop;
   the person fixes it in the editor (`npx github:bantonlab/shipwise`).
3. **Args.** The workflow's `args` are what it takes besides the task, given as `key=value`
   (`base=main`). Use each one's `default` when it isn't given.
4. **The task**, the seed every node works from. Read `.shipwise/config.json`. Unless
   `tasks` is `false` there, every run is a task in the person's own list, as
   [Tasks](#tasks) says. Number the list's unnumbered tasks first, so "task 1" can mean one
   that was just written as `## Task: <title>`:
   - A task number ("task 5", "5", "#5") is that task in their list or its archive. If it isn't
     there, look in the other people's folders; if one has it, say whose it is and ask
     whether to take it on (then add its text to their own list as a new task).
   - No task means their newest unfinished task (no `Result:` line).
   - Anything else is a new task: add it to the top of their list and number it, or put it
     in the empty placeholder at the top if there is one. Expand it
     first: if it names a file or a task elsewhere, read it and use its full text, with the
     path at the top; if it refers to this conversation, write out what it means. Put a short
     title on the heading.
   With tasks off, the task is what they said, expanded the same way.
5. **Open the record.** Make the run's id: the UTC time as `YYYYMMDD-HHMMSS`, the workflow's
   name and 4 random hex characters (`20261201-151200-build-3fa9`). Write
   `.shipwise/runs/<id>/run.json` as `run-record.md` says. Then go from the start node
   along its `next` edge, and say in one line what you started.

## The loop

At each node: add a step to the record (status `running`), do the node's work, record its
output and outcome, pick the edge, and move on. Save the record after each of those changes,
not at the end. Between nodes, tell the person in one line which node finished, how, and
what's next.

### Placeholders

Prompts, briefs and questions can hold placeholders. Replace each before you use the text:

- `{{task}}`: the task. `{{args.<name>}}`: an arg.
- `{{<node>.<field>}}`: that field of the node's latest output, such as `{{commit.commit}}`.
  `{{<node>}}`: its whole output.
- A list of text becomes one `- item` line each, on new lines; an empty list becomes `none`;
  anything else that isn't text is written as JSON. A placeholder with no value yet becomes
  `(<node>.<field>: not available yet)`.

### Agent nodes

Start a new agent with the Agent tool, or continue one with SendMessage, as the node's
`context` says. Give it the prompt below, word for word, and a `description` that is the
node's title. Pass the node's `model` when it sets one. Wait for its final reply. Never do
the node's work yourself and never shorten or reword the prompt. (Without a way to start a
separate agent, do the step yourself as a clearly separate pass that follows the prompt.)

- **`fresh`, or `handoff`:** a new agent. Its prompt is these parts, separated by blank lines:
  1. `You're one step of the "<workflow>" workflow, run by shipwise in this repo. Other agents did the steps before you; you start fresh.`
  2. `## The task`, a blank line, then the task.
  3. For `handoff` with a `brief`: `## Handed over from earlier steps`, a blank line, then
     the brief, filled.
  4. `## This step: <the node's title>`
  5. The skills line (below), when the node has skills.
  6. The node's `prompt`, filled.
  7. The reply format (below).
- **`continue`:** the agent that last did the node named in `from` (its id is in the
  record's `agents`). Send it: `Next step of the "<workflow>" workflow: <title>.`, then the
  skills line, the prompt and the reply format. If that node never ran, start a fresh agent
  instead, with this line after the task:
  `(This step was meant to continue the agent from "<from>", which didn't run, so you start fresh.)`
- **The skills line.** A node's `skills` (or older `skill`) are names. For each: when
  `.agents/skills/<name>/SKILL.md` exists, `Read .agents/skills/<name>/SKILL.md first and follow it.`;
  otherwise (an installed skill, `pack:name`), `Load the <name> skill with the Skill tool first and follow it.`
  With more than one, write
  `Before you start, take in each of these skills and follow them all; where they disagree, the earlier one wins:`
  and then one `- ` line per skill, without the words "first and follow it".
- **The reply format.**
  ````
  ## Your reply

  End your reply with one JSON object in a ```json fenced block, with:
  - "summary": what you did and found, in a few lines
  ````
  then, when the node `decides`, `- "passed": true or false. <the decides question>`, and
  one `- "<name>" (<type>): <description>` line per field in its `outputs` (type `text` when
  it doesn't say).
- **Its output** is the last ```json block of the reply, parsed. If it has no `summary`,
  the summary is the reply's text before that block; with no block at all, the output is
  `{ "summary": <the whole reply> }`. Record the agent's id in the step and in `agents`.
- **Outcome:** with `decides`, `pass` when `passed` is `true` and `fail` otherwise; without
  it, `next`.

### Parallel nodes

Start every agent in the node's `agents` at once (in one message, so they run together).
Each gets, separated by blank lines:
`You're one of several agents working at once in the "<workflow>" workflow, run by shipwise in this repo.`,
`## The task` and the task (then, when the node has a `brief`, `## Handed over from earlier steps`
and the brief, filled), its skills line, its `prompt` filled, and the reply format with the
node's `outputs`. Pass the node's `model` to each.

With `verify` (`{ field, votes, prompt }`): collect every item of every agent's `field` list.
For each item, start `votes` skeptic agents at once, each with the verify prompt (filled),
then `## The task` and the task, then `## The finding` and the item as JSON, then:
`Try to refute it. End with a json block: { "refuted": true or false, "reason": "..." }. Set refuted to true if it doesn't hold up, and when you aren't sure.`
An item is confirmed when more than half its skeptics don't refute it.

The output is `{ "results": [each agent's output], "confirmed": [the confirmed items] }`
(no `confirmed` without `verify`), plus a `summary` line of how many findings held up.
**Outcome:** with `verify`, `pass` when nothing is confirmed and `fail` otherwise; without it,
`next`.

### Command nodes

Run its `run` with Bash. The output is `{ "exitCode": <code>, "output": <the last 50 lines> }`.
**Outcome:** `pass` on exit 0, otherwise `fail`.

### Gates

Set the run's status to `waiting`. Show the person the node's title, a recap (one line per
finished step: `- <title> (<outcome>): <first line of its summary>`), and its `question`,
filled. Then ask `Approve, or say what to change?`, saying where each answer goes, from the
gate's edges:

- **Approve:** with the `approved` edge to an `end` node, `Finish the run.`; otherwise
  `Go on to "<its target's title>".`
- **Request changes:** `Type what to change, or pick this and you'll be asked.`, then where
  the feedback goes:
  - with a `changes` edge, `Then "<its target's title>" takes your feedback.`, or, when the
    edge has used up its `max`,
    `Its <max> tries are used up, so you'll be asked where to go.`;
  - with none, `Then "<the title of the latest agent step before the gate>" makes the changes, and you're asked again.`
    (`Then a new agent makes the changes, and you're asked again.` when no agent step ran).

Ask with AskUserQuestion when you have it: those two options, labeled "Approve" and
"Request changes", each with its line as the description. Without it, ask in the chat, with
one line per answer (`- Approve: <line>`). Wait for their real answer; never answer a gate
yourself.

Only "Approve" (or a plain yes in the chat) approves. Any other answer asks for changes, and
its words are the feedback: a typed answer, notes added to an option, or a reply in the chat.
When they picked "Request changes" without saying what, ask in the chat `What should change?`
and wait; that reply is the feedback. Never ask the gate again before acting on feedback, and
never treat feedback as a comment to acknowledge. If what they said is to stop the run, stop it
(`Stopped by the person running it.`).

The output is `{ "approved": true or false, "feedback": "<what they said>" }`.
**Outcome:** `approved`, or `changes`. With `changes` and no `changes` edge, see
[Changes with no edge](#changes-with-no-edge).

### Changes with no edge

When a gate's outcome is `changes` and no edge leaves it for that (not even `next`), the
changes are still made, and the gate is asked again:

1. Add a step for the changes: `node` the gate's id, `kind` `agent`, `title`
   `<gate title>: your changes`, status `running`.
2. Give the feedback to the agent of the latest `agent` step before the gate: continue it
   (its id is in the step) with `Next step of the "<workflow>" workflow: the changes asked for at "<gate title>".`,
   then the body below and the reply format. With no such step, start a fresh agent with
   parts 1, 2 and 4 to 7 of a fresh prompt, titled `The changes asked for at "<gate title>"`,
   with the body as its prompt. The body:
   `The person reviewing asked for these changes:` and a blank line, the feedback, a blank line, then
   `Make them, and check your work the way this workflow's earlier steps did (tests, commits). If you can't, say why.`
3. Record its output and agent id in the step, outcome `next`, and go back to the gate: a new
   step for it, with its recap and question as before.

Edges aren't counted for this loop and it has no `max`; it ends when the person approves or
stops the run.

### Which edge

From the node's edges, take the one whose `on` is the outcome; if none, the one whose `on` is
`next`. Then:

- **No edge:** after a gate answered `changes`, follow
  [Changes with no edge](#changes-with-no-edge). Otherwise the run is `stuck`
  (`"<title>" ended with <outcome>, and no edge leaves it for that.`).
- **Count it** in the record's `taken`. When the edge has a `max` and this would be take
  number `max + 1`, the run is `stuck`:
  `"<from>" → "<to>" (<on>) has run its <max> tries. Pick where to go: retry "<to>" anyway, go somewhere else, or stop.`
- **An `end` node** finishes the run: status `done`, message `Finished at "<title>".`
- After **200 steps**, the run is `stuck`: `The run has taken 200 steps, so it stopped to check with you.`

When a run is `stuck`, show the message and ask the person where to go: any node's id, or
stop. To go to a node, mark the running step done with outcome `skipped` if there is one,
set the status back to `running`, and carry on from that node. To stop, set the status to
`stopped` with the message `Stopped by the person running it.`

## Lessons as you go

The run ends with a retro that sharpens the repo's skills, so note lessons when they appear:
append one line each to `.shipwise/runs/<id>/lessons.md`, as
`- <source>: <what happened> → <the change you'd propose>`. Sources:

- **The person at a review:** each change they ask for (a defect that reached them), and any
  rule they state beyond this task. Follow such a rule for the rest of the run at once.
- **Reviewers:** a finding that was fixed, a finding the skeptics rejected (in `results` but
  not `confirmed`), and any `GAP:` line.
- **Tests and UI review:** a failure, or a fix they had to make.

Don't edit skills during the run; the retro proposes them all in one list.

## Finish

When the run is `done`:

1. **The retro,** unless `retro` is `false` in `.shipwise/config.json`: follow
   `retro.md` next to this file. It turns the run's lessons into proposed edits to the repo's
   skills, tests and CLAUDE.md, with one approval from the person.
2. **The task's result,** when the run has a task in a list: write it under the task, as
   [Tasks](#tasks) says. Its first line says what was done and why in a sentence or two; then
   at most three lines, each a decision a later task needs to know. Then archive, and commit
   (below).
3. **Summarize** in a few lines: what changed and what was committed (hashes), decisions the
   person might make differently, what's left for them to check, and anything that failed or
   wasn't verified.

The run stays on disk in `.shipwise/runs/<id>/`, and the editor shows it on its graph.

## Tasks

With tasks on, each person has `<dir>/<name>/tasks.md`, where `<dir>` is `tasks.dir` in the
config (`tasks` when it doesn't say) and `<name>` is `SHIPWISE_USER`, else their git
`user.name`, lowercased, with each run of characters other than `a-z 0-9 . _ -` turned into
`-` and leading or trailing `-` and `.` dropped (`username` when nothing's left). Make the file
when it's missing, starting with `# Tasks`.

- **Format.** Newest first. Each task is a `## Task <n>: <title>` heading and everything
  under it, up to the next task. Keep everything before the first task as it is.
- **Placeholders.** A task with nothing under it but empty `- [ ]` lines is a placeholder for
  the next task, not a task. "Their newest unfinished task" skips it, and a new task given in
  words takes its place: keep its number, put the new title on its heading and the task's
  text under it.
- **Numbering.** A `## Task: <title>` heading isn't numbered yet. Number unnumbered tasks
  oldest first (from the bottom up), after the highest number in their tasks.md and archive.
- **A result** goes right under the heading: a blank line, `Result: <first line>`, the other
  lines, a blank line, then the task's own text. It replaces an earlier `Result:` line and the
  lines after it up to a blank line. A task with a `Result:` line is finished.
- **Archive.** Past the newest `tasks.keep` tasks (3 by default), finished ones move to the
  top of `archive/<n>-archive.md` next to tasks.md, newest first, oldest of them moved first.
  Start a new file (`<n+1>`) when one holds `tasks.archiveSize` tasks (20 by default); a new
  file starts with `# Tasks archive <n>`, a blank line, and
  `Finished tasks from ../tasks.md, newest first.`. Unfinished tasks stay in tasks.md.
- **Commit**, unless `tasks.commit` is `false`: commit only their task folder, the task
  folder's `README.md`, and the files the retro changed, with
  `git commit -m "<the task's heading without ##>" -m "Result: <the result's first line>" -- <those paths>`,
  never anything else that's staged.

## Continue a run

The runs are `.shipwise/runs/<id>/run.json`, newest id last.

- **Continue** ("continue the last run", a run id): read the record and the workflow it names.
  If it's `waiting` at a gate, ask the gate again. If it's `stuck`, ask where to go. If its
  last step is `running`, that step's work may be lost: do the node again (for a `continue`
  agent, its agent may still have the context). A `done` or `stopped` run can't continue.
- **Show** ("where's my run?"): the workflow, the task's title, the status, the node it's at
  and the last few steps, from the record.
- **Stop:** set it to `stopped` with the message `Stopped by the person running it.`
