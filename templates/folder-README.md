# sgb-orchestrator (Spec-Gated Build)

This folder holds this repo's AI build pipeline: the configuration, which is shared, and
each person's tasks, which are per user. The tool itself isn't in the repo. `sgb.json`
says where it comes from.

```
sgb-orchestrator/
  sgb                 # CLI wrapper: ./sgb-orchestrator/sgb <command>
  sgb.json            # tool version and source
  config.json         # shared: bundles, routing, tools, models, limits, test command
  setup/              # setup's migration plan, and archived originals of files it changed
  tasks/
    <git-user-name>/  # one folder per person
      <task>/         # spec.md, tasks.md, reviews/, tests/, summary.md, suggestions.md …
      archive/        # finished tasks
  local/              # per-machine settings (gitignored)
```

Shared skills live in `.claude/skills/`. The pipeline's rules are in CLAUDE.md.

## Commands

| Command | What it does |
|---|---|
| `sgb new <task>` | Create a task in your folder |
| `sgb run <task>` | Run or resume it. It stops at each human gate. |
| `sgb status [--all]` | Your tasks (or everyone's) and what each is waiting on |
| `sgb approve <task> [--run]` | Approve the current gate: spec, architecture, summary, QA or suggestions |
| `sgb changes <task> "<note>"` | Request changes at the architecture or summary gate |
| `sgb qa <task> "<issue>"` | Add a QA issue |
| `sgb setup` | Rerun the setup agent after the repo changes |
| `sgb doctor` | Check the install |

Your folder name comes from `git config user.name`. Set `SGB_USER` to override it.
