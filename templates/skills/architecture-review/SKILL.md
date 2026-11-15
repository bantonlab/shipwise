---
name: architecture-review
description: Review architecture.md against the spec and the existing code before any code is written. Used by a fresh reviewer.
---

Starting point from sgb-orchestrator. Fill in "This repo" for this codebase, then delete this line.

- ARCH-01 Every spec requirement is covered by a component or phase; nothing extra is added.
- ARCH-02 The surface is small: each rule has one central check, modules export only what has a second caller.
- ARCH-03 Every extra path (background scan, auto-grant, toggle, fallback) has a stated need, or it's cut.
- ARCH-04 It extends existing patterns; a new pattern says why the old one doesn't fit.
- ARCH-05 Boundaries and dependency direction match the codebase; no new cycles.
- ARCH-06 The data model fits the domain and the next likely requirement; migrations are zero-downtime.
- ARCH-07 Who can read and change each new entity, and the one place that's enforced.
- ARCH-08 Each phase ships on its own; the riskiest part is built or proven first.
- Don't edit files. Report only problems you can point to in the doc or the code.

This repo
- Non-negotiables: <e.g. no cross-module data access>
- Costly past mistakes: <one line each>
