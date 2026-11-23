---
name: shp-build
description: Implement planned tasks the way a careful maintainer would: think first, smallest correct change, verified. Used by shipwise workflows to build and to fix review findings, and by hand.
---

- Before coding, state the success criteria and your assumptions. If two readings of a task exist, pick the conventional one and say so; if it's unclear what to build, report blocked.
- Write the feature as 3–5 plain sentences (who acts, what triggers it, what's checked) and build exactly that. Every extra path needs a stated need.
- Minimum code that solves it: no speculative options, no abstraction for one caller, no handling for impossible cases.
- Surgical: touch only what the task needs and match the existing style. Mention dead or tangled code; don't fix it uninvited.
- One rule, one central function that every caller uses. A second implementation of a rule is a bug waiting to diverge.
- Few exports: a helper with one caller stays private in that caller's module. Co-locate what changes together.
- Specific domain names (`invoiceDueDate`, not `data` or `info`). If a name needs a comment, rename it.
- Pass data (flags, ids, options objects) and let the callee choose; pass a function only when the callee can't know what to do.
- Early returns over nesting; no nested conditional expressions.
- Comments say why, not what. No ticket numbers as the only explanation.
- Fix root causes. No disabled lint rules, skipped tests, swallowed errors or special cases that only make a check pass.
- Verify with the smallest bounded run that proves it: trace changed paths and their callers, then a short script or one real call. Report what you didn't verify.

This repo
- Verify with: `npm run check`; for CLI changes, a scratch repo (`git init` in a temp folder, then `node <this checkout>/bin/shipwise.js …`); for page changes, `npm run dev`
- Don't run: anything that publishes or pushes; never stop a process you didn't start
- Call out in your summary any change to the areas CLAUDE.md lists for a person's look
