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

## Next

- **Per-user workflows and skills** in `tasks/<user>/workflows/` and `tasks/<user>/skills/`.
  The engine looks up a skill in the user's folder first, then the shared one.
- **Pack workflows.** An imported pack's `workflow.md` becomes a workflow file you can run,
  merge or fork in the editor.
- **More step types:** notify (Slack or email when a run waits), and branch on a condition
  (a file, a flag, a frontmatter value).
- **Run mode extras:** send a message back to a step's session (Ask with
  `--fork-session`, or Instruct the builder at a gate), and open the session in Claude Code.
- **Start runs from the dashboard.** Today runs start in a terminal (`sgb run`). In Docker
  mode this needs a small helper on the host, because a container can't start host programs.
- **`sgb packs build`** rebuilds imported tools on a teammate's machine from `pack.json`.
  It shows the commands first and asks for confirmation.

### Capturing suggestions from interactive sessions

During pipeline runs, suggestions arrive in JSON replies. In normal Claude Code sessions
they only appear in chat text. A `Stop` hook, which setup installs with the user's
approval, scans the last reply for `Suggestion of addition to …` lines and appends them to
`sgb-orchestrator/tasks/<user>/suggestions.md`. So corrections you make in everyday work
can be decided at the learn gate too.

## v0.3: remote access (`sgb tunnel`)

`sgb tunnel` publishes the running dashboard through Cloudflare (`cloudflared`), so you
can approve gates and accept suggestions from your phone.

The dashboard can edit files and start Claude runs, so it must never be reachable
without authentication:

| Mode | Command | How you sign in | Use it for |
|---|---|---|---|
| Quick tunnel | `sgb tunnel` | A random `trycloudflare.com` URL. The terminal shows a QR code with a one-time pairing token, which is exchanged for a session cookie and expires when the tunnel stops. | Trying it out. No Cloudflare account needed. |
| Named tunnel with Cloudflare Access | `sgb tunnel --access you@example.com` | A stable hostname on your domain. A Cloudflare Access policy allows only the listed emails, using a one-time code by email or SSO. | Regular use |

Rules for both modes:

- The dashboard still binds to `127.0.0.1`, and the tunnel only forwards to it.
- **Remote sessions are read-only by default.** `--allow-actions` enables approvals,
  accepting suggestions and starting runs. Each of those actions asks you to confirm
  again.
- Every remote action is written to `events.jsonl` with the session that made it.
- The tunnel shuts down after a configurable idle time (60 minutes by default) and when
  the dashboard stops.

## Later

- Publish to npm: `npx sgb-orchestrator init`, with the `sgb` wrapper pinned to a version.
- A Claude Code plugin as a second way in (`/sgb init`).
- PR triggers: run the review stage in CI on PR open, and post the verdict as a comment.
- Skill evals: branches with deliberately planted bugs, run against the bundles after
  each skill change, with catch-rate tracking.
