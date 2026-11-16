# Writing the generated skills

The models already know general engineering practice, and their system prompt covers
building well. A generated skill earns its tokens only with **what's specific to this
repo**. If a check would apply to any codebase, delete it unless this repo has a history of
getting it wrong.

## Rules

1. **Keep it short.** Review skills have 10–30 checks. Stage skills have 20 lines or fewer.
2. **Write checks, not tutorials.** Each check is one line that a reviewer can verify
   against the diff.
3. **Name real things.** Use real paths, helpers, components, tokens, commands and
   values: "Spacing uses `space.*` from `packages/ui/tokens.ts`; the scale is 4/8/12/16/24/32",
   not "use consistent spacing".
4. **Give each check a stable ID**, such as `FE-07`. Review feedback cites the ID, so you
   can later see which checks fire and which never do.
5. **Point to the source of truth instead of copying it.** Write "Compare against
   `docs/api-conventions.md`" rather than pasting the document in.
6. **Leave out output format and process.** The orchestrator's prompt and `--json-schema`
   define the reply (outcome, feedback, decisions), so skills don't repeat them.
7. **Leave out shared facts.** Deployment topology and environments go in CLAUDE.md,
   which every session loads.
8. **Write the description for choosing, not marketing.** Describe what the skill reviews
   and when it applies. A review step can list several skills and the reviewer uses the
   ones whose area the change touches, so the description and Scope line decide that.

## Review skill skeleton

```markdown
---
name: review-frontend
description: Review a frontend change in this repo for design system, component reuse, measurements, UI states, accessibility and client-side risks.
---

Scope: files under apps/web/ and packages/ui/. Out of scope: backend, data, infra.

Where to look
- Tokens: packages/ui/src/tokens.ts. Components: packages/ui/src/components/
- Screens to compare for cohesion: apps/web/src/routes/settings/*

Checks
- FE-01 No raw hex, px or font values in components; tokens only.
- FE-02 Use <DataTable>, <FormField> and <Modal> from packages/ui; flag local reimplementations.
- FE-03 Spacing uses the 4/8/12/16/24/32 scale; touch targets are at least 44px.
- FE-04 Every query-backed view handles loading, empty and error with <AsyncBoundary>.
- FE-05 Dialogs trap focus and return it on close (use <Modal>, never a bespoke overlay).
- FE-06 User-facing strings go through t(); no string literals in JSX.
- FE-07 No dangerouslySetInnerHTML without sanitize() from lib/html.
- ...
```

## Stage skill skeleton

```markdown
---
name: summary
description: Write sgb-orchestrator/tasks/<user>/runs/task-<N>/summary.md for human review of the data model and the overall approach.
---

Sections, in order:
1. Data model changes: table of entity | field | type | nullable | why
2. Migrations and deploy order
3. How it works (at most two paragraphs, plus a mermaid diagram if there are more than 3 components)
4. Deviations from the spec or architecture.md
5. Risks, and what to review first
Keep it under one screen. Link to files; don't paste code.
```
