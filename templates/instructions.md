## Skills and workflows (shipwise)

This repo's skills are in `.agents/skills/<name>/SKILL.md`. Each starts with a description of
when to use it: when a request matches one, read that file and follow it.

Its multi-step workflows are in `.shipwise/workflows/`, made with shipwise:

- **Running one:** when someone asks to run a workflow, in any words ("run build on task 5",
  "use the review workflow on this branch", "continue the last run"), follow
  `.agents/skills/shipwise/SKILL.md`.
- **Building one:** when someone asks to create or change a workflow ("make a workflow that
  plans, builds, then loops on review"), follow `.agents/skills/shipwise-workflows/SKILL.md`.

Anything else is ordinary work; it doesn't need a workflow. `npx github:bantonlab/shipwise`
opens the editor, to see the workflows drawn and their runs.

{{TASKS}}
