# Security

[← README](../README.md)

shipwise is a set of files in your repo plus a small command-line tool. This page says what it
touches, so you can check it yourself before you install. The
[review prompt in the README](../README.md#shipwise-security) asks your agent to confirm each
point against the code.

## Installing

- **No runtime dependencies, no install scripts.** The CLI uses Node built-ins only, and
  `package.json` has no `dependencies` and no `preinstall`, `install`, `postinstall` or
  `prepare` script. The editor's page is prebuilt into `ui/dist/` and committed, so nothing is
  built on your machine.
- **It writes only inside your repo.** `init` adds the files listed in
  [What it adds](install.md#what-it-adds), and edits only your `CLAUDE.md` or `AGENTS.md` (a
  marked shipwise section) and `.gitignore` (and `.dockerignore`, if there is one). It never
  commits; you review the diff.
- **It reads a little outside your repo, and writes nothing there.** If you use Claude Code,
  it reads its folder (`~/.claude`, or `CLAUDE_CONFIG_DIR`) to list your installed skills and
  this repo's sessions, and `git config user.name` to name your task folder.
- **Network.** `npx` downloads shipwise itself from GitHub. After that, shipwise goes online
  only when you run `import owner/repo`, which shallow-clones that repo to copy its skills.

## The local editor

`npx github:bantonlab/shipwise` starts a small server for the editor:

- It listens on `127.0.0.1` only, so other machines can't reach it.
- It answers only requests carrying its one-time link's token, then a session cookie. It
  checks the `Host` and `Origin` headers, so other websites open in your browser can't call it.
- Its content security policy allows no inline scripts and nothing loaded from elsewhere.
- It writes only workflow files (`.shipwise/workflows/` and `.claude/workflows/`). It holds no
  agent login and runs no agents.

The code is in [`lib/ui.js`](../lib/ui.js).

## What your agent does

The skills shipwise adds are instructions in Markdown. They tell your agent how to run a
workflow in your repo: which step comes next, what prompt each subagent gets, and when to stop and
ask you. They run with your agent's own permissions, so your agent's permission prompts still
apply. Workflows stop at the review points you chose, and the retro's proposed edits to your
skills wait for your approval.

`import` copies instruction files only (`.md`, `.txt`), never scripts or binaries, and never
follows a link out of the skill being imported.

## Reporting a problem

Please don't describe a security problem in a public issue. Open an issue asking for a private
contact, without the details, and we'll follow up.
