# Roadmap

## v0.1

- `sgb init`, `sgb setup`: scaffold, then a Claude setup agent that migrates the repo's
  existing agent process without losing information.
- The default pipeline, run by the bash engine, with human gates driven from the CLI
  (`approve`, `changes`, `qa`).
- The suggestion loop: suggestions collected during runs, consolidated by retro, applied
  after the learn gate.
- `sgb import`: a Claude import agent that brings in skills, commands, tools and a draft
  workflow from another repo (gstack, pstack or any skill pack). Imported review skills
  join the review stage through a `bundles.<name>.skill` entry in config.

## v0.2: configurable workflows (shipped)

- **Workflow files.** `sgb-orchestrator/workflows/<name>.json` (steps and arrows) and
  `<name>.layout.json` (box positions, so moving a box never shows up in a logic diff). The
  v0.1 pipeline is now the built-in default workflow. Tasks pick one with
  `sgb new --workflow` or `workflow:` in spec.md.
- **The engine runs any workflow.** `engine/factory.sh` reads the workflow file. The step
  types are Skill, Review, Command, Gate and End, and arrows are labelled by outcome, with
  an optional `max` for loops. Runs wait at gates (and at outcomes with no arrow) instead
  of exiting, so a decision made anywhere lets them carry on. Several run at once, one per
  task.
- **Dashboard** (`sgb dashboard`) with two modes:
  - **Workflow Setup:** a draw.io-style React Flow editor, with a palette, drag-to-connect,
    a side panel per step and arrow, live validation, and create, duplicate and delete.
  - **Active Runs:** each task on its workflow's diagram, with the decision it waits on.
- **Docker mode** (`sgb init --docker`, `sgb up`): the dashboard and CLI in an image
  published to GHCR, with runs on the host, so Claude Code keeps the user's own setup.

The engine stayed in bash rather than becoming the planned JS engine. That keeps Docker
mode's host dependencies to Docker, bash, git, jq and Claude Code.

## Steps, feedback and decisions (shipped)

- **Steps with skills.** A workflow is Skill, Command, Gate and End steps joined by arrows.
  A Skill step lists its skills (names, patterns like `review-*`, or instruction files) and
  can be read-only and point at the change set. A review is one such step; the Review step
  type is gone.
- **Feedback between steps.** Every step replies `{outcome, feedback}` (one schema,
  `step.json`), and the feedback goes to the next step's prompt: review problems to the
  fix step, test output to the test fixer, a person's note to the step after the gate.
- **Agent decisions.** A workflow names its decisions; a step with `decides` sets them, and
  a step with `when` runs only if one is true. The default workflow starts with Triage, so
  a simple task runs end to end and a run stops for a person only when a step flagged it.
- **No automatic commits.** Checkpoints and `review_base` are gone; a workflow can add a
  Commit step with the `commit` skill.
- **Result line and cleanup.** The Result step writes `Result: …` under the task, and the
  End step deletes the run folder.
- **Removed:** review bundles and path routing, the model router, the adjudicator, parallel
  reviewers and severities, the suggestion loop (retro, learn gate, `suggestions.md`) and
  most of config.json.

## Workflow engine: outcomes, outputs, parallel and nested workflows (shipped)

- **Custom outcomes.** Skill and Command steps name their own `outcomes` (the model picks
  one; a command writes `outcome=<name>` to `$SGB_OUTPUT`), commands map exit codes with
  `exits`, gates offer `choices` (`sgb choose N <choice>`, or a dashboard button), and a step
  with `when` can route its `skipped` outcome.
- **Command outputs.** Commands get `SGB_*` environment variables and write `key=value`
  lines to `$SGB_OUTPUT`: their outcome, their decisions, and named outputs that later
  steps read as `{out.<step>.<key>}`. `sendOutput` passes a passing command's output on.
- **Parallel steps** run fresh Skill steps and Command steps at once and pass their
  feedback on together. Parallel reviews are back, as a general step type.
- **Workflow steps** run another workflow inside the run, sharing its state; the inner
  workflow's End steps return their `outcome`. Reusable loops and imported pack workflows
  drop into any workflow. Up to 5 deep.
- **Timeouts and retries** on Skill and Command steps (`retries` on Parallel steps too).
- **Run inputs.** A workflow's `inputs`, set with `sgb run N --set key=value`, used as
  `{input.<name>}` and in a step's `model`; an input named after a decision makes it up
  front.
- **New placeholders:** `{decided}`, `{input.<name>}`, `{out.<step>}`, `{out.<step>.<key>}`.
- **Task history as context.** Every Skill step is told it can look at earlier tasks
  when it thinks related work was done before, and the Result step writes the reasons (decisions, review findings, what a
  person asked for) under the task, so the task list is the repo's memory of what was done
  and why.
- **state.json** gains `stack`, `inputs` and `outputs`; arrow counts are per workflow.

## Next

- **Per-user workflows and skills** in `tasks/<user>/workflows/` and `tasks/<user>/skills/`.
  The engine looks up a skill in the user's folder first, then the shared one.
- **More step types:** notify (Slack or email when a run waits).
- **Run mode extras:** send a message back to a step's session (Ask with
  `--fork-session`, or Instruct the builder at a gate), and open the session in Claude Code.
- **Start runs from the dashboard.** Today runs start in a terminal (`sgb run`). In Docker
  mode this needs a small helper on the host, because a container can't start host programs.
- **`sgb packs build`** rebuilds imported tools on a teammate's machine from `pack.json`.
  It shows the commands first and asks for confirmation.

## v0.3: remote access (`sgb tunnel`)

`sgb tunnel` publishes the running dashboard through Cloudflare (`cloudflared`), so you
can approve gates from your phone.

The dashboard can edit files and start Claude runs, so it must never be reachable
without authentication:

| Mode | Command | How you sign in | Use it for |
|---|---|---|---|
| Quick tunnel | `sgb tunnel` | A random `trycloudflare.com` URL. The terminal shows a QR code with a one-time pairing token, which is exchanged for a session cookie and expires when the tunnel stops. | Trying it out. No Cloudflare account needed. |
| Named tunnel with Cloudflare Access | `sgb tunnel --access you@example.com` | A stable hostname on your domain. A Cloudflare Access policy allows only the listed emails, using a one-time code by email or SSO. | Regular use |

Rules for both modes:

- The dashboard still binds to `127.0.0.1`, and the tunnel only forwards to it.
- **Remote sessions are read-only by default.** `--allow-actions` enables approvals and
  starting runs. Each of those actions asks you to confirm
  again.
- Every remote action is written to `events.jsonl` with the session that made it.
- The tunnel shuts down after a configurable idle time (60 minutes by default) and when
  the dashboard stops.

## Later

- Publish to npm: `npx sgb-orchestrator init`, with the `sgb` wrapper pinned to a version.
- A Claude Code plugin as a second way in (`/sgb init`).
- PR triggers: run a review step in CI on PR open, and post its feedback as a comment.
- Skill evals: branches with deliberately planted bugs, run against the review skills after
  each skill change, with catch-rate tracking.
