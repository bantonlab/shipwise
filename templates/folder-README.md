# sgb-orchestrator (Spec-Gated Build)

This folder holds this repo's AI build pipeline: the configuration, which is shared, and
each person's tasks, which are per user. The tool itself isn't in the repo. `sgb.json`
says where it comes from.

```
sgb-orchestrator/
  sgb                 # CLI wrapper: ./sgb-orchestrator/sgb <command>
  sgb.json            # tool version and source
  config.json         # shared: test command, tools, models, limits, task archiving
  workflows/          # shared: the steps and arrows tasks run through
  setup/              # setup's migration plan, and archived originals of files it changed
  tasks/
    <git-user-name>/  # one folder per person
      tasks.md        # "## Task N: title" with checkboxes, newest first
      archive/        # older tasks (past the newest 3), newest first
      specs/          # longer specs the tasks link to
      runs/task-N/    # state, logs and feedback while Task N runs; deleted when it's done
  local/              # per-machine settings (gitignored)
```

Shared skills live in `.claude/skills/`. The pipeline's rules are in CLAUDE.md.

The task lists are the repo's memory: each finished task has a `Result:` line under its
heading saying what was done and why, with the reasons behind it. Workflow steps can look
there when they think related work was done before, and so can you.

## Commands

| Command | What it does |
|---|---|
| `sgb new "<title>"` | Add a task at the top of your tasks.md (or write it there yourself) |
| `sgb run [N] [--set key=value]` | Run or resume Task N (default: the newest), optionally with run inputs. It waits for you only at the gates the task needs. |
| `sgb status [--all]` | Your tasks (or everyone's) and what each is waiting on |
| `sgb approve <N> [--run]` | Approve where Task N waits, for example your review |
| `sgb changes <N> "<note>"` | Request changes; the note becomes a checkbox under the task |
| `sgb choose <N> <choice> ["<note>"]` | Pick one of the choices of the gate where Task N waits |
| `sgb qa <N> "<issue>"` | Add a QA issue |
| `sgb archive` | Move tasks past the newest 3 to archive/ (new and run do this too) |
| `sgb setup` | Rerun the setup agent after the repo changes |
| `sgb doctor` | Check the install |

Your folder name comes from `git config user.name`. Set `SGB_USER` to override it.
