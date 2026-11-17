# Stage skills

These are the non-review skills workflow steps use. Generate each one at
`.claude/skills/<name>/SKILL.md`. The orchestrator's prompt already states the task, the
step's inputs, the decisions it makes and the reply shape. A skill only adds **how this repo
wants it done**. Keep each one under about 20 lines.

The default workflow uses triage, plan and build (and the review skills). The others are
starters for steps you add to a workflow.

## triage
- **Used by:** the Triage step, a fresh read-only session at the start of the run.
- **Purpose:** decide what the task needs: a plan, a person's input before building, an
  architecture review, a person's review at the end. It also gives the builder the
  approach in two or three lines.
- **Include:** the areas that always need a person's look here (for example billing or
  migrations), and what counts as a change to boundaries or the data model in this repo.
  Keep the default of "no": a short, clear task should run end to end.

## plan
- **Used by:** the builder, in the Plan step (when triage decides `plan`).
- **Purpose:** turn the task and its specs into checkable items in the run's `plan.md`
  (not tasks.md), with `### Phase` headings if it needs phases.
- **Include:** how this repo breaks down work (the usual phase order, such as schema →
  backend → frontend) and the item size it expects.

## build
- **Used by:** the builder, in Build and fix steps.
- **Purpose:** how to make a change in this repo: think first, the smallest correct change,
  verified.
- **Include:** the commands and places it may use to verify (scratch scripts, dev servers,
  a test account), what it must not run, and the design rules that are easy to miss here.
  Rules that apply to every session, not only building, still belong in CLAUDE.md.

## commit
- **Used by:** a Commit step, only in workflows that should commit. The default doesn't.
  The step needs `tools: ["Bash(git add *)", "Bash(git commit *)"]`, because the builder's
  tools don't include them.
- **Purpose:** stage the task's files and commit them with a message in this repo's format.
- **Include:** the message format (prefixes, ticket IDs), and files that must never be
  staged.

## architect
- **Used by:** a builder step, for multi-part work.
- **Purpose:** write `architecture.md`.
- **Include:** required sections (context, components and boundaries, data model, API
  shape, phase plan, risks and alternatives considered), plus links to existing ADRs or
  architecture docs the repo keeps and the patterns the repo prefers.

## architecture-review
- **Used by:** a fresh read-only step after the architect step.
- **Purpose:** review `architecture.md` against the spec and the existing code before any
  code is written.
- **Include:** the repo's architectural non-negotiables, the known costly mistakes in
  this repo, and the rule to prefer extending an existing pattern over creating a new one.

## summary
- **Used by:** the builder, before a gate where a person reviews the approach.
- **Purpose:** `summary.md` for a person to review in about five minutes.
- **Include:** the required sections, which are data model changes (in a table: entity,
  field, type, why), migrations and deploy order, how it works (a short paragraph or two),
  deviations from the spec or architecture, risks, and what to look at first. Put
  diagrams in the format the repo uses, such as mermaid.

## test-writing
- **Used by:** a fresh step that may edit.
- **Purpose:** tests derived from the spec.
- **Include:**
  - Test framework, locations and naming.
  - Fixture and factory helpers.
  - The levels to write: unit, integration or e2e, and when each applies.
  - How to run a single test.
  - What not to mock.
  - Repeat the rule: expectations come from the spec, and the code is read only to
    learn how to call it.

## test-review
- **Used by:** a fresh read-only step with `changes: true`.
- **Purpose:** review the tests.
- **Include:**
  - Every spec requirement should have at least one test.
  - Flag hollow tests: no assertions, assertions on mocks, snapshot-only coverage of
    logic, or tests that pass whatever the implementation does.
  - Flag flakiness sources: time, ordering, network.
  - The repo's coverage expectations.
