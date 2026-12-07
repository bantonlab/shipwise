# shipwise

Workflows for Claude Code, drawn on a canvas and run on a task. The README is the pitch
and links to the guides in `docs/`. `CONTRIBUTING.md` has the layout, and `docs/code-style.md`
has the code conventions (plain ESM JavaScript with JSDoc, checked by `tsc` in strict mode,
Node built-ins only at runtime). Follow them.

## Commands

- `npm run check`: typecheck, JSDoc check and all tests, about 15 seconds. Run it before you
  say anything works.
- `node --test test/<file>.test.js`: one test file.
- `npm run dev`: the page with hot reload on http://127.0.0.1:5173, against this repo.
- `npm run build:ui`: rebuild `ui/dist/` after changing `ui/src/`. Commit `ui/dist/`; CI fails
  when it doesn't match the source.

## Rules

- **`templates/` is what users get; `.agents/`, `.shipwise/` and `.claude/` are this repo's
  own install.** Change the shipwise skills in `templates/` (`SKILL.md`, `commands/`), never
  in the installed `shipwise*/` skill folders, which `upgrade` overwrites. A lesson for every
  user's starter skills goes in `templates/skills/`; one for this repo in its own skills.
- **Try CLI changes in a scratch repo** (`git init` in a temp folder, then
  `node <this checkout>/bin/shipwise.js …`), never on another real repo.
- **Users install one way: `npx github:bantonlab/shipwise`** (later `npx shipwise`). Don't add
  other install paths or modes without asking; fewer options is the point.
- **Stop only processes you started**, by PID.
- **Users are on Linux, macOS and Windows, with any agent.** What `init` writes and what the
  skills tell an agent to run must work on all three, in bash and in PowerShell: build paths
  with `path`, and in skills prefer `node -e` and `git` over Unix tools (`date`, `sed`, `cat`).
  Symlinks are a bonus, never needed: `init` links skills into `.claude/skills/` on Linux and
  macOS only, and Git for Windows checks links out as plain files unless `core.symlinks` is
  on, so every skill must also be reachable by the path the instruction-file section gives.

## Call these out for a person's look

Any change to these gets named in your summary, and reviewers check it closely:

- **The local server's security** (`lib/ui.js`): 127.0.0.1 only, the Host and Origin checks,
  the token and session cookie, the CSP, and which files it may write.
- **The conductor skill** (`templates/SKILL.md`, `templates/commands/shipwise/*.md`): every
  user's workflow runs follow it word for word. It holds the run order: which node runs next,
  each agent's prompt, edge limits, and the done and stuck states. Its `run-record.md` is also
  what the editor reads (`lib/records.js`).
- **What `init` writes** (`bin/shipwise.js`): files it adds or overwrites in other people's
  repos, their CLAUDE.md section (`templates/CLAUDE.md`), `.gitignore`, and the task folder.
