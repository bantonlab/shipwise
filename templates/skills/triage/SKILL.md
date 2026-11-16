---
name: triage
description: Read a task and decide what it needs before building (planning, a person's input, an architecture review, a person's final review). Used by the Triage step.
---

Starting point from sgb-orchestrator. Fill in "This repo" for this codebase, then delete this line.

- Read the task, every spec it links, and the code it will touch. Don't edit anything.
- Default to no: a short, clear task goes straight to building, review and tests. Say yes only for a reason you can name.
- Ask for a person before building only when a reasonable reading could build the wrong thing. Size alone isn't a reason.
- Flag a person's final review for risk, not effort: auth, payments, permissions, data migrations or deletes, public APIs.
- In feedback, give the builder the approach in two or three lines and anything easy to get wrong.

This repo
- Always worth a person's look: <e.g. billing/, migrations/>
