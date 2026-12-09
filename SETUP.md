# Set up shipwise

These are instructions for a coding agent (Claude Code, Antigravity, Codex, Cursor…). The
person pasted a request to set shipwise up in the repo you're working in. Do these steps in
order, then report.

shipwise keeps multi-step workflows in the repo: graphs of agent steps, commands and the
person's reviews. You'll run them when asked, and build new ones from a description.

1. **Check** you're at the root of a git repo, and that `node --version` is 20 or later. If
   not, stop and say what's missing.
2. **Set the repo up:**

   ```bash
   npx -y github:bantonlab/shipwise init --instructions <file>
   ```

   `<file>` is the instruction file your harness reads at the start of every session:
   `CLAUDE.md` for Claude Code, `AGENTS.md` for most other agents. init adds a short section
   there pointing at shipwise's skills. Read what init prints.
3. **Tailor it:** follow `.agents/skills/shipwise-setup/SKILL.md`. It sets the models workflow
   steps can use, and makes the starter skills specific to this repo. It asks the person once,
   for what the repo can't tell you.
4. **Open the editor** so the person can see the workflows they can start with:

   ```bash
   npx -y github:bantonlab/shipwise ui
   ```

   It opens the editor in their browser and keeps serving it until it's stopped, so start it
   in the background (in Claude Code, Bash with `run_in_background`) and don't wait for it to
   exit. If you can't run a command in the background, don't run it: tell the person to run it
   themselves. If it says the port is in use, an editor is probably open already; say so.
5. **Report** in a few lines:
   - what init added, and what you tailored
   - that the editor is open in their browser, showing the `build`, `feature` and `review`
     workflows (or the command to open it, if you didn't), and that
     `npx github:bantonlab/shipwise` opens it again later
   - how to run a workflow: ask in plain words, such as "run build on <task>"
   - how to make one: "create a workflow that plans, builds, then loops on review"
   - that they should review the diff and commit it, so teammates get the same setup

Don't commit; the person reviews the changes first.
