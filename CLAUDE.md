# shipwise

Workflows for Claude Code, drawn on a canvas and run on a task. The README has the method and
the layout; `docs/code-style.md` has the code conventions (plain ESM JavaScript with JSDoc,
checked by `tsc` in strict mode, Node built-ins only at runtime). Follow both.

## Commands

- `npm run check`: typecheck, JSDoc check and all tests, about 15 seconds. Run it before you
  say anything works.
- `node --test test/<file>.test.js`: one test file.
- `npm run dev`: the page with hot reload on http://127.0.0.1:5173, against this repo.
- `npm run build:ui`: rebuild `ui/dist/` after changing `ui/src/`. Commit `ui/dist/`; CI fails
  when it doesn't match the source.

## Rules

- **`templates/` is what users get; `.claude/` is this repo's own install.** Change the
  `/shipwise` conductor in `templates/` (`SKILL.md`, `commands/`), never in
  `.claude/skills/shipwise*/`, which `init` overwrites. A lesson for every user's starter
  skills goes in `templates/skills/`; one for this repo in `.claude/skills/`.
- **Try CLI changes in a scratch repo** (`git init` in a temp folder, then
  `node <this checkout>/bin/shipwise.js …`), never on another real repo.
- **Users install one way: `npx github:bantonlab/shipwise`** (later `npx shipwise`). Don't add
  other install paths or modes without asking; fewer options is the point.
- **Stop only processes you started**, by PID.

## Call these out for a person's look

Any change to these gets named in your summary, and reviewers check it closely:

- **The local server's security** (`lib/ui.js`): 127.0.0.1 only, the Host and Origin checks,
  the token and session cookie, the CSP, and which files it may write.
- **The conductor prompt** (`templates/SKILL.md`, `templates/commands/shipwise/*.md`): every
  user's `/shipwise` follows it word for word.
- **The run engine's order** (`lib/engine.js`): which node runs next, edge limits, and the done
  and stuck states.
- **What `init` writes** (`bin/shipwise.js`): files it adds or overwrites in other people's
  repos, `.gitignore`, and the task folder.
