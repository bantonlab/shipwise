# Code style

shipwise is plain modern JavaScript (ES modules, Node 20+, Node built-ins only), typed with
JSDoc and checked by TypeScript in strict mode. `npm run check` runs `tsc`, the JSDoc check
(`scripts/check-jsdoc.js`) and the tests. `scripts/check-jsdoc.js` is itself a good example of
the style.

## Files

Each file opens with a JSDoc block saying what the module is for, and anything a reader needs
before the code (formats, ownership rules), then the imports:

```js
/**
 * Reads what /shipwise and /shipwise-retro leave in a repo: run folders in progress and
 * scores.jsonl.
 */
import fs from 'node:fs';
```

Group a long file into sections, each opened by a divider and a title:

```js
// ---------------------------------------------------------------------------------------------
// Declared packs: shipwise/packs.json
```

## Functions

Every named function, including helpers declared inside other functions, has a multiline JSDoc
block directly above it: a summary sentence, optionally a paragraph on why or on edge cases,
then a `@param` for each parameter and a `@returns` when it returns a value. Each tag has a
type and a short description after ` - `.

```js
/**
 * The task folder name: SHIPWISE_USER, else git's user.name, made safe for a folder name.
 *
 * Uses the same rule as the shipwise skill, so both find the same folder.
 *
 * @param {string} cwd - Any folder inside the repo.
 * @returns {string} The slug, or "username" when there's nothing usable.
 */
export function userSlug(cwd) {
```

- Options objects get one `@param` per property: `@param {object} [opts] - …` then
  `@param {boolean} [opts.force] - …`.
- Inline callbacks (`runs.map((run) => run.task)`) need no JSDoc. Give a callback a name and a
  block once it's more than a line or two.

## Types

Each type is its own `@typedef` block, with a `@property` line per field:

```js
/**
 * A run in progress, from its run.json.
 *
 * @typedef {object} Run
 * @property {number} task - The task number.
 * @property {string} [status] - running, waiting or review.
 */
```

- Prefer a typed variable (`/** @type {Run[]} */ const runs = [];`) to a cast. Use a cast,
  `/** @type {Run} */ (value)`, only where TypeScript can't follow the logic.
- Read an error with `errorMessage(err)` rather than casting it to `Error`.

## Code

- `const` by default, `let` only when it's reassigned. Optional chaining, `??`, destructuring,
  template literals, `node:` imports.
- **Clear names.** `root`, `run`, `skill`, `entry`, not `r`, `s`, `e`. One-letter names only
  for short-lived loop indices.
- **One idea per line.** Lines stay under about 100 characters. Break long template strings,
  argument lists and chains across lines. A `for` or `if` whose body is more than a short
  call gets braces.
- **No nested ternaries.** Use `if`/`else`, an early return, or a lookup object.
- **Space between steps.** A blank line between the logical steps of a function (gather,
  decide, write), and before its final `return` when the function has more than one step.
- **Comments say why, not what.** Explain a non-obvious choice, an edge case or a trade-off.
  Don't narrate what the code already says.
