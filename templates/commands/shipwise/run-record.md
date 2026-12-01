# The run record

Each run is one file, `.shipwise/runs/<id>/run.json` (gitignored), which you keep up to
date as the run goes: the shipwise editor shows runs from it, and a later session continues a
run from it. Write the whole file each time, as JSON, after every change: a step started, a
step finished, the status changed. Get the time with
`node -e "console.log(new Date().toISOString())"`, which works in every shell, Windows included.

```json
{
  "id": "20261201-151200-build-3fa9",
  "flow": "build",
  "task": "## Task 5: Add a footer\n\nShow the app's version …",
  "taskFile": "tasks/ada/tasks.md",
  "taskNumber": 5,
  "args": { "base": "main" },
  "status": "running",
  "session": "",
  "started": "2026-12-01T15:12:00Z",
  "updated": "2026-12-01T15:20:41Z",
  "current": "commit",
  "message": "",
  "steps": [
    {
      "node": "implement",
      "kind": "agent",
      "title": "Implement",
      "mode": "fresh",
      "status": "done",
      "started": "2026-12-01T15:12:03Z",
      "ended": "2026-12-01T15:19:58Z",
      "outcome": "next",
      "agentId": "a1b2c3",
      "output": { "summary": "Added the footer …", "decisions": ["…"] }
    },
    {
      "node": "commit",
      "kind": "agent",
      "title": "Commit and test",
      "mode": "fresh",
      "status": "running",
      "started": "2026-12-01T15:20:41Z"
    }
  ],
  "outputs": { "implement": { "summary": "Added the footer …", "decisions": ["…"] } },
  "agents": { "implement": "a1b2c3" },
  "taken": { "e1": 1 }
}
```

- **`task`**: the task's whole text, as the agents get it. `taskFile` and `taskNumber` say
  where it is in a task list; leave them out when tasks are off.
- **`status`**: `running`; `waiting` at a gate; `stuck` when the person must pick where to go;
  `done`; or `stopped`. `message` says why it's stuck or stopped, or how it ended.
- **`session`**: `$CLAUDE_CODE_SESSION_ID` when it's set, else empty.
- **`current`**: the node the run is at; `null` once it's done.
- **`steps`**: one per node's turn, oldest first. `mode` is `fresh` or `continue`, for agent
  nodes. `outcome` is `next`, `pass`, `fail`, `approved`, `changes` or `skipped`.
- **`outputs`**: each node's latest output, by node id; what placeholders read.
- **`agents`**: the agent id that last did each agent node; what `continue` reads.
- **`taken`**: how many times each edge has been taken, by edge id; what `max` is checked
  against.
- Cut any text you store to 20,000 characters, ending it with `… (cut)`.

Keep the run's other files in the same folder: `lessons.md` (see SKILL.md) and anything a
step needs to hand on that's too long for the record.
