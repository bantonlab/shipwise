/**
 * Which shipwise a repo uses, and where it lives on this machine.
 *
 * A repo records the version it uses in .claude/shipwise/installed.json, as a spec:
 * `github:bantonlab/shipwise#<commit>`, or `<version>` once it's on npm. Each version is
 * installed once per machine, in ~/.claude/shipwise/<id>/ (the commit or the version), so
 * several repos can use different versions. The repo's /shipwise commands call
 * `node "$HOME/.claude/shipwise/<id>/bin/shipwise.js"`, so a run never goes to the network, and
 * `npx github:bantonlab/shipwise` hands off to the recorded version (bin/shipwise.js).
 *
 * Why not pin npx itself: npx fetches a commit-pinned git spec again on every call, and then
 * fails packing it (npm 10's "GitFetcher requires an Arborist constructor"). `npm install` of
 * the same spec into a folder works, so a missing version is installed that way. shipwise uses
 * Node built-ins only at runtime, so its files are all a copy needs.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { NPX } from './flow.js';

/** What the command templates say where the pinned command goes. */
export const CLI_PLACEHOLDER = '{{SHIPWISE_CLI}}';

/** Where each version's copy goes, under the home folder. */
export const INSTALL_DIR = '.claude/shipwise';

const GITHUB_SPEC = 'github:bantonlab/shipwise';

const GITHUB_COMMIT = /github\.com[/:]bantonlab\/shipwise(?:\.git)?#([0-9a-f]{40})$/;

const COMMIT = /^[0-9a-f]{40}$/;

const VERSION = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/;

/**
 * The pinned command, and the version it runs.
 *
 * @typedef {object} PinnedCli
 * @property {string} command - The command, such as `node "$HOME/.claude/shipwise/<id>/bin/shipwise.js"`.
 * @property {string | null} spec - The version it runs, to record in the repo; null for a
 *   checkout or a copy with no stable id.
 * @property {boolean} added - Whether this machine's copy was made just now.
 */

// ---------------------------------------------------------------------------------------------
// Specs and ids

/**
 * A spec's id: its commit, or its npm version.
 *
 * @param {string} spec - `github:bantonlab/shipwise#<commit>` or `<version>`.
 * @returns {string | null} The id, or null when the spec isn't one of those.
 */
export function specId(spec) {
  const commit = spec.startsWith(`${GITHUB_SPEC}#`) ? spec.slice(GITHUB_SPEC.length + 1) : null;
  if (commit !== null) return COMMIT.test(commit) ? commit : null;

  return VERSION.test(spec) ? spec : null;
}

/**
 * The spec for an id.
 *
 * @param {string} id - A commit or an npm version.
 * @returns {string} The spec.
 */
function idSpec(id) {
  return COMMIT.test(id) ? `${GITHUB_SPEC}#${id}` : id;
}

/**
 * A spec, short enough for a message: a commit's first 7 characters, or the version.
 *
 * @param {string} spec - The spec.
 * @returns {string} The label.
 */
export function specLabel(spec) {
  const id = specId(spec) ?? spec;
  return COMMIT.test(id) ? id.slice(0, 7) : id;
}

/**
 * The CLI script of a version's copy on this machine.
 *
 * @param {string} id - The version's id.
 * @param {string} [home] - The home folder.
 * @returns {string} The path, whether or not it's there.
 */
export function cliPath(id, home = os.homedir()) {
  return path.join(home, INSTALL_DIR, id, 'bin', 'shipwise.js');
}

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
 * The spec of the shipwise that's running: its commit from GitHub, its version from npm, or
 * the folder's own name when it's a copy in ~/.claude/shipwise/.
 *
 * @param {string} pkgDir - This package's folder.
 * @param {string} version - Its version, from package.json.
 * @param {string} [home] - The home folder.
 * @returns {string | null} The spec, or null for a checkout or a copy with no stable id.
 */
export function selfSpec(pkgDir, version, home = os.homedir()) {
  const name = path.basename(pkgDir);
  const copies = path.join(home, INSTALL_DIR);
  if (path.dirname(pkgDir) === copies && (COMMIT.test(name) || VERSION.test(name))) {
    return idSpec(name);
  }
  const resolved = resolvedFrom(pkgDir);
  const commit = resolved?.match(GITHUB_COMMIT)?.[1];
  if (commit) return idSpec(commit);
  if (resolved?.startsWith('https://registry.npmjs.org/')) return version;

  return null;
}

