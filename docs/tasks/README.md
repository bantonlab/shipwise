# Tasks

Everyone has a folder here with a `tasks.md`, newest task first.

- **Add a task** at the top of yours: `## Task: title`, what and why, and `- [ ]` steps.
  It's numbered when it runs.
- **Run it** in Claude Code: `/shipwise build 4`, or `/shipwise build` for your newest
  unfinished task. `/shipwise build <what to do>` adds the task for you.
- **When a run ends,** a `Result:` line is written under the task and committed with it.
- **Each run ends with a retro:** edits to the repo's skills from your feedback and the
  reviews, for you to approve. They're committed with the result.
- **Finished tasks archive themselves** into `archive/`, past your newest 3.

Settings are in `.claude/shipwise/config.json`.
