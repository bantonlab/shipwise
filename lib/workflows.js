/**
 * The repo's Claude Code workflows: one script each in .claude/workflows/<file>.js, as the
 * Workflow tool runs them (`export const meta = {…}`, then agent(), parallel(), pipeline(),
 * phase(), log() and workflow() calls).
 *
 * This module lists, reads, checks and writes those files. It never runs one: scripts are only
 * compiled to find syntax errors, and `meta` (a pure literal, as the Workflow tool requires) is
 * evaluated in an empty context with nothing to call.
 *
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { errorMessage } from './errors.js';

/** Where the workflows live, relative to the repo root. */
export const WORKFLOWS_DIR = '.claude/workflows';

/** A workflow file name: lowercase letters, digits, "-" and "_", ending in .js. */
const FILE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}\.js$/;

/** What a script's body can call: the Workflow tool's hooks. */
const HOOKS = ['agent', 'parallel', 'pipeline', 'phase', 'log', 'workflow', 'args', 'budget'];

/**
 * What the checks found. A script with errors won't run; warnings are worth a look.
 *
 * @typedef {object} Check
 * @property {string[]} errors - Problems that stop it running.
 * @property {string[]} warnings - Things that run but probably aren't meant.
 */

/**
 * A workflow's meta, as the Workflow tool reads it.
 *
 * @typedef {object} Meta
 * @property {string} [name] - Its name.
 * @property {string} [description] - One line on what it does.
 * @property {string} [whenToUse] - When to run it, and what args it takes.
 * @property {{ title: string, detail?: string, model?: string }[]} [phases] - Its phases.
 */

/**
 * One call in a script, for the outline.
 *
 * @typedef {object} OutlineItem
 * @property {'phase' | 'agent' | 'parallel' | 'pipeline' | 'workflow' | 'log'} kind - The hook.
 * @property {number} line - Its line, from 1.
 * @property {string} text - The phase title, the label or prompt start, or the log text.
 */

/**
 * A workflow file in the list.
 *
 * @typedef {object} WorkflowSummary
 * @property {number} number - Its place in the list, from 1: what `/shipwise <number>` runs.
 * @property {string} file - Its file name.
 * @property {string} name - meta.name, or the file name without .js.
 * @property {string} description - meta.description.
 * @property {number} errors - How many errors the checks found.
 */

/**
 * A workflow as read, with everything the editor needs.
 *
 * @typedef {object} Workflow
 * @property {string} file - Its file name.
 * @property {string} path - Its path, relative to the repo root.
 * @property {string} code - The script.
 * @property {Meta | null} meta - Its meta, or null when it can't be read.
 * @property {OutlineItem[]} outline - Its calls, in order.
 * @property {Check} check - What the checks found.
 */

// ---------------------------------------------------------------------------------------------
// Files

/**
 * Whether a string is a usable workflow file name.
 *
 * @param {unknown} file - The name to check.
 * @returns {file is string} True for "name.js" in lowercase letters, digits, "-" and "_".
 */
export function isWorkflowFile(file) {
  return typeof file === 'string' && FILE_NAME.test(file);
}

/**
 * A workflow file's absolute path, or an error for a name that isn't one.
 *
 * @param {string} root - The repo root.
 * @param {string} file - The file name.
 * @returns {string} The path.
 */
function filePath(root, file) {
  if (!isWorkflowFile(file)) {
    throw new Error(`"${file}" isn't a workflow file name (lowercase, digits, - and _, ending .js)`);
  }
  return path.join(root, WORKFLOWS_DIR, file);
}

/**
 * The repo's workflow files, sorted by name.
 *
 * @param {string} root - The repo root.
 * @returns {string[]} The file names.
 */
function workflowFiles(root) {
  try {
    return fs.readdirSync(path.join(root, WORKFLOWS_DIR)).filter(isWorkflowFile).sort();
  } catch {
    return [];
  }
}

/**
 * The repo's workflows, numbered in file-name order, as `/shipwise <number>` counts them.
 *
 * @param {string} root - The repo root.
 * @returns {WorkflowSummary[]} One per file.
 */
export function listWorkflows(root) {
  return workflowFiles(root).map((file, index) => {
    const workflow = readWorkflow(root, file);
    return {
      number: index + 1,
      file,
      name: workflow.meta?.name ?? file.slice(0, -3),
      description: workflow.meta?.description ?? '',
      errors: workflow.check.errors.length,
    };
  });
}

