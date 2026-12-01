---
name: shp-review-backend
description: Review changes to shipwise's local server, run engine and CLI for security, run order, what they write, and error contracts.
---

- BE-01 Every new route in `lib/ui.js` goes through the same checks as the others: 127.0.0.1 only, the Host check, the session cookie, and for POST the Origin check and a JSON body. The CSP stays as strict.
- BE-02 The server writes only workflow files. Any name or id from a request or run (`NAME`, `RUN_ID` in `lib/engine.js`) is validated before it becomes a path; no `..`, absolute paths or symlinks out of the repo.
- BE-03 The engine, not the model, decides the order: a change to next-node choice, edge `max`, `decides`, or the done and stuck states keeps every existing `engine.test.js` case passing and adds one for the new path. A done or stopped run accepts no more results.
- BE-04 `init` never overwrites what the repo owns (its skills, workflows, task lists, settings); it overwrites only shipwise's own command files. Anything new it adds to `.gitignore` is appended, never rewritten.
- BE-05 Git commands commit only the paths they mean to (`git commit -- <paths>`); a user's other staged work is left alone.
- BE-06 Input is validated at every entry point: CLI flags, standard input, JSON from the page, and settings files (bad settings fall back to defaults).
- BE-07 Errors tell the person what to do next in one line, with no stack traces; nothing prints the session token except the one link.

This repo
- Server: `lib/ui.js`. Run engine: `lib/engine.js`. CLI and `init`: `bin/shipwise.js`. Errors: `errorMessage()` in `lib/errors.js`; the CLI reports with `die()` and `attempt()`
