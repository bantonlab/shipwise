/**
 * The command a repo's /shipwise calls shipwise's CLI with, pinned to the version that set the
 * repo up. Setup writes it into the installed commands in place of {{SHIPWISE_CLI}}, so the
 * instructions and the code that follows them always match, and npx reuses its local copy
 * instead of fetching main again. Running setup from a newer version upgrades both.
 */
import fs from 'node:fs';
import path from 'node:path';
import { NPX } from './flow.js';

/** What the command templates say where the pinned command goes. */
export const CLI_PLACEHOLDER = '{{SHIPWISE_CLI}}';

const GITHUB_COMMIT = /github\.com[/:]bantonlab\/shipwise(?:\.git)?#([0-9a-f]{40})$/;

/**
 * Quotes a path for a POSIX shell when it needs it.
 *
 * @param {string} text - The path.
 * @returns {string} The path, quoted if it has anything but safe characters.
 */
function quote(text) {
  return /^[\w./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

/**
 * Where npx resolved this package from, read from the lockfile npx keeps next to its copy.
 *
 * @param {string} pkgDir - This package's folder.
 * @returns {string | null} The resolved spec, or null when it didn't come from npx or npm.
 */
function resolvedFrom(pkgDir) {
  if (path.basename(path.dirname(pkgDir)) !== 'node_modules') return null;
  try {
    const lockFile = path.join(pkgDir, '..', '..', 'package-lock.json');
    const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    return lock.packages?.[`node_modules/${path.basename(pkgDir)}`]?.resolved ?? null;
  } catch {
    return null;
  }
}

/**
 * The pinned command for this copy of shipwise.
 *
 * - from GitHub through npx: `npx -y github:bantonlab/shipwise#<commit>`
 * - from npm: `npx -y shipwise@<version>`
 * - from a checkout: `node <checkout>/bin/shipwise.js`, for working on shipwise itself
 * - anything else: the unpinned npx command
 *
 * @param {string} pkgDir - This package's folder.
 * @param {string} version - Its version, from package.json.
 * @returns {string} The command.
 */
export function pinnedCli(pkgDir, version) {
  const resolved = resolvedFrom(pkgDir);
  const commit = resolved?.match(GITHUB_COMMIT)?.[1];
  if (commit) return `${NPX}#${commit}`;
  if (resolved?.startsWith('https://registry.npmjs.org/')) return `npx -y shipwise@${version}`;
  const checkout = fs.existsSync(path.join(pkgDir, '.git'));
  if (checkout) return `node ${quote(path.join(pkgDir, 'bin', 'shipwise.js'))}`;

  return NPX;
}
