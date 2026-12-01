---
name: shp-review-architecture
description: Review the whole change set as a design: boundaries, dependency direction, consistency with existing patterns, and readiness for later phases. Use when a change adds a module, changes the data model or public interfaces, or spans several areas.
---

Starting point from shipwise. Fill in "This repo" for this codebase, then delete this line.

- ARCH-01 If the task has an architecture.md or a spec describing the design, the code matches it; deviations are explained. Otherwise judge the design on its own terms.
- ARCH-02 Module boundaries and dependency direction hold; no new cycles.
- ARCH-03 The same problem is solved the same way as elsewhere in the repo.
- ARCH-04 Later phases in the plan or tasks.md are still feasible with what was built.
- ARCH-05 With data model changes: review the model across the whole change set, not file by file.

This repo
- Module map: <path or one line per module>
