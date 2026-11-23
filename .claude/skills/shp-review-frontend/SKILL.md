---
name: shp-review-frontend
description: Review UI changes for user experience, design system use, states, accessibility, i18n and client performance.
---

- FE-01 Walk through it as the person using it: where they came from, their next action. Flag hesitation, guessing, surprise, lost work or copy that sounds like software talking.
- FE-02 Defaults are already right; a failure tells the person what to do next.
- FE-03 Every data-driven view handles loading, empty, error and disabled.
- FE-04 Uses the design system's components and tokens; no raw colours, spacing or near-duplicate components. Works in light and dark.
- FE-05 Matches neighbouring screens; works at phone width.
- FE-07 Conditions are computed before rendering; no nested conditional expressions in markup.
- FE-08 Keyboard path, labels and focus management work.
- FE-09 Large new features load lazily, so the main bundle doesn't grow; follow the framework's rules for stable callbacks and memoization.
- FE-10 No unsafe HTML injection or style mutation through the DOM; no secrets in client code.

This repo
- Design system: `ui/src/components/ui.jsx`. Tokens: CSS variables in `ui/src/index.css`, on `:root` and `.dark`. No translation layer
- The page runs under a strict CSP (`script-src 'self'`, `style-src 'self'`, `font-src 'self'`): no inline `<script>` or `<style>`, no CDN fonts or assets; everything is bundled
