---
name: shp-test-review
description: Review the tests in a change for value, spec coverage and flakiness, and flag worthless ones for deletion. Use when a change adds or edits tests.
---

- TEST-01 Each important requirement has a test that fails if it breaks.
- TEST-02 Flag for deletion tests that only: assert a constant equals its own literal; list fields that exist in a schema; grep a text for a phrase written in that same text; check type or "is defined" with no behaviour; repeat another test's assertion.
- TEST-03 If the only way to break a test is to edit the data it reads, it's documentation, not a test.
- TEST-04 Flag unit tests of straightforward code with no real edge cases.
- TEST-05 Flag names that claim more than the body checks.
- TEST-06 Keep: real logic (branching, ordering, normalization, error paths), sync checks where drift is silent, state read back after the real write.
- TEST-07 Time, ordering, randomness and network are controlled.

This repo
- Coverage expectations: every CLI command a person or `/shipwise` runs has a case in `test/cli.test.js` or its module's test; every engine transition and stop state in `test/engine.test.js`; every server check (Host, token, Origin, CSP, write paths) in `test/ui.test.js`
