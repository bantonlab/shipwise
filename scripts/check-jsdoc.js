/**
 * Checks that every function in the codebase is documented the same way.
 *
 * TypeScript validates the types written in JSDoc, but it doesn't require the JSDoc to be
 * there. This fills that gap. Every named function (a function declaration, or a function or
 * arrow assigned to a const) must have a multiline JSDoc block directly above it with:
 *
 * - a summary line,
 * - one `@param` per parameter, with a type,
 * - a `@returns` with a type when the function returns a value.
 *
 * A `@typedef` gets its own multiline block. Inline callbacks (`list.map((x) => …)`) and
 * one-line `@type` casts are exempt.
 *
 * Usage: node scripts/check-jsdoc.js   (exits 1 and lists every problem)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIRS = ['bin', 'lib', 'scripts', 'templates/hooks', 'test', 'ui'];
const EXTENSIONS = new Set(['.js', '.mjs', '.jsx']);
// built or installed code, not ours
const SKIP = /(^|[\\/])(dist|node_modules)([\\/]|$)/;

/**
 * A named function found in the syntax tree.
 *
 * @typedef {object} NamedFunction
 * @property {ts.SignatureDeclaration} fn - The function itself.
 * @property {ts.Node} docHost - The node its JSDoc attaches to (the declaration).
 * @property {string} name - Its name.
 */

/**
 * Every JavaScript file the check covers, relative to the repo root.
 *
 * @returns {string[]} The file paths, sorted.
 */
function sourceFiles() {
  return DIRS.flatMap((dir) => {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) return [];

    return fs.readdirSync(abs, { recursive: true, encoding: 'utf8' })
      .filter((file) => EXTENSIONS.has(path.extname(file)) && !SKIP.test(file))
      .map((file) => path.join(dir, file));
  }).sort();
}

/**
 * The function a node defines, with the node its JSDoc attaches to, or null when the node
 * isn't a named function.
 *
 * @param {ts.Node} node - Any node in the syntax tree.
 * @returns {NamedFunction | null} The function, or null.
 */
function namedFunction(node) {
  if (ts.isFunctionDeclaration(node) && node.name) {
    return { fn: node, docHost: node, name: node.name.text };
  }
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
    const init = node.initializer;
    if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
      return { fn: init, docHost: node, name: node.name.text };
    }
  }
  return null;
}

/**
 * Whether a function returns a value: an expression-bodied arrow, or a `return <value>` in its
 * own body (not in a function nested inside it).
 *
 * @param {ts.SignatureDeclaration} fn - The function to inspect.
 * @returns {boolean} True when it returns a value.
 */
function returnsValue(fn) {
  if (ts.isArrowFunction(fn) && !ts.isBlock(fn.body)) return true;

  let found = false;
  /**
   * Looks for `return <value>`, without descending into nested functions.
   *
   * @param {ts.Node} node - The node to search.
   */
  const visit = (node) => {
    if (found || ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression) found = true;
    else ts.forEachChild(node, visit);
  };
  const body = /** @type {{ body?: ts.Node }} */ (fn).body;
  if (body) ts.forEachChild(body, visit);
  return found;
}

/**
 * The problems with one file's JSDoc.
 *
 * @param {string} file - The file, relative to the repo root.
 * @returns {string[]} One line per problem, as `file:line: message`.
 */
function checkFile(file) {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  /** @type {string[]} */
  const problems = [];

  /**
   * Records a problem at a node's line.
   *
   * @param {ts.Node} node - Where the problem is.
   * @param {string} message - What's wrong.
   */
  const report = (node, message) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    problems.push(`${file}:${line + 1}: ${message}`);
  };

  /**
   * Checks one node and everything under it.
   *
   * @param {ts.Node} node - The node to check.
   */
  const visit = (node) => {
    const found = namedFunction(node);
    if (found) checkFunction(found);
    ts.forEachChild(node, visit);
  };

  /**
   * Checks a named function's JSDoc block.
   *
   * @param {NamedFunction} found - The function.
   */
  const checkFunction = ({ fn, docHost, name }) => {
    const docs = ts.getJSDocCommentsAndTags(docHost).filter(ts.isJSDoc);
    const doc = docs.at(-1);
    if (!doc) {
      report(docHost, `${name}: needs a JSDoc block`);
      return;
    }
    if (!doc.getText(source).startsWith('/**\n')) {
      report(docHost, `${name}: JSDoc should be a multiline block`);
    }
    if (!ts.getTextOfJSDocComment(doc.comment)?.trim()) {
      report(docHost, `${name}: JSDoc needs a summary line`);
    }

    const tags = doc.tags ?? [];
    const params = tags
      .flatMap((tag) => (ts.isJSDocParameterTag(tag) ? [tag] : []))
      .filter((tag) => !tag.name.getText(source).includes('.'));
    fn.parameters.forEach((param, i) => {
      const tag = ts.isIdentifier(param.name)
        ? params.find((t) => t.name.getText(source) === param.name.getText(source))
        : params[i];
      if (!tag) {
        report(param, `${name}: no @param for ${param.name.getText(source)}`);
      } else if (!tag.typeExpression) {
        report(tag, `${name}: @param ${tag.name.getText(source)} needs a type`);
      }
    });

    const returns = tags.flatMap((tag) => (ts.isJSDocReturnTag(tag) ? [tag] : []))[0];
    if (returnsValue(fn) && !returns) {
      report(docHost, `${name}: returns a value but has no @returns`);
    }
    if (returns && !returns.typeExpression) report(returns, `${name}: @returns needs a type`);
  };

  visit(source);

  // typedefs: one per block, each block multiline
  for (const match of text.matchAll(/\/\*\*[\s\S]*?\*\//g)) {
    const block = match[0];
    const count = (block.match(/@typedef\b/g) ?? []).length;
    if (!count) continue;

    const line = text.slice(0, match.index).split('\n').length;
    if (count > 1) problems.push(`${file}:${line}: put each @typedef in its own JSDoc block`);
    if (!block.startsWith('/**\n')) {
      problems.push(`${file}:${line}: @typedef JSDoc should be a multiline block`);
    }
  }

  return problems;
}

const problems = sourceFiles().flatMap(checkFile);
for (const problem of problems) console.error(problem);

if (problems.length) {
  console.error(`\n${problems.length} JSDoc problem${problems.length === 1 ? '' : 's'}.`);
  process.exit(1);
}
console.log('JSDoc: every function is documented.');
