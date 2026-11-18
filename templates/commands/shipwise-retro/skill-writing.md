# Writing skills

The models already know general engineering practice, and their system prompt covers
building well. A generated skill earns its tokens only with **what's specific to this
repo**. If a check would apply to any codebase, delete it unless this repo has a history of
getting it wrong.

## Rules

1. **Keep it short.** Review skills have 10–30 checks. Stage skills have 20 lines or fewer.
   A check that a test, a type or a lint rule could enforce belongs there instead: a skill
   is for what only judgment can see. When a test replaces a check, delete the check.
2. **Write checks, not tutorials.** Each check is one line that a reviewer can verify
   against the diff.
3. **Name real things.** Use real paths, helpers, components, tokens, commands and
   values: "Spacing uses `space.*` from `packages/ui/tokens.ts`; the scale is 4/8/12/16/24/32",
   not "use consistent spacing".
4. **Give each check a stable ID**, such as `FE-07`. Review feedback cites the ID, so you
   can later see which checks fire and which never do.
5. **Point to the source of truth instead of copying it.** Write "Compare against
   `docs/api-conventions.md`" rather than pasting the document in.
6. **Leave out output format and process.** The `shipwise-reviewer` and `shipwise-tester` agents
   define how findings and results are reported, so skills don't repeat them.
7. **Leave out shared facts.** Deployment topology and environments go in CLAUDE.md,
   which every session loads.
8. **Edit only `shipwise/skills/`.** A pack's original is overridden there first
   (`./shipwise/cli override <name>`), then edited like any other repo skill.
9. **Write the description for choosing, not marketing.** Describe what the skill reviews
   and when it applies. `/shipwise` picks review skills by reading their descriptions, so the
   description and Scope line decide whether a skill runs.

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

## Rubric anchors

`shipwise/rubric.md` is scored by a fresh agent that sees only the code, the review
findings and the test report. An anchor works when two scorers given the same change would
pick the same number.

- **Describe evidence, not effort.** "An input that slips past a guard" can be checked;
  "carefully handles edge cases" can't.
- **Name this repo's things:** the reference screens for `ui`, the boundaries for `design`, the
  deploy order for `data`.
- **Sharpen the anchor the scorer misread.** When /shipwise-retro finds a gap between the scorer and
  the user, move the deciding evidence into the anchor the user's score points to. Don't add
  a new dimension for it.
- **Keep the ids.** scores.jsonl and the report track each dimension by its id, so rename a
  dimension's title freely but never its id.