/**
 * Reads a workflow script: its code, meta, outline and checks.
 *
 * @param {string} root - The repo root.
 * @param {string} file - The file name.
 * @returns {Workflow} The workflow.
 */
export function readWorkflow(root, file) {
  const code = fs.readFileSync(filePath(root, file), 'utf8');

  return {
    file,
    path: path.posix.join(WORKFLOWS_DIR, file),
    code,
    meta: safeMeta(code),
    outline: outline(code),
    check: checkScript(code),
  };
}

/**
 * Writes a workflow script, after checking it.
 *
 * @param {string} root - The repo root.
 * @param {string} file - The file name.
 * @param {string} script - The script.
 * @returns {Workflow} The workflow as written.
 * @throws {Error} When the name is invalid, or the script has errors.
 */
export function saveWorkflow(root, file, script) {
  const target = filePath(root, file);
  if (typeof script !== 'string') throw new Error('send the script');

  const { errors } = checkScript(script);
  if (errors.length) throw new Error(`not saved: ${errors.join('; ')}`);

  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, script.endsWith('\n') ? script : `${script}\n`);

  return readWorkflow(root, file);
}

/**
 * Deletes a workflow's file.
 *
 * @param {string} root - The repo root.
 * @param {string} file - The file name.
 */
export function deleteWorkflow(root, file) {
  fs.rmSync(filePath(root, file), { force: true });
}

// ---------------------------------------------------------------------------------------------
// Meta

/**
 * The text of the `meta` literal: everything from its opening brace to the matching close,
 * skipping braces inside strings, template literals and comments.
 *
 * @param {string} code - The script.
 * @returns {string} The literal.
 * @throws {Error} When the script doesn't start its meta the way the Workflow tool requires.
 */
export function metaLiteral(code) {
  const start = code.match(/^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*export const meta\s*=\s*\{/);
  if (!start) throw new Error('the script must begin with `export const meta = {…}`');

  const open = start[0].length - 1;
  let depth = 0;
  for (let at = open; at < code.length; at += 1) {
    const char = code[at];
    if (char === '"' || char === "'" || char === '`') {
      at = skipString(code, at);
    } else if (char === '/' && code[at + 1] === '/') {
      at = code.indexOf('\n', at);
      if (at < 0) break;
    } else if (char === '/' && code[at + 1] === '*') {
      at = code.indexOf('*/', at) + 1;
      if (at <= 0) break;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) return code.slice(open, at + 1);
    }
  }

  throw new Error('`meta` is never closed');
}

/**
 * Where a string or template literal that starts at an index ends.
 *
 * @param {string} code - The script.
 * @param {number} at - The index of the opening quote.
 * @returns {number} The index of the closing quote, or the end of the script.
 */
function skipString(code, at) {
  const quote = code[at];
  for (let index = at + 1; index < code.length; index += 1) {
    if (code[index] === '\\') index += 1;
    else if (code[index] === quote) return index;
  }

  return code.length;
}

/**
 * What makes a literal impure: a call, a spread or a template interpolation. Variables need no
 * check here, because the literal is evaluated with nothing in scope.
 *
 * @param {string} literal - The meta literal.
 * @returns {string} What was found, or '' when it's pure.
 */
function impurity(literal) {
  for (let at = 0; at < literal.length; at += 1) {
    const char = literal[at];
    if (char === '"' || char === "'" || char === '`') {
      const end = skipString(literal, at);
      if (char === '`' && literal.slice(at, end).includes('${')) return 'a ${…} interpolation';
      at = end;
    } else if (char === '(') {
      return 'a call';
    } else if (literal.startsWith('...', at)) {
      return 'a spread';
    }
  }

  return '';
}

/**
 * A script's meta, evaluated with nothing in scope, so only a pure literal works.
 *
 * @param {string} code - The script.
 * @returns {Meta} The meta.
 * @throws {Error} When it's missing, or isn't a pure literal.
 */
export function parseMeta(code) {
  const literal = metaLiteral(code);
  const impure = impurity(literal);
  if (impure) throw new Error(`meta must be a pure literal (no variables or calls): it has ${impure}`);
  try {
    return vm.runInNewContext(`(${literal})`, Object.create(null), { timeout: 50 });
  } catch (err) {
    throw new Error(`meta must be a pure literal (no variables or calls): ${errorMessage(err)}`);
  }
}

