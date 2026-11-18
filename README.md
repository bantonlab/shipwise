# shipwise

Claude Code skills that take a task from spec to a tested, reviewed change, find out where
they fell short, and fix the process, not just the code. Your repo gets its own skills and
rubric, built for it and sharpened by every task. It works with gstack, pstack and any other
skill pack, and shows you which of their skills earn their place on your code.

**Your part is small:**

1. **Add a task:** `/shipwise "Rate-limit the login form"`, or write it in your task list.
2. **Approve the plan,** only when the task is multi-phase or has decisions the code can't settle.
3. **Test what it hands you** and say how it went. Talk freely; dictation is fine.
4. **Approve one list** of lessons: the tests and skill edits the task taught.

Everything else is automatic: fresh-context reviews, tests, a self-score against your rubric,
gathering lessons as the run goes, tracing each defect that reached you to its cause, and
locking the lesson in. It's all one command: `/shipwise 4` picks a task up wherever it
stopped, in any session.

**Every stop looks the same.** Whenever shipwise needs you, it ends with a short checkpoint:
what was done (the change set in a few lines, including what reviews and tests changed), the
decisions for you, each with just enough context and a recommendation, anything to approve,
and the next steps, including a commit with a sample message. Answer in one message
("1a, 2b, commit"), or "yes" to take every recommendation, and it carries on.

## How shipwise thinks

AI-generated code behaves like poured concrete, not hand-carved stone. You can't guarantee its
integrity by knowing your own chisel strokes, so you stress-test the load paths and control
the quality of the pour. shipwise applies a few durable ideas from the Toyota Production
System to the line that produces your code: stop the line on a defect, make mistakes
impossible rather than merely noticed, know your load paths, find root causes, judge the work
and not the report, and measure first-pass yield. See [docs/principles.md](docs/principles.md).

## Install

From the root of your repo, with a clean working tree:

```bash
npx github:bantonlab/shipwise init
```

Then in Claude Code:

```
/shipwise-setup                      # once: build the repo's own skills, rubric and load paths
/shipwise "Rate-limit the login form"
```

`/shipwise-setup` studies the repo and asks you a few things once: deployment facts, whether
its list of load paths is right, and whether shipwise should commit when you approve a task
(off by default). Review the diff it leaves and commit it. Requirements: Node 20+, git,
Claude Code.

**On a team,** one person installs and commits. Everyone else pulls, and
`./shipwise/cli doctor` checks their machine. Each person gets their own task list.

## What goes where

| Where | What | Who changes it |
|---|---|---|
| `.claude/skills/shipwise/`, `shipwise-setup/` | The two commands | `shipwise upgrade` only |
| `.claude/agents/shipwise-*.md`, `.claude/hooks/shipwise-stop.mjs` | The reviewer, tester and scorer agents; the Stop hook | `shipwise upgrade` only |
| `shipwise/skills/` | The repo's skills (build, plan, review-*, test-*, commit) and its overrides of pack skills | `/shipwise-setup` and every retro |
| `shipwise/rubric.md` | What good work means here | `/shipwise-setup` and every retro |
| `shipwise/config.json`, `packs.json` | Settings (commit on approval, retro on or off, task archiving, skills to ignore); packs the repo relies on | You, setup, `shipwise import` |
| `shipwise/tasks/<you>/` | Your tasks, archive and specs | You and the runs |
| `shipwise/scores.jsonl` | One line per retro | The retro |
| `## shipwise` in `CLAUDE.md` | Test command, deployment, load paths | Setup; upgrade keeps your lines |

shipwise never writes anything else: not other files in `.claude/`, not `~/.claude/`, not
plugins. Retros only ever write inside `shipwise/` and your code, so your one approval is the
only one.

## Skills from gstack, pstack and other packs

Skill packs install outside the repo, in `~/.claude/skills/` or as plugins, and you might use
them for other work too. shipwise uses them without changing them:

- **Installed skills are used automatically.** `/shipwise` picks review skills from the repo's
  own and from every skill installed on your machine (and any vendored into `.claude/skills/`),
  preferring the repo's own for an area. It never uses workflow skills (ones that ship, push or
  deploy) as reviewers.
- **The repo can override any of them.** A skill in `shipwise/skills/` with the same name wins
  in shipwise runs. `./shipwise/cli override review` copies gstack's `review` there (instruction
  files only, never scripts), and from then on shipwise runs and improves the copy. Skills
  that never need changing are never copied, so they keep tracking their originals.
