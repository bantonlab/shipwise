---
name: review-frontend
description: Review staged UI changes for user experience, design system use, states, accessibility, i18n and client performance.
---

Starting point from sgb-orchestrator. Fill in "This repo" for this codebase, then delete this line.

- FE-01 Walk through it as the person using it: where they came from, their next action. Flag hesitation, guessing, surprise, lost work or copy that sounds like software talking.
- FE-02 Defaults are already right; a failure tells the person what to do next.
- FE-03 Every data-driven view handles loading, empty, error and disabled.
- FE-04 Uses the design system's components and tokens; no raw colours, spacing or near-duplicate components.
- FE-05 Matches neighbouring screens; works at phone width.
- FE-06 All display text goes through the translation function as literal keys.
- FE-07 Conditions are computed before rendering; no nested conditional expressions in markup.
- FE-08 Keyboard path, labels and focus management work.
- FE-09 Large new features load lazily, so the main bundle doesn't grow; follow the framework's rules for stable callbacks and memoization.
- FE-10 No unsafe HTML injection or style mutation through the DOM; no secrets in client code.

This repo
- Design system: <path>. Theme or tokens: <path>. Translation: <function>