/**
 * A script's meta, or null when it can't be read.
 *
 * @param {string} code - The script.
 * @returns {Meta | null} The meta.
 */
function safeMeta(code) {
  try {
    return parseMeta(code);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Checks and the outline

/**
 * Checks a script the way the Workflow tool would load it, without running it.
 *
 * @param {string} code - The script.
 * @returns {Check} What the checks found.
 */
export function checkScript(code) {
  /** @type {Check} */
  const check = { errors: [], warnings: [] };

  /** @type {Meta | null} */
  let meta = null;
  try {
    meta = parseMeta(code);
  } catch (err) {
    check.errors.push(errorMessage(err));
  }
  if (meta) {
    if (typeof meta.name !== 'string' || !meta.name.trim()) check.errors.push('meta needs a name');
    if (typeof meta.description !== 'string' || !meta.description.trim()) {
      check.errors.push('meta needs a one-line description');
    }
  }

  // the body runs inside an async function with the hooks as its parameters, so compiling it
  // that way finds syntax errors (TypeScript annotations included) without running anything
  const body = code.replace(/export const meta\s*=/, 'const meta =');
  try {
    new vm.Script(`(async function (${HOOKS.join(', ')}) {\n${body}\n})`, { filename: 'workflow.js' });
  } catch (err) {
    check.errors.push(`syntax: ${errorMessage(err)}`);
  }

  for (const [pattern, what] of /** @type {[RegExp, string][]} */ ([
    [/\bDate\.now\(\)/, 'Date.now()'],
    [/\bMath\.random\(\)/, 'Math.random()'],
    [/\bnew Date\(\s*\)/, 'new Date()'],
  ])) {
    if (pattern.test(code)) {
      check.errors.push(`${what} throws in a workflow (it would break resume); pass times in args`);
    }
  }
  if (/\brequire\(|\bimport\s*\(|^\s*import\s/m.test(code)) {
    check.errors.push('workflows can\'t import or require anything');
  }

  const titles = new Set((meta?.phases ?? []).map((phase) => phase?.title));
  for (const item of outline(code)) {
    if (item.kind === 'phase' && !titles.has(item.text)) {
      check.warnings.push(`line ${item.line}: phase('${item.text}') has no entry in meta.phases`);
    }
  }
  if (!outline(code).some((item) => ['agent', 'parallel', 'pipeline', 'workflow'].includes(item.kind))) {
    check.warnings.push('it never calls agent(), so it does no work');
  }

  return check;
}

/**
 * The hook calls in a script, in order, for the outline diagram. Read from the text, so it
 * shows calls inside loops and callbacks once each.
 *
 * @param {string} code - The script.
 * @returns {OutlineItem[]} The calls.
 */
export function outline(code) {
  /** @type {OutlineItem[]} */
  const items = [];
  const lines = code.split('\n');

  lines.forEach((text, index) => {
    if (text.trimStart().startsWith('//')) return;
    for (const match of text.matchAll(/\b(phase|agent|parallel|pipeline|workflow|log)\(/g)) {
      // a method of something else (results.log(…)) isn't a hook
      const before = text[(match.index ?? 0) - 1];
      if (before === '.') continue;

      const kind = /** @type {OutlineItem['kind']} */ (match[1]);
      const rest = text.slice((match.index ?? 0) + match[0].length);
      items.push({ kind, line: index + 1, text: describeCall(kind, rest) });
    }
  });

  return items;
}

/**
 * A short description of a call, from the text after its opening parenthesis.
 *
 * @param {OutlineItem['kind']} kind - The hook.
 * @param {string} rest - The rest of the line.
 * @returns {string} The phase title, label, prompt start or log text, or ''.
 */
function describeCall(kind, rest) {
  // a string's text runs to its unescaped closing quote, or the end of the line
  const label = rest.match(/label:\s*(['"`])((?:\\.|(?!\1).)*)\1/)?.[2];
  const first = rest.match(/^\s*(['"`])((?:\\.|(?!\1).)*)/)?.[2];
  const text = kind === 'agent' || kind === 'workflow' ? label ?? first : first;

  return (text ?? '').replace(/\$\{[^}]*\}/g, '…').replace(/\\(.)/g, '$1');
}
