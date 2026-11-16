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
      tasks.md               # the person's tasks, newest first (see below)
      archive/               # older tasks: 1-archive.md, 2-archive.md …, newest first in each
      specs/                 # longer specs that tasks link to: files, or a folder per feature
      runs/task-<N>/         # what each run of Task N produced (see below)
      workflows/ skills/     # reserved for per-user workflows and skills
      …                      # plus any notes migrated from the old task folder
  local/                     # per-machine settings (gitignored)
.claude/skills/
  triage/ plan/ build/ commit/ architect/ architecture-review/
  summary/ test-writing/ test-review/
  review-core/ review-frontend/ review-backend/
  review-data/ review-infra/ review-architecture/
  …                          # the repo's own skills and knowledge guides, kept
CLAUDE.md                    # + Deployment context, Factory, Maintaining; Suggestions optional (see claude-md.md)
.gitignore                   # + sgb-orchestrator/local/, sgb-orchestrator/tasks/*/runs/*/raw/
```

Workflow names use lowercase letters, digits and dashes.

## Workflows

```
sgb-orchestrator/workflows/
  <name>.json                # steps and arrows (see architecture.md); edited in the dashboard
  <name>.layout.json         # box positions for the editor only
```

## tasks.md

```markdown
# Tasks

## Task 4: Rate-limit the login form

Spec: specs/login-rate-limit.md
Workflow: quick-fix

- [ ] Limit failed logins per account and per IP
- [x] Show a lockout message

## Task 3: …
```

- One section per task, from its `## Task N: title` heading to the next. New tasks go on top.
  A heading written without a number (`## Task: title`) is numbered on the next `sgb new`,
  `sgb run` or `sgb archive`. `###` headings inside a task are fine (e.g. phases).
- `Spec:` links point into `specs/`. Every step's prompt names the linked files, through
  `{spec}`. Without a link, the task itself is the spec.
- `Workflow: <name>` picks a workflow; without it, the task runs `default`.
- The builder ticks the task's checkboxes. "Request changes" adds the note as a new checkbox
  at the end of the task.
- `Result: <what was done and why>`, right under the heading, is written by the Result step
  at the end of a run. A task with a Result line and no run folder shows as done.
- No frontmatter and no gate state: decisions live with the run.
- Past the newest `tasks.keep` tasks (config.json, default 3), the oldest move to the top
  of the newest `archive/<n>-archive.md`. When it holds `tasks.archive_size` tasks (default
  20), the next file starts. An archived task can still run and take notes.

## Run folder

```
sgb-orchestrator/tasks/<user>/runs/task-<N>/
  state.json                 # where the run is (below)
  factory.log                # one line per event; "-> <step>" for every arrow taken, "skip:" for skipped steps
  feedback.md                # every feedback passed between steps, with the step it came from
  logs/<step>-<n>.log        # Command step output
  raw/                       # gitignored: raw claude -p JSON per step, run.lock, decision.json
```

Steps may write other files here, such as `architecture.md` or `summary.md`. An End step
deletes the whole folder unless it has `keep: true`; the task's Result line is what's left.

## Gate decisions

`sgb approve`, `sgb changes` and the dashboard write the decision to
`raw/decision.json`: `{"node": "<step id>", "outcome": "approved" | "changes" | "pass" | "retry", "note": "…"}`.
The engine takes it (and deletes it) when it's at that step, and passes the note to the
next step as feedback. QA issues are checkboxes under the task tagged `[qa]`: `- [ ] [qa] Save button stays enabled while the request is in flight`.

## state.json

| Field | Meaning |
|---|---|
| `workflow` | The workflow this run uses (fixed when the run starts) |
| `node` | The step the run is at |
| `waiting_on`, `waiting_kind` | Why the run waits for a person, and whether at a `gate` or `stuck` (an outcome with no arrow, or a loop at its `max`) |
| `waiting_outcome` | For `stuck`: the outcome that had no arrow |
| `counts` | How often each arrow was taken (`from>to:outcome`), for `max` limits, and each command ran (`run:<step>`) |
| `flags` | Decisions that are true so far; once true, they stay true |
| `base_sha` | HEAD when the run started; `{changes}` diffs against it |
| `builder_session` | Session ID resumed by every builder step |
| `feedback` | `{from, text}`: what the last step passed on, for the next step's prompt and `{feedback}` |
| `last_log` | The newest command log, for `{last_log}` in prompts |

Only the engine writes state.json. A person's decision is written to `raw/decision.json`,
which the waiting engine reads.

## Commits

The engine never commits. Changes stay in the working tree, and `{changes}` covers
everything since `base_sha`, committed or not. A workflow that should commit adds a Skill
step with the `commit` skill and `tools: ["Bash(git add *)", "Bash(git commit *)"]`.

## Reply schema (`engine/schemas/step.json` in the package)

Every Skill step passes `--json-schema`. The script reads `.structured_output`, which is
already validated, so it never parses prose.

| Field | Meaning |
|---|---|
| `outcome` | `pass`: the step is done (a review found nothing that must change). `fail`: blocked on a person, or a review found something that must change |
| `feedback` | What the next step should know, briefly. For a review: each problem with file:line, what's wrong and the fix |
| `flags` | Only for a step with `decides`: each of its decisions, true or false. Required then |
