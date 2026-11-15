// @ts-check
/**
 * Markdown frontmatter, the way the engine's `fm` reads it: a `---` block at the very top,
 * one `key: value` per line. Shared by the CLI and the dashboard.
 */
import fs from 'node:fs';

const BLOCK = /^---\n([\s\S]*?)\n---/;

/** @param {string} text @param {string} key @returns {string | undefined} */
export function frontmatterValue(text, key) {
  const m = text.match(BLOCK);
  const line = m?.[1].split('\n').find((l) => l.startsWith(`${key}:`));
  return line?.slice(key.length + 1).trim();
}

/** @param {string} file @param {string} key @returns {string | undefined} */
export function readFrontmatter(file, key) {
  if (!fs.existsSync(file)) return undefined;
  return frontmatterValue(fs.readFileSync(file, 'utf8'), key);
}

/** Return text with one frontmatter key set, adding the block if needed. @param {string} text @param {string} key @param {string} value */
export function withFrontmatter(text, key, value) {
  const m = text.match(BLOCK);
  if (!m) return `---\n${key}: ${value}\n---\n\n${text}`;
  const lines = m[1].split('\n');
  const i = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (i >= 0) lines[i] = `${key}: ${value}`;
  else lines.push(`${key}: ${value}`);
  return `---\n${lines.join('\n')}\n---${text.slice(m[0].length)}`;
}

/** Set one frontmatter key in a file, adding the frontmatter block if needed. @param {string} file @param {string} key @param {string} value */
export function setFrontmatter(file, key, value) {
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  fs.writeFileSync(file, withFrontmatter(text, key, value));
}

/** Append a line, making sure the file ends with a newline first. @param {string} file @param {string} line */
export function appendLine(file, line) {
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  fs.writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`);
}

/** Split a document into its frontmatter map and body. @param {string} text */
export function splitFrontmatter(text) {
  const m = text.match(BLOCK);
  /** @type {Record<string, string>} */
  const data = {};
  if (!m) return { data, body: text };
  for (const l of m[1].split('\n')) {
    const i = l.indexOf(':');
    if (i > 0) data[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  return { data, body: text.slice(m[0].length).replace(/^\n+/, '') };
}
