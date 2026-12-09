---
name: shipwise-workflows
description: Create or change one of this repo's shipwise workflows (.shipwise/workflows/*.json) from a description, and check it. Use when someone asks to create, build, design, edit or fix a workflow, in any words ("make a workflow that plans, builds, then loops on review until it passes", "add a test step to build").
---

# Build a shipwise workflow

A workflow is one JSON file, `.shipwise/workflows/<name>.json`: a graph of nodes joined
by edges. The `shipwise` skill runs it; the shipwise editor (`npx github:bantonlab/shipwise`)
draws it, so people can look at it and make small edits there.

## How to work

1. **Understand the request.** Turn it into steps, who does each (an agent, several agents at
   once, a shell command, or the person), what each step needs from earlier ones, and where it
   loops and how many times at most. Ask only about what would change the graph.
2. **Reuse what's there.** Read the repo's workflows and skills (`.agents/skills/`); an agent
   step usually follows one of the skills. To change a workflow, read it and change only what
   was asked.
3. **Write the file**, following the format below.
4. **Check it:** `npx -y github:bantonlab/shipwise check <name>`. Fix every error, and every
   warning unless it's meant. Repeat until it's clean.
5. **Tell the person** in a few lines: the steps in order, the loops and their limits, and
   where they're asked to review. Mention `npx github:bantonlab/shipwise` to see it drawn.

## The file

```json
{
  "version": 2,
  "name": "build-and-check",
  "description": "Implement the task, run the tests, and fix until they pass.",
  "whenToUse": "Small changes with tests.",
  "args": [{ "name": "base", "description": "the branch to compare against", "default": "main" }],
  "nodes": [ … ],
  "edges": [ … ]
}
```

- **`name`**: the file's name without `.json`: lowercase letters, digits, `-` and `_`.
- **`description`**: what it does, in a line (required). **`whenToUse`**: when to pick it;
  the agent reads it to choose a workflow.
- **`args`**: what a run takes besides the task, given as `key=value`. Optional.

### Nodes

