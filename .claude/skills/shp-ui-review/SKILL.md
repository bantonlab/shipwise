---
name: shp-ui-review
description: Review the UI a change touches by looking at it running, as the person using it would, and fix what's clearly wrong. Used by shipwise workflows after building, and by hand.
---

- If the change touches no UI (screens, components, styles, copy), say so and stop.
- Start the app the way "This repo" says and open each screen the change touches. If you can't run it (no browser tool, no dev server), review the code instead and say so.
- Walk it as the person using it: where they arrive from, their next action. Note hesitation, guessing, surprise, lost work, and copy that sounds like software talking.
- Check each touched view's states: loading, empty, error, disabled, long text, phone width.
- Check it against neighbouring screens and the design system: components, tokens, spacing, type.
- Check the keyboard path, labels and focus.
- Fix what's clearly wrong and small. List the rest, and anything that's a judgment call, for the person reviewing.
- Report: the screens you looked at and how (running or code only), what you fixed, and what's left for the person, each with where to look.

This repo
- Run it: `npm run dev`, then http://127.0.0.1:5173 (it signs itself in; no login). If 5173 is taken, someone else's dev server may be on it: don't stop it, use `PORT=5174 npm run dev`
- Tabs: `#/workflows/build` (the canvas), `#/runs`, `#/sessions`. Check light and dark (the button at the top right) and phone width
- Design system: `ui/src/components/ui.jsx` (Button, Input, Badge, Segmented …), tokens in `ui/src/index.css`. Reference screen: the Workflows canvas and its inspector
