# Contributing to shipwise

[← README](README.md)

## Layout

```
bin/shipwise.js      setup, upgrade, the editor and importing skills (Node built-ins only)
lib/flow.js          the workflow format, its checks, and reading and saving workflows
lib/records.js       the run records the agent writes, read for the editor
lib/config.js        .shipwise/config.json, and each person's task folder name
lib/sessions.js      the repo's Claude Code sessions
lib/runs.js          Claude Code's own workflow run records
lib/workflows.js     plain .claude/workflows/*.js scripts
lib/skills.js        the repo's skills, installed packs, and importing
lib/ui.js            the local server
ui/src/              the page: React, React Flow and Tailwind
ui/dist/             the built page, committed so installing needs no build
templates/           the shipwise skill, CLAUDE.md section, starter skills and default workflows
docs/                the guides linked from the README
Makefile             commands for working on shipwise
test/                node:test
```

## Developing

```bash
npm install
npm run check                    # typecheck (tsc over JSDoc), the JSDoc check, and tests
npm run dev                      # the editor with hot reload (127.0.0.1:5173), on this repo
npm run dev -- ~/code/my-app     # the same, on another repo
npm run build:ui                 # rebuild ui/dist/ after changing ui/src/ (commit it)
```

`make help` lists the same as Makefile targets, plus `make local REPO=~/code/my-app`, which
runs this checkout on another repo as npx would.

The code is plain modern JavaScript with JSDoc types, checked by TypeScript in strict mode.
[docs/code-style.md](docs/code-style.md) has the conventions. To try a checkout in another
repo, run `node <checkout>/bin/shipwise.js init` there.