- **The original is never touched,** and `./shipwise/cli skills` flags an override whose
  original has changed since, so you can merge what's new.
- **Teammates get the same packs** with `./shipwise/cli import gstack` (or `pstack`,
  `owner/repo`, a URL). It records the pack in `shipwise/packs.json`. A teammate without it
  installed gets a GitHub pack fetched into `shipwise/local/packs/` (gitignored, instruction
  files only); for a plugin, `doctor` tells them to install it.
- **Skip what doesn't fit** with `"skills": {"ignore": ["ship", "somepack:*"]}` in
  `shipwise/config.json`. The retro proposes this for a skill that keeps missing things or
  raising noise next to the repo's own.

Every skill is scored the same way, so the report's Review skills table compares them on
your code: `gstack review` next to `review-core`, each with its precision and recall.

## How a run goes

```
/shipwise 4
  start     find Task 4 (or add it); branch off main if you're on it
  size up   plan for itself; stop for your approval only for multi-phase work or decisions the
            code can't settle; split a task that spans independent areas or load paths
  build     in this session, with shipwise/skills/build
  review    one fresh shipwise-reviewer per review skill that fits, in parallel;
            fix every MUST, re-review (up to 2 more rounds)
  test      one fresh shipwise-tester: adds the tests the change needs, runs every load path it touches
  score     one fresh shipwise-scorer: rates the result against the rubric, with evidence
  hand off  Done · Decisions · Test by hand · Open · Reviews and tests · Self-score · Next steps
you test it, then say how it went
  retro     apply your changes · trace each defect · every lesson in one list · record · archive
```

Throughout the run, anything the skills should learn goes into the run's `lessons.md` as it
appears: a reviewer naming a gap in its skill, a finding that turned out wrong, a defect the
scorer caught that the reviews missed, an untested load path, a rule you stated in an answer.
Nothing is edited mid-run. The retro proposes them all at once.

**Fresh context, without clearing yours.** A subagent starts with an empty context. Reviewers
and the scorer get the task, the spec and the base commit, never the builder's account of what
it did, so they judge the code itself.

**It keeps going.** While `run.json` says `running`, the Stop hook blocks the session from
stopping and says which stage to carry on from. It stops for you only after setting `waiting`
(a plan to approve, or a question) or `review` (the handoff). After three blocks at the same
stage it lets the stop through, so a stuck run can't loop.

## The feedback loop

The handoff asks you to test the change and say how it went. Your reply starts the retro, the
last stage of `/shipwise` (or `/shipwise 4` later, in a new session). It:

1. **Applies the changes you asked for,** re-running reviews and tests if they're more than small.
2. **Reads your scores from what you said.** "The empty state crashed" moves `bugs` to the
   anchor that fits. Give numbers if you like; you don't have to.
3. **Traces every defect that reached you** with three whys: what broke, why it was written
   that way, and why nothing caught it. It works this out from the run, without asking you.
4. **Locks each lesson in with the strongest practical control:** prevent it (a type, a
   constraint), then test for it, then a review check, then a manual step. A problem that
   comes back moves up the ladder.
