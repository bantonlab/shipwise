---
name: shp-review-core
description: Review a task's changes for spec conformance, coherence, design, reuse, error handling, security and production readiness. Runs on every review.
---

- CORE-01 First read the guides covering the changed area (CLAUDE.md, docs, skills) and check the change against them.
- CORE-02 Every spec requirement is implemented, and nothing the spec didn't ask for.
- CORE-03 It's coherent with the surrounding code and works: trace one real call path end to end, including callers of changed signatures.
- CORE-04 Surgical: no unrelated rewrites, reformatting or "improvements" to adjacent code.
- CORE-05 Simplest thing that works: no speculative options, single-caller abstractions or impossible-case handling. If it could be a third shorter, say where.
- CORE-06 Same-job duplication: two places doing one job under different names. Merge into one core with thin per-caller edges, unless they'd change for different reasons.
- CORE-07 One rule, one central function; helpers build on it, never beside it. Exports have a second caller.
- CORE-08 Names are specific to the domain; no near-identical exported names.
- CORE-09 Data is passed, not callbacks, unless the callee truly can't decide; no callback threaded more than one level.
- CORE-10 Comments explain why; no restating the code; no ticket number as the only reason.
- CORE-11 Errors follow the repo's pattern and reach the user with a clear message saying what to do next.
- CORE-12 Security: no secrets in code or logs, input validated at trust boundaries, access checked on every new entry point.
- CORE-13 No shortcuts that hide a problem: disabled lint rules, skipped tests, swallowed errors, debug output left in.

This repo
- Guides to read: `CLAUDE.md`, `docs/code-style.md`, and `README.md` when a command or behaviour changes (it documents every command). Error helper: `errorMessage()` in `lib/errors.js`
