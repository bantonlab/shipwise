# Stage skills

These are the non-review skills the pipeline uses. Generate each one at
`.claude/skills/<name>/SKILL.md`. The orchestrator's prompt already states the inputs,
the outputs and the reply schema. A skill only adds **how this repo wants it done**. Keep
each one under about 20 lines.

## plan
- **Used by:** the builder, at the start of its session.
- **Purpose:** turn the spec into phased tasks and classify the work.
- **Include:** how this repo breaks down work (the usual phase order, such as schema →
  backend → frontend), the task granularity it expects, and what counts as "multi-phase"
  (for example more than one deployable change, or work across several apps) and as a
  "data model change" (any migration, or a new persisted field).

## architect
- **Used by:** the builder, for multi-phase work.
- **Purpose:** write `architecture.md`.
- **Include:** required sections (context, components and boundaries, data model, API
  shape, phase plan, risks and alternatives considered), plus links to existing ADRs or
  architecture docs the repo keeps and the patterns the repo prefers.

## architecture-review
- **Used by:** a fresh reviewer.
- **Purpose:** review `architecture.md` against the spec and the existing code before any
  code is written.
- **Include:** the repo's architectural non-negotiables, the known costly mistakes in
  this repo, and the rule to prefer extending an existing pattern over creating a new one.

## adjudicate
- **Used by:** a fresh session after each review round.
- **Purpose:** verify, merge duplicate and filter findings from parallel reviewers.
- **Include:**
  - The severity definitions:
    - blocker: wrong behavior, data loss, security issue, or a broken deploy
    - major: likely bug, or a violated repo rule with real consequences
    - minor: a convention issue
    - nit: style
  - Reject any finding you can't point to in the actual code.
  - Reject style preferences that no rule backs.
  - When two findings describe the same problem, keep the one with the higher severity.
  - Escalate only for spec ambiguity, product trade-offs, or risk the code can't settle.

## summary
- **Used by:** the builder, before the data model gate.
- **Purpose:** `summary.md` for a person to review in about five minutes.
- **Include:** the required sections, which are data model changes (in a table: entity,
  field, type, why), migrations and deploy order, how it works (a short paragraph or two),
  deviations from the spec or architecture, risks, and what to look at first. Put
  diagrams in the format the repo uses, such as mermaid.

## test-writing
- **Used by:** a fresh writer.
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
- **Used by:** a fresh reviewer.
- **Purpose:** review the tests.
- **Include:**
  - Every spec requirement should have at least one test.
  - Flag hollow tests: no assertions, assertions on mocks, snapshot-only coverage of
    logic, or tests that pass whatever the implementation does.
  - Flag flakiness sources: time, ordering, network.
  - The repo's coverage expectations.

## retro
- **Used by:** a fresh writer after QA sign-off.
- **Purpose:** consolidate `suggestions.md` into a short checklist for the person to choose
  from. It never edits CLAUDE.md or skills; `learn_apply` does that after the gate.
- **Include:**
  - Map each `[qa]` task to the bundle or stage skill that should have caught it.
  - Apply the CLAUDE.md Suggestions rules strictly. Generalise each item, or drop it.
    Feature-specific behavior becomes a suggested test or nothing.
  - Merge near-duplicates. Drop anything the target file already covers. Prefer sharpening
    an existing line over adding a new one.
  - Choose the target: CLAUDE.md for rules about all work, a skill for rules only one
    discipline or stage needs.
  - Skip issues that are purely product taste.
  - Aim for a short list. Five strong suggestions are better than fifteen weak ones.

## build
- **Used by:** the builder, in Build and fix steps.
- **Purpose:** how to make a change in this repo: think first, the smallest correct change,
  verified.
- **Include:** the commands and places it may use to verify (scratch scripts, dev servers,
  a test account), what it must not run, and the design rules that are easy to miss here.
  Rules that apply to every session, not only building, still belong in CLAUDE.md.
