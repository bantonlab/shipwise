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
4. **Report** in a few lines:
   - what init added, and what you tailored
   - how to run a workflow: ask in plain words, such as "run build on <task>"
   - how to make one: "create a workflow that plans, builds, then loops on review"
   - `npx github:bantonlab/shipwise` opens the editor, to see workflows drawn and their runs
   - that they should review the diff and commit it, so teammates get the same setup

Don't commit; the person reviews the changes first.
