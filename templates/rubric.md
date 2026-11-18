# Rubric

How this repo's work is scored, by the `shipwise-scorer` agent at the end of every /shipwise run and by
you in /shipwise-retro. Each dimension is scored 1–5, or `n/a` when it doesn't apply. /shipwise-retro compares
the two scores and sharpens an anchor whenever the scorer and you disagree, so this file
gets more accurate with use. Keep each dimension's id: scores.jsonl and the report use it.

Starting point from shipwise. Run /shipwise-setup to make the anchors name this repo's
real screens, modules and conventions, then delete this paragraph.

## spec: Spec conformance
Applies: always.
- 5: Every requirement in the task and its spec is met and verified; nothing unrequested was added.
- 3: A requirement is partly met or unverified, or there are additions nobody asked for.
- 1: A core requirement is missing or built differently from what was asked.

## bugs: Correctness
Applies: always. A bug the user finds weighs more than one a reviewer found and fixed.
- 5: No defects found by the reviews, the tests or the user; edge cases at trust boundaries are handled; every load path the change touches has a passing test.
- 3: Minor defects: an edge case, an unclear error, an input that slips past a guard.
- 1: A main flow is broken, or data can be lost or corrupted.

## design: Design and architecture fit
Applies: always.
- 5: Follows the repo's existing patterns and boundaries; the simplest change that works; nothing duplicated.
- 3: Works, but adds a parallel way of doing something, an abstraction with one caller, or reaches across a boundary.
- 1: Breaks a boundary or a dependency direction the repo relies on, or will need rewriting for the next task.

## ui: UI cohesion
Applies: when the change touches anything a user sees.
- 5: Indistinguishable from the neighbouring screens: design system components and tokens, every state (loading, empty, error), copy in the product's voice, works at phone width.
- 3: Works, but a state is missing, a component is hand-rolled, or it feels different from the screens next to it.
- 1: A user would hesitate, get lost or lose work; it visibly doesn't belong.

## data: Data safety
Applies: when the change touches the schema, migrations, stored data or queries.
- 5: Safe to deploy with old and new code running; indexed; constraints match the business rules.
- 3: Works, but a query is unindexed, a migration locks a table, or a constraint is looser than the rules.
- 1: A deploy could fail or lose data, or old and new code can't run side by side.

## tests: Test value
Applies: when the change has behaviour worth testing.
- 5: Each important requirement has a test that would fail if it broke, including every load path the change touches; no worthless tests.
- 3: Main path covered; an important edge case or requirement isn't; or some tests only restate the code.
- 1: The behaviour that matters is untested, or the tests pass whether or not the code works.
