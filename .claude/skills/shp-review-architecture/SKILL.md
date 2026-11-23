---
name: shp-review-architecture
description: Review the whole change set as a design: boundaries, dependency direction, consistency with existing patterns, and readiness for later phases. Use when a change adds a module, changes the data model or public interfaces, or spans several areas.
---

- ARCH-01 If the task has an architecture.md or a spec describing the design, the code matches it; deviations are explained. Otherwise judge the design on its own terms.
- ARCH-02 Module boundaries and dependency direction hold; no new cycles.
- ARCH-03 The same problem is solved the same way as elsewhere in the repo.
- ARCH-04 Later phases in the plan or tasks.md are still feasible with what was built.
- ARCH-05 With data model changes: review the model across the whole change set, not file by file.

This repo
- Module map: `bin/shipwise.js` is the CLI and the only place that prints or exits. `lib/` modules don't import from `bin/` or `ui/`. `lib/flow.js` (format, checks, placeholders) ← `lib/engine.js` (runs) ← `lib/ui.js` (server) and the CLI. `lib/tasks.js` and `lib/config.js` hold the task list and settings. `ui/src/` talks to the server only through `/api/` (`ui/src/lib.js` `api()`), and `ui/src/flow.js` mirrors `lib/flow.js` rules for the editor
- Runtime has no dependencies: everything in `package.json` is a devDependency
