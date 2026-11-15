# State and artifacts

## Target repo layout

The tool (CLI, engine, schemas, setup docs) is **not** copied into the repo. The repo
holds only configuration and tasks:

```
sgb-orchestrator/
  sgb                        # CLI wrapper
  sgb.json                   # tool version and source
  config.json                # from templates/config.json, adapted to the repo by setup
  README.md
  setup/
    migration-plan.md        # what setup moved where, with the coverage check
    originals/               # archived copies of every pre-existing file setup changed
  tasks/
    <git-user-name>/         # one folder per person (git config user.name, lowercased)
      <task>/                # one folder per task (see below)
      archive/               # finished tasks
      workflows/ skills/     # reserved for per-user workflows and skills (v0.2)
      …                      # plus any backlog files or notes migrated from the old task folder
  local/                     # per-machine settings (gitignored)
.claude/skills/
  plan/ architect/ architecture-review/ adjudicate/
  summary/ test-writing/ test-review/ retro/
  review-core/ review-frontend/ review-backend/
  review-data/ review-infra/ review-architecture/
  …                          # the repo's own skills and knowledge guides, kept
CLAUDE.md                    # + Deployment context, Factory, Suggestions, Maintaining (see claude-md.md)
.gitignore                   # + sgb-orchestrator/local/, sgb-orchestrator/tasks/*/*/runs/
```

Task names use lowercase letters, digits and dashes. `workflows`, `skills` and `archive`
are reserved.

## Workflows

```
sgb-orchestrator/workflows/
  <name>.json                # steps and arrows (see architecture.md); edited in the dashboard
  <name>.layout.json         # box positions for the editor only
```

## Task folder

```
sgb-orchestrator/tasks/<user>/<task>/
  spec.md                    # human-written. frontmatter status: draft | approved; workflow: <name> (optional)
  tasks.md                   # checkboxes; notes from "request changes" are added here. qa: pending | signed-off
  state.json                 # where the run is (below)
  factory.log                # one line per event; "-> <step>" for every arrow taken
  logs/<step>-<n>.log        # Command step output
  reviews/<MMDD-HHMMSS>-c<cycle>-r<round>/
    <bundle>.json            # findings per bundle
    verdict.json             # adjudicator output
    fix.json                 # builder fixed or disputed
  suggestions.md             # suggestions collected from replies, then rewritten by retro
  runs/                      # gitignored: raw claude -p JSON per run, run.lock, decision.json
```

## Frontmatter conventions

Each human gate is controlled by one frontmatter key at the top of a markdown file:

```markdown
---
status: approved
---
```

The QA gate uses `qa:` in tasks.md. QA issues are unchecked tasks tagged `[qa]`:
`- [ ] [qa] Save button stays enabled while the request is in flight`.

## state.json

| Field | Meaning |
|---|---|
| `workflow` | The workflow this run uses (fixed when the run starts) |
| `node` | The step the run is at |
| `waiting_on`, `waiting_kind` | Why the run waits for a person, and whether at a `gate` or `stuck` (an outcome with no arrow) |
| `waiting_outcome` | For `stuck`: the outcome that had no arrow |
| `counts` | How often each arrow was taken (`from>to:outcome`), for `max` limits |
| `base_sha`, `review_base` | HEAD at the start, and what reviewers diff against (moves on each checkpoint) |
| `builder_session` | Session ID resumed by every builder step |
| `last_log`, `last_review` | The newest command log and review folder, for `{last_log}` and `{last_review}` in prompts |
| `cycle`, `last_bundles` | Review cycles so far, and the bundles routed in the latest review |

Only the engine writes state.json. A person's decision at a stuck step is written to
`runs/decision.json`, which the waiting engine reads.

## Git checkpoints

The engine commits to the feature branch when a step with `commit: true` passes. Messages follow `factory(<slug>): <what>`. Squash the commits when you
merge. If pre-commit hooks reject a checkpoint, the script stops with exit code 1. Fix the
issue and rerun.

## Reply schemas (`engine/schemas/` in the package)

Every `claude -p` run passes `--json-schema`. The script reads `.structured_output`,
which is already validated, so it never parses prose.

| Schema | Used by | Shape |
|---|---|---|
| `done` | every Skill step | `{status: complete or blocked, notes}` |
| `route` | the review router (model assist) | `{add: [bundle], reason}` |
| `findings` | every reviewer | `{bundle, findings: [{id, rule, severity, confidence, file, line, issue, fix}]}` |
| `verdict` | adjudicate | `{confirmed: [finding plus bundle and merged_ids], rejected: [{id, reason}], escalate: [{id, reason, question}]}` |
| `fix` | builder fixes in a Review step | `{fixed: [id], disputed: [{id, reason}]}` |

`findings`, `verdict`, `fix` and `done` also take an optional
`suggestions: [{target, text, why}]` field. The script collects these into
`suggestions.md` (see `claude-md.md`).

Severity values: `blocker | major | minor | nit`. Confidence values: `high | medium | low`.
