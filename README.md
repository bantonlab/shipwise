# shipwise

Turn the way your team ships into workflows your coding agent follows every time, kept in
your repo, with skills written for your codebase that get better with every run.

## Quick start

1. **Install.** In your repo, paste this prompt to your coding agent:

   ```
   Check out a new branch called "shipwise", then set up shipwise in this repo by following https://github.com/bantonlab/shipwise/blob/main/SETUP.md
   ```

   Setup is interactive. Your agent adds shipwise's files on the new branch, then tailors the
   starter skills to your repo and asks you once about anything it can't work out. It reads
   the skills and instruction files you already have (CLAUDE.md, AGENTS.md) and works around
   them without changing them, and if you already have a `tasks/` folder it leaves it alone.
   Nothing is committed until you've reviewed the diff. At the end, the editor opens in your
   browser with the workflows you can start with: `build`, `feature` and `review`.

![The shipwise workflow editor: a workflow drawn as a graph of agent steps, reviews and loops, with the selected step's skills and prompt on the right](docs/images/workflow-editor.png)

2. **Add a task.** Write it at the top of your task list, `tasks/<you>/tasks.md`, or just
   describe it when you run a workflow and it's added for you. Every task is committed with
   the code, along with the result of what was done and why, so you and your agents always
   have a record of it.

3. **Run a workflow on it.** Ask your agent in plain words:

   ```
   run build on task 1                   # the first task in your list
   run build on add a footer             # add the task and run it in one go
   run feature on task 2                 # bigger work: a plan you approve first
   continue the last run                 # pick up where a run stopped
   ```

4. **Create and edit workflows.** Describe one to your agent, or open the editor to draw and
   change them:

   ```
   create a workflow that plans, builds, then loops on review until it passes
   npx github:bantonlab/shipwise         # open the editor in your browser
   ```

![A run in the editor: finished steps checked off, the current step lit, and the steps still to come faded out](docs/images/workflow-run.png)

## What it does

- **See your whole workflow.** Lay out how work gets done: agent steps, parallel agents,
  shell commands and approval gates, joined by loops such as "fix and re-test, up to three
  times". Ask your agent to create or change a workflow, or edit it on the canvas.
- **Approve at the points you choose.** Put approval gates where you want a say, such as
  after the plan or before the final commit. The run stops there and waits for you; between
  gates it keeps going.
- **Pick the skills for each step.** Each step says which skills its agent follows, from your
  repo or from packs like gstack and pstack, so the planner plans your way and the reviewer
  reviews your way.
- **Pass structured data between steps.** A step can return named fields, such as the commit
  hash or a list of findings, and later steps use them in their prompts.
- **Your agent runs it for you.** Say `run build on task 4` and your agent works through the
  workflow, launching each step as a subagent with a fresh context, until it's done or needs
  you.
- **A workflow for each kind of work.** Keep separate processes for big features, UI changes,
  quick fixes and code review, and pick one per task.
- **Skills that belong to your repo, shared by everyone.** Write down how this repo does
  things, such as how to review code, what to watch for in each area, or how to write a
  database migration, as skills committed with the code. Every teammate and every agent uses
  the same ones.
- **Self-improvement built in.** After each run, a retro turns your feedback and the review
  agents' findings into suggested skill changes for you to approve. You don't have to build
  any of it, and over time you give less and less feedback as the skills improve.

## How it's different

**From your agent on its own:**

- **The order is written down for long runs.** Left to itself, the model decides when to test, review or
  stop, and can skip a step. A shipwise run follows the repo's workflow, node by node, and
  keeps a record of where it is.
- **Reviews start fresh.** A review late in a long session judges the work with the same
  context that wrote it. shipwise reviewers see only the task and the code.
- **Lessons last.** What you correct in a chat is gone next session. shipwise writes it into
  the repo's skills, for every teammate.
- **Tasks are on record.** Each task, and what was done and why, is committed next to the
  code instead of buried in a chat history.

**From agent frameworks:** they run outside your agent, with their own API keys and pipelines
written in code. shipwise runs inside your own agent session, with your plan and tools, and its
workflows are described or drawn, not programmed. There's no service to run and nothing to install: a
workflow is a JSON file, and a skill tells your agent how to run it.

## Use it with with skills such as gstack, pstack or anything else

shipwise is made to be used with skill packs. A pack such as gstack or pstack gives you good
skills; shipwise gives them an order. Any workflow step can use any skill you have installed,
so a workflow can plan with one pack's skill, build with another's, and review with a third.

To share a pack's skills with your team and let the retro tailor them to your repo, copy them
in: `npx github:bantonlab/shipwise import gstack`. See [Skills](docs/skills.md).

![Editing a step in the light theme: pick its context, the skills it follows and its prompt](docs/images/step-skills.png)

## Philosophy of shipwise

1. **You decide the workflow; your agent follows it.** Describe it to your agent or draw it
   on the canvas: the skill or command for each step, loops such as "review and fix until
   it's clean, up to four times", and the exact points where you review. Between them, the
   run carries on by itself.
2. **The repo is the memory.** Tasks and their results, workflows and skills are files
   committed with the code, so the whole team shares them and reviews them like code.
3. **Every task is a file.** Write your tasks down in your task list, then run any of them
   from your agent with whichever workflow fits: "run build on task 4".
4. **Skills belong to the repo.** Agents do their best work with a small, precise context, so
   each step follows skills written for this codebase: its architecture, its commands and its
   conventions, not generic advice.
5. **Feedback makes the skills better over time.** Trust in an agent is built on feedback.
   After each run, your feedback and the reviews' findings become proposed edits to the repo's
   skills, so over time the agents get it right more often and you need to step in less and
   less.
6. **Any agent, no lock-in.** Workflows are JSON and skills are Markdown, plain files any
   coding agent can read and follow. Use Claude Code, Codex, Cursor or whatever comes next,
   mix them across a team, and switch without rewriting your process.

## Install in your repo with one prompt

In your repo, paste this to your coding agent:

```
Check out a new branch called "shipwise", then set up shipwise in this repo by following https://github.com/bantonlab/shipwise/blob/main/SETUP.md
```

It runs `npx -y github:bantonlab/shipwise init`, sets the models your agent can use, and
tailors the starter skills to your repo, asking you once for what it can't tell, then opens
the editor in your browser. It doesn't commit, so you can review the diff on the `shipwise` branch first, then commit it so your
teammates get the same workflows and skills. From there, follow steps 2–4 of the
[Quick start](#quick-start).

You need Node 20 or later and git to set up. Running a workflow needs only your agent.

## Shipwise security

Want to check shipwise before you install it? Paste this to your coding agent:

```
Before I install shipwise in this repo, review it for security and safety. Clone https://github.com/bantonlab/shipwise into a temporary folder and read the code. Don't run any of it. Then tell me:
1. Every file `npx -y github:bantonlab/shipwise init` would add or change in my repo, and anything it reads or writes outside the repo.
2. Whether installing it runs any install scripts, pulls runtime dependencies, or makes network requests.
3. What the local editor server in lib/ui.js listens on, how it authenticates requests, and which files it can write.
4. Whether the skills and instructions it adds (templates/) tell my agent to run anything risky, send data anywhere, or skip my review.
Report anything concerning with the file and line, and say plainly whether it's safe to install.
```

[docs/security.md](docs/security.md) explains what to expect from that review.

## Learn more

| Guide | What's in it |
|---|---|
| [How it works](docs/how-it-works.md) | How your agent conducts a run, node by node |
| [Installing and upgrading](docs/install.md) | What setup adds to your repo, teammates, re-running and upgrading |
| [Workflows](docs/workflows.md) | Running and building workflows, the default ones, and the editor |
| [Tasks and the retro](docs/tasks.md) | Your task list, and how each run improves the repo's skills |
| [Skills](docs/skills.md) | Using and importing skills from gstack, pstack, GitHub or a folder |
| [Security](docs/security.md) | What shipwise writes, what it reads, and how the local editor is locked down |
| [Command reference](docs/reference.md) | Every `npx github:bantonlab/shipwise` command |
| [Contributing](CONTRIBUTING.md) | The code layout, and how to develop shipwise |

MIT licensed.