// ---------------------------------------------------------------------------------------------
// Copies on this machine

/**
 * Copies a package's files (package.json and what its `files` lists) to a folder, through a
 * temporary folder renamed into place, so a half-made copy is never run.
 *
 * @param {string} pkgDir - The package's folder.
 * @param {string} dest - The copy's folder; left alone when it already has package.json.
 * @returns {boolean} Whether it made the copy.
 */
function copyPackage(pkgDir, dest) {
  if (fs.existsSync(path.join(dest, 'package.json'))) return false;
  const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  /** @type {string[]} */
  const files = ['package.json', ...(pkg.files ?? [])];
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const temp = fs.mkdtempSync(`${dest}.tmp-`);
  try {
    for (const file of files) {
      const from = path.join(pkgDir, file);
      if (fs.existsSync(from)) fs.cpSync(from, path.join(temp, file), { recursive: true });
    }
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(temp, dest);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }

  return true;
}

/**
 * Makes sure a version is on this machine, installing it with npm when it isn't. Installs
 * into a temporary folder, then copies the package into place, so npm's own files don't stay.
 *
 * @param {string} spec - The version, as the repo records it.
 * @param {string} [home] - The home folder.
 * @returns {{ path: string, added: boolean }} Its CLI script, and whether it was installed now.
 * @throws {Error} When the spec isn't valid or npm can't install it (offline, say).
 */
export function installVersion(spec, home = os.homedir()) {
  const id = specId(spec);
  if (!id) throw new Error(`not a shipwise version: ${spec}`);
  const script = cliPath(id, home);
  const dest = path.dirname(path.dirname(script));
  if (fs.existsSync(path.join(dest, 'package.json'))) return { path: script, added: false };

  const copies = path.join(home, INSTALL_DIR);
  fs.mkdirSync(copies, { recursive: true });
  const temp = fs.mkdtempSync(path.join(copies, '.npm-'));
  try {
    const npmSpec = COMMIT.test(id) ? spec : `shipwise@${id}`;
    const npm = spawnSync('npm', [
      'install', '--prefix', temp, '--no-save', '--no-audit', '--no-fund', '--loglevel=error', npmSpec,
    ], { encoding: 'utf8', shell: process.platform === 'win32' });
    if (npm.status !== 0) {
      const why = (npm.stderr || npm.error?.message || '').trim().split('\n').pop();
      throw new Error(`couldn't install shipwise ${specLabel(spec)}${why ? `: ${why}` : ''}`);
    }
    copyPackage(path.join(temp, 'node_modules', 'shipwise'), dest);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }

  return { path: script, added: true };
}

/**
 * The pinned command for the shipwise that's running, copying it to ~/.claude/shipwise/<id>/
 * first when it came from npx or npm.
 *
 * - from GitHub or npm, through npx: `node "$HOME/.claude/shipwise/<id>/bin/shipwise.js"`
 * - from a checkout: `node <checkout>/bin/shipwise.js`, for working on shipwise itself
 * - anything else, or when the copy can't be made: the unpinned npx command
 *
 * @param {string} pkgDir - This package's folder.
 * @param {string} version - Its version, from package.json.
 * @param {string} [home] - The home folder.
 * @returns {PinnedCli} The command, and the version it runs.
 */
export function pinCli(pkgDir, version, home = os.homedir()) {
  const spec = selfSpec(pkgDir, version, home);
  const id = spec && specId(spec);
  if (spec && id) {
    const dest = path.join(home, INSTALL_DIR, id);
    try {
      const added = dest !== pkgDir && copyPackage(pkgDir, dest);
      return { command: `node "$HOME/${INSTALL_DIR}/${id}/bin/shipwise.js"`, spec, added };
    } catch {
      return { command: NPX, spec: null, added: false };
    }
  }
  if (fs.existsSync(path.join(pkgDir, '.git'))) {
    const command = `node ${quote(path.join(pkgDir, 'bin', 'shipwise.js'))}`;
    return { command, spec: null, added: false };
  }

  return { command: NPX, spec: null, added: false };
}
