---
name: review-architecture
description: Review the whole change set against architecture.md: boundaries, consistency and readiness for later phases.
---

Starting point from sgb-orchestrator. Fill in "This repo" for this codebase, then delete this line.

- ARCH-01 The code matches the approved architecture.md; deviations are explained in the code or the doc.
- ARCH-02 Module boundaries and dependency direction hold; no new cycles.
- ARCH-03 The same problem is solved the same way as elsewhere in the repo.
- ARCH-04 Later phases in tasks.md are still feasible with what was built.
- ARCH-05 With data model changes: review the model across the whole change set, not file by file.

This repo
- Module map: <path or one line per module>