5. **Shows you one list** (the changes it made, its reading of your scores, what reached you
   and why, and every proposed test and edit from your feedback and the run's lessons) and
   applies what you approve. If there's nothing to approve, it doesn't stop.
6. **Records it** in `scores.jsonl`, writes the task's `Result:` line, archives old tasks, and
   commits if you turned that on or said "commit".

**Turning it off.** `"retro": false` in `shipwise/config.json` keeps the close but drops the
learning: no lessons are gathered, nothing is traced or proposed, and your reply only applies
your changes and records the task. The skills then stay as you leave them, and the report
still shows yield and escapes.

## Measuring it

`./shipwise/cli report` writes one static page (`./shipwise/cli status` is the terminal version):

| Measure | Meaning |
|---|---|
| **First-pass yield** | The share of tasks where you found no defect |
| **Escapes per task** | Defects that reached you, per task |
| **Self-score gap** | The mean distance between the self-score and yours, per dimension |
| **Review precision** | The share of review findings that held up |
| **Review recall** | The share of real defects the reviews caught before you or the scorer did |

The page also shows quality over time (your scores and the self-score per retro), each rubric
dimension's gap and which way the self-score leans, and each review skill's record with where
it comes from: the repo, a repo override, or a pack's original. The retro sharpens a rubric
anchor when the gap is 2 or more, or leans the same way three retros running.

The rubric (`shipwise/rubric.md`) starts with `spec`, `bugs`, `design`, `ui`, `data` and `tests`,
each with 1/3/5 anchors written as evidence. `/shipwise-setup` rewrites them in your repo's
terms.

## Tasks

Each person has `shipwise/tasks/<git user name>/tasks.md`, newest first:

```markdown
## Task 2: Rate-limit the login form

Spec: specs/login-rate-limit.md

- [ ] Limit failed logins per account and per IP
- [ ] Show a lockout message

## Task 1: Fix the date picker in Safari
Result: iOS Safari now uses the native date input, because the custom picker couldn't open
inside the modal's scroll container.
- Kept the custom picker on desktop Safari, where it works (review finding)

- [x] Use the native input on iOS

### Task 1.1: Review
review-frontend found the native input lost the min date. Fixed by passing `min` through.
Rejected a suggestion to drop the custom picker everywhere: it works on desktop Safari.
```

- `/shipwise 2` runs Task 2, `/shipwise` runs the newest unfinished task, and `/shipwise "…"`
  adds one and runs it. Write `## Task: title` by hand and the number is filled in.
- **The `Result:` line is the task's lasting summary,** committed with the code. The run's
  working files live in `runs/task-N/` while it runs, and are deleted after the retro.
- **Each extra stage gets a `### Task N.1` entry** (then N.2, …) when it finds something or
  changes code: a review, the tests, the scorer or the retro's fixes, with what changed and why.
- **Old tasks archive themselves.** Finished tasks past the newest three move to
  `archive/1-archive.md`, newest first, with a new file every 20. Unfinished tasks never move.

## Commands

```bash
./shipwise/cli skills              # what /shipwise can use, and where each skill is read from
./shipwise/cli skills --installed  # skills on this machine, by pack
./shipwise/cli override <name>     # make the repo's own copy of a pack's skill
./shipwise/cli import <pack>       # record a pack for the whole team
./shipwise/cli tasks [--tidy]      # your tasks; number new ones and archive finished ones
./shipwise/cli status              # runs in progress and the measures, in the terminal
./shipwise/cli report              # the report page
./shipwise/cli upgrade             # update shipwise's own files
./shipwise/cli doctor              # check the install
```

## Upgrading

`./shipwise/cli upgrade` fetches the newest shipwise and updates only its own files: the two
commands, the agents, the Stop hook and the CLAUDE.md section (keeping the lines you filled
in). `init` recorded a hash of each, so a file nobody edited is replaced, and one your repo
edited is kept, with the new version in `shipwise/local/upgrade/` to merge (or ask Claude to).
The repo's skills, rubric, tasks and scores are never touched. `--to v0.4.0` picks a version.

## Why skills, not a pipeline engine

Until v0.2 this was a workflow engine: a bash runner, a dashboard and Docker mode, each step a
separate `claude -p` process. That gave clean contexts but put you outside the sessions doing
the work. Subagents give the same isolation inside one session. So the conductor is your own
session, and when the run hands off, you're already in the conversation that built it. The v0.2
engine is on the `v0.2-workflow-engine` branch.

**Why `/shipwise` and not `/ship`.** gstack already has `/ship` and `/retro`, and when two skills
share a name, a personal one beats a project one. A short name would break exactly the people
most likely to try shipwise alongside gstack.

## Layout

```
bin/shipwise.js      the CLI (Node built-ins only)
lib/                 install and upgrade; skills and packs; tasks and the archive; config;
                     runs, scores and the measures; the report page
templates/
  commands/          shipwise (with checkpoint.md, retro.md, skill-writing.md), shipwise-setup → .claude/skills/
  agents/, hooks/    → .claude/agents/, .claude/hooks/
  skills/            the starter skills → shipwise/skills/
  rubric.md, claude-md-section.md, folder-README.md, tasks/Username/
docs/principles.md   how shipwise thinks
test/                node:test
```

## Developing

```bash
npm install
npm run check        # typecheck (tsc over JSDoc), the JSDoc check, and tests
```

The code is plain modern JavaScript with JSDoc types, checked by TypeScript in strict mode.
Every function has a JSDoc block; [docs/code-style.md](docs/code-style.md) has the conventions.

To try a local checkout in another repo, run `node <checkout>/bin/shipwise.js init` from that
repo. The wrapper it writes runs your checkout.