Every node has an `id` (lowercase letters, digits and `_`; not `task` or `args`), a `kind`, a
`title` people read, and a position, `x` and `y` (see [Layout](#layout)).

- **`start`**: where a run begins, with its task. Exactly one. Needs a `next` edge.
- **`end`**: where a run finishes. At least one.
- **`agent`**: one agent.
  - `prompt` (required): what it does. Say what to hand on, and what not to do yet ("Don't
    commit; the next step does").
  - `skills`: the skills it follows, in order: a folder name in `.agents/skills/`, or an
    installed skill as `pack:name`.
  - `context`: `fresh` (a new agent with the task and the prompt; the default), `handoff` (a
    new agent that also gets a `brief`, built from earlier outputs: required), or `continue`
    (the same agent as the node named in `from`, which still has everything it saw: use it
    for "apply the feedback" and "fix the findings").
  - `outputs`: fields it must return, each `{ "name", "type", "description" }`. Types: `text`
    (the default), `number`, `yes/no`, `list of text`, `list of objects`. Every agent also
    returns `summary`; don't declare it, or `passed` or `feedback`.
  - `decides`: a yes/no question ("Do all the tests pass?"). Yes takes the `pass` edge, no
    the `fail` edge. Without it, the agent has one `next` edge.
  - `model`, `effort`: only when a step needs something other than the session's. `model` is
    one of the `models` in `.shipwise/config.json`; `effort` is `low`, `medium`,
    `high`, `xhigh` or `max`.
- **`parallel`**: several fresh agents at once, such as one reviewer per review skill.
  - `agents`: each `{ "label", "skills", "prompt" }`. `brief`: what they all get from earlier
    steps. `outputs`: the fields each returns.
  - `verify`: skeptics that try to refute each item of a list field:
    `{ "field": "findings", "votes": 3, "prompt": "…" }` (1 to 9 votes; `field` must be a
    `list of objects` or `list of text` output). It passes when no finding survives, so give
    it `pass` and `fail` edges. Without `verify`, one `next` edge.
- **`command`**: a shell command, `run` (required), such as `npm test`. Passes on exit 0.
  Give it `pass` and `fail` edges, or one `next` edge for either.
- **`gate`**: a question for the person, `question` (required), with what they need to judge
  (use placeholders). Edges: `approved` (required) and `changes` (without it, the agent of
  the step before the gate makes the changes asked for, and the gate is asked again).

### Placeholders

Prompts, briefs, skeptic prompts and questions can use `{{task}}`, `{{args.<name>}}`,
`{{<node>}}` for a node's whole output, and `{{<node>.<field>}}` for one field. A node's
fields: an agent's `summary`, `passed` (with `decides`) and its `outputs`; a parallel node's
`results` and `confirmed` (with `verify`); a command's `exitCode` and `output`; a gate's
`approved` and `feedback`. Before a node has run, its placeholder reads "not available yet".
So a step that runs again after a loop should also name what changed in the loop: a commit
step after a review takes `{{review.feedback}}` and `{{feedback.summary}}` as well as the
first implementer's `{{implement.summary}}`.

### Edges

`{ "id": "e4", "from": "test", "to": "fix", "on": "fail", "max": 3 }`

- `on` is what the `from` node ended with: `next`, `pass`, `fail` (agents with `decides`,
  parallel nodes with `verify`, commands), or `approved` and `changes` (gates). At most one
  edge per outcome from a node; `next` also catches an outcome with no edge of its own.
- `max` (1 to 20) limits how many times a run takes the edge. Put it on every edge that
  closes a loop: one more try stops the run as stuck, and the person picks where to go.
- Every node must be reachable from the start.

### Layout

The editor draws nodes where `x` and `y` put them. Put the main path in one column (`x` 0,
`y` 0, 150, 300 …, in order), and a branch or loop step beside the node it starts from
(`x` 360, same `y`). Number edges `e1`, `e2` … in path order.

## Example

"Start with a task, implement it, run the tests; on failure, fix and test again, at most 3
times; then I review."

```json
{
  "version": 2,
  "name": "test-loop",
  "description": "Implement the task, then test and fix until the tests pass, then your review.",
  "whenToUse": "Changes the tests can prove.",
  "nodes": [
    { "id": "start", "kind": "start", "title": "Task", "x": 0, "y": 0 },
    { "id": "implement", "kind": "agent", "title": "Implement", "x": 0, "y": 150,
      "skills": ["shp-build"], "prompt": "Implement the task. Don't commit." },
    { "id": "test", "kind": "command", "title": "Tests", "x": 0, "y": 300, "run": "npm test" },
    { "id": "fix", "kind": "agent", "title": "Fix", "x": 360, "y": 300, "context": "continue",
      "from": "implement", "prompt": "The tests fail:\n\n{{test.output}}\n\nFix the code, not the tests." },
    { "id": "review", "kind": "gate", "title": "Your review", "x": 0, "y": 450,
      "question": "The tests pass. What was done:\n{{implement.summary}}\n\nApprove, or say what to change." },
    { "id": "end", "kind": "end", "title": "Done", "x": 0, "y": 600 }
  ],
  "edges": [
    { "id": "e1", "from": "start", "to": "implement", "on": "next" },
    { "id": "e2", "from": "implement", "to": "test", "on": "next" },
    { "id": "e3", "from": "test", "to": "review", "on": "pass" },
    { "id": "e4", "from": "test", "to": "fix", "on": "fail", "max": 3 },
    { "id": "e5", "from": "fix", "to": "test", "on": "next" },
    { "id": "e6", "from": "review", "to": "end", "on": "approved" }
  ]
}
```

The gate has no `changes` edge, so changes asked for there go to the agent of the step
before it (here the fixer, or the implementer if no fix ran), and the gate is asked again; the
`test` node doesn't run again. To control that loop (a set prompt, the tests after it, a `max`), add a
`changes` edge to a `continue` agent.
