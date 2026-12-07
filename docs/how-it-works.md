# How shipwise works

[← README](../README.md)

The ideas behind shipwise, its principles and how it differs from other approaches, are in
the [README](../README.md#how-its-different).

## How a run works

Your agent reads the workflow and conducts it node by node, following the `shipwise` skill:

- an agent node that starts fresh: a new subagent, with a prompt built the same way each time
- an agent node that continues an earlier one: a follow-up message to that same subagent
- a parallel node: several subagents at once, then skeptics that vote on each finding
- a command: run in the shell
- your review: a question in the chat, with a recap of the run

After each step it records the result in `.shipwise/runs/<id>/run.json` and takes the
transition that matches it. Transitions can have a limit. A loop that runs past it, such as a
fourth round of changes, stops the run as stuck, and your agent asks you where to go. The record
is also what lets a later session continue a run, and what the editor shows.

When the run finishes, the retro proposes edits to the repo's skills from what the run
showed. See [Tasks and the retro](tasks.md).
