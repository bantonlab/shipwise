---
name: shp-test-writing
description: Write a few valuable tests from the spec, not from the implementation. Used by shipwise workflows (the test step) and by hand.
---

- Write few tests. Each one must be able to fail for a reason someone would want to know about.
- Unit-test only logic with many edge cases that could plausibly break: dates and recurrence, parsing, normalization, layout, money.
- Don't unit-test straightforward code.
- Prefer a small number of integration tests against the real database or service; they catch more than many unit tests.
- Take expected behaviour from the spec's numbered requirements; read code only to learn how to call it. Name the requirement in the test.
- Mock only what you must (network, clock); never the code under test.
- Keep runs bounded: a handful of records, one page.
- Run what you wrote. A failure that matches the spec is an implementation bug: report it, don't bend the test.

This repo
- Framework and location: `node:test` with `node:assert/strict`, in `test/*.test.js`. Helpers in `test/helpers.js`: `tempRepo()` for a throwaway git repo, `cli(cwd, args, env, input)` to run the CLI. Set `SHIPWISE_USER` so task folders are predictable
- Run one test: `node --test test/<file>.test.js`
