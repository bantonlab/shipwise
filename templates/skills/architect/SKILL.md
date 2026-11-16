---
name: architect
description: Write or revise architecture.md for a multi-part change before code is written. Used by an Architecture step.
---

Starting point from sgb-orchestrator. Fill in "This repo" for this codebase, then delete this line.

- Read the spec, then the code it touches. Extend an existing pattern before inventing one.
- If architecture.md has human notes, or the task has new checkboxes from requested changes, address each one and say how.
- Start with the rule in 3–5 sentences. Design the fewest functions that carry it: one central check every caller uses, a short list of exports per module, each with a named second caller.
- Sections: Context, Components and boundaries, Data model, API shape, Phases, Risks, Alternatives considered.
- Data model: a table of entity, field, type and why. Store derived state as a field set by the event that changes it, rather than recomputed on every read. Name each migration and its deploy order.
- Phases each ship and leave the repo working; match them to the task's phases in tasks.md.
- Alternatives: one line each on what you rejected and why. Link docs instead of copying them.
- Don't write code.

This repo
- Architecture docs and ADRs: <path>
- Patterns to follow: <e.g. route → service → data module>
