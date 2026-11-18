/**
 * Which skills /shipwise can use, and where each one is read from.
 *
 * shipwise never writes to a skill it doesn't own. It reads:
 *
 * 1. the repo's own skills: shipwise/skills/<name>/
 * 2. skills installed outside it: ~/.claude/skills (gstack clones there), installed plugins
 *    (pstack), and skills vendored into the repo's .claude/skills/
 * 3. packs the repo declares: shipwise/packs.json, for teammates who don't have them
 *    installed; a GitHub pack is fetched into shipwise/local/packs/ (gitignored)
 *
 * A skill in shipwise/skills/ with the same name as one from 2 or 3 OVERRIDES it in shipwise
 * runs. `shipwise override <name>` makes one by copying the original there (with .origin.json
 * saying what it overrides), and the retro edits only that copy. Skills that never need
 * changing stay unoverridden and keep tracking their originals. Copies and fetches take
 * instruction files only (.md, .txt): never scripts or binaries, and nothing through a link
 * outside the skill.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readConfig } from './config.js';
import { errorMessage } from './errors.js';
import { DIR, git } from './runs.js';

const COPY_EXT = new Set(['.md', '.txt']);
const MAX_FILE = 256 * 1024;
const MAX_FILES = 50;
const SKIP_DIRS = new Set(['.git', 'node_modules']);
const NAME = /^[a-z0-9][a-z0-9._-]*$/;

/** shipwise's own commands in .claude/skills/: never candidates for review. */
// shipwise-retro was a command in earlier versions; a copy upgrade kept isn't a review skill
export const CORE_SKILLS = ['shipwise', 'shipwise-setup', 'shipwise-retro'];

/**
 * A skill from outside shipwise/skills/.
 *
 * @typedef {object} Original
 * @property {string} name - The skill's name.
 * @property {string} dir - The real folder holding its SKILL.md.
 * @property {string} pack - The pack it belongs to (a repo, plugin or folder name).
 * @property {string} source - Where teammates could get it: github:owner/repo, a URL,
 *   plugin:<name>, a .claude/skills/ path, or a folder with ~.
 * @property {string} commit - The short commit it was read at, or "" when unknown.
 * @property {'personal' | 'plugin' | 'project' | 'catalog' | 'cache' | 'path' | 'clone'} where -
 *   Where on this machine it was found.
 */

/**
 * A skill /shipwise can use.
 *
 * @typedef {object} Skill
 * @property {string} id - How runs name it: the name, or <pack>:<name> when packs share it.
 * @property {string} name - The skill's name.
 * @property {'repo' | 'override' | 'original'} kind - The repo's own skill, the repo's
 *   override of an original, or an original used as it is.
 * @property {string} pack - The pack it comes from, or "" for the repo's own skill.
 * @property {string} dir - The folder it's read from.
 * @property {string} description - The one-line description from its frontmatter.
 * @property {string} where - Where it's read from: shipwise/skills or an Original's where.
 * @property {boolean} [edited] - For an override: whether the copy has been changed.
 * @property {'same' | 'changed' | 'gone'} [upstream] - For an override: whether the original
 *   has changed since it was copied.
 */

/**
 * A pack declared in shipwise/packs.json.
 *
 * @typedef {object} PackEntry
 * @property {string} source - Where it comes from: github:owner/repo, a URL, plugin:<name>,
 *   or a folder.
 * @property {'*' | string[]} skills - The skills the repo uses from it, or "*" for all.
 */

/**
 * What a folder's git repo says about it.
 *
 * @typedef {object} GitInfo
 * @property {string | null} top - The repo's top folder, or null when it isn't in one.
 * @property {string} commit - The short HEAD commit, or "".
 * @property {string} source - Where teammates could fetch it from.
 */

/**
 * An override's .origin.json: what it was copied from, and fingerprints of both copies.
 *
 * @typedef {object} Origin
 * @property {string} pack - The original's pack.
 * @property {string} name - The skill's name.
 * @property {string} source - The original's source.
 * @property {string} [commit] - The commit the original was copied at, when known.
 * @property {string} copied - The day it was copied, as YYYY-MM-DD.
 * @property {string} sha256 - The hash of the original's SKILL.md when copied.
 * @property {string} copy_sha256 - The hash of the copy's SKILL.md when copied.
 */

// ---------------------------------------------------------------------------------------------
// Helpers

/**
 * Claude Code's config folder: CLAUDE_CONFIG_DIR, else ~/.claude.
 *
 * @returns {string} The folder's path.
 */
export function configDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

/**
 * A path with the home folder written as ~, so no user name ends up in the repo.
 *
 * @param {string} filePath - An absolute path.
 * @returns {string} The path, starting with ~ when it's under the home folder.
 */
function tilde(filePath) {
  const home = os.homedir();
  const underHome = filePath === home || filePath.startsWith(home + path.sep);
  return underHome ? `~${filePath.slice(home.length)}` : filePath;
}

/**
 * Undoes tilde(): a path starting with ~ made absolute.
 *
 * @param {string} filePath - A path, maybe starting with ~.
 * @returns {string} The path with ~ replaced by the home folder.
 */
function untilde(filePath) {
  const startsWithHome = filePath === '~' || filePath.startsWith('~/');
  return startsWithHome ? path.join(os.homedir(), filePath.slice(1)) : filePath;
}

/**
 * A SHA-256 fingerprint of some text.
 *
 * @param {string} text - The text to hash.
 * @returns {string} The hash, as hex.
 */
function sha(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/**
 * A name made safe for a pack or skill name.
 *
 * @param {string} name - Any name.
 * @returns {string} Lowercase letters, digits, dots, dashes and underscores, or "skills".
 */
function slug(name) {
  const safe = name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '');
  return safe || 'skills';
}

/**
 * Whether a path is a folder, following links.
 *
 * @param {string} filePath - The path to check.
 * @returns {boolean} True when it's a folder.
 */
function isDir(filePath) {
  try {
    return fs.statSync(filePath).isDirectory();
  } catch {
    return false;
  }
}

/**
 * A file's text.
 *
 * @param {string} filePath - The file to read.
 * @returns {string | null} Its text, or null when it can't be read.
 */
function readText(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

/**
 * The names in a folder, without hidden ones.
 *
 * @param {string} dir - The folder to list.
 * @returns {string[]} The names, sorted, or none when the folder can't be read.
 */
function safeList(dir) {
  try {
    return fs.readdirSync(dir).filter((name) => !name.startsWith('.')).sort();
  } catch {
    return [];
  }
}

/**
 * A skill's one-line description, from its frontmatter.
 *
 * @param {string} dir - The skill's folder.
 * @returns {string} The description without surrounding quotes, or "" when there is none.
 */
export function describe(dir) {
  const text = readText(path.join(dir, 'SKILL.md')) ?? '';
  const frontmatter = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
  const description = frontmatter.match(/^description:[ \t]*(.*)$/m)?.[1] ?? '';
  return description.trim().replace(/^(["'])(.*)\1$/, '$2');
}

/**
 * Every folder holding a SKILL.md under root, up to maxDepth levels down.
 *
 * Follows symlinks, because gstack links each skill into ~/.claude/skills, but never visits a
 * real path twice, so a link loop can't run forever.
 *
 * @param {string} root - The folder to search.
 * @param {number} maxDepth - How many levels below root to look.
 * @returns {string[]} The skill folders, as found (not resolved).
 */
function findSkillDirs(root, maxDepth) {
  /** @type {string[]} */
  const out = [];
  const seen = new Set();

  /**
   * Records dir if it's a skill, then searches its subfolders.
   *
   * @param {string} dir - The folder to visit.
   * @param {number} depth - How far below root it is.
   */
  const walk = (dir, depth) => {
    let real;
    try {
      real = fs.realpathSync(dir);
    } catch {
      return;
    }
    if (seen.has(real)) return;
    seen.add(real);

    if (fs.existsSync(path.join(dir, 'SKILL.md'))) out.push(dir);
    if (depth >= maxDepth) return;

    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      const child = path.join(dir, entry.name);
      if (entry.isDirectory() || (entry.isSymbolicLink() && isDir(child))) walk(child, depth + 1);
    }
  };

  walk(root, 0);
  return out;
}

/** @type {Map<string, GitInfo>} */
const gitCache = new Map();

/**
 * The git repo a folder is in: its top folder, commit, and a source teammates could fetch it
 * from (github:owner/repo, else the remote URL, else the folder with ~).
 *
 * @param {string} dir - Any folder.
 * @returns {GitInfo} What git says about it.
 */
function gitInfo(dir) {
  const top = git(['rev-parse', '--show-toplevel'], dir) || null;
  const cached = top ? gitCache.get(top) : undefined;
  if (cached) return cached;

  const commit = top ? git(['rev-parse', '--short', 'HEAD'], dir) : '';
  const url = top ? git(['remote', 'get-url', 'origin'], dir) : '';
  const github = url.match(/github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/);
  const source = github ? `github:${github[1]}/${github[2]}` : url || tilde(top ?? dir);

  const info = { top, commit, source };
  if (top) gitCache.set(top, info);

  return info;
}

/**
 * The name a skill folder goes by: its folder name, or the repo's name for a pack's root skill.
 *
 * @param {string} dir - The skill's folder.
 * @param {string | null} top - The top folder of the repo it's in, if any.
 * @param {string} [repoName] - The repo's name, when top is a temporary clone.
 * @returns {string} The skill's name.
 */
function skillName(dir, top, repoName) {
  const real = fs.realpathSync(dir);
  if (top && real === fs.realpathSync(top)) return slug(repoName ?? path.basename(top));
  return path.basename(dir);
}

/**
 * Skills on this machine outside shipwise/skills/.
 *
 * These are personal ones (~/.claude/skills, labelled by the git repo they're in, so a gstack
 * clone is "gstack"), installed plugins' (labelled by plugin name), and those vendored into the
 * repo's .claude/skills/. With catalog, also plugins that are only in a marketplace's catalog.
 * The same pack and name found twice keeps the installed copy, else the newest.
 *
 * @param {object} [opts] - What to include.
 * @param {string} [opts.root] - The repo, to include its .claude/skills/.
 * @param {boolean} [opts.catalog] - Include plugins only listed in a marketplace catalog.
 * @returns {Original[]} The skills, sorted by pack then name.
 */
export function installedSkills(opts = {}) {
  /** @type {Map<string, Original & { mtime: number }>} */
  const found = new Map();

  /**
   * How strongly a copy is preferred: anything installed over a catalog listing.
   *
   * @param {Original} original - A skill found.
   * @returns {number} 0 for a catalog listing, else 1.
   */
  const rank = (original) => (original.where === 'catalog' ? 0 : 1);

  /**
   * Keeps a skill found, unless a better copy of the same pack and name is already kept.
   *
   * An installed copy is what Claude Code actually runs, so it wins over a catalog listing
   * whatever their ages; between two of the same rank, the newest SKILL.md wins.
   *
   * @param {Original} original - The skill found.
   */
  const add = (original) => {
    const key = `${original.pack}/${original.name}`;
    const mtime = fs.statSync(path.join(original.dir, 'SKILL.md')).mtimeMs;
    const prev = found.get(key);
    const better = !prev
      || rank(original) > rank(prev)
      || (rank(original) === rank(prev) && mtime > prev.mtime);
    if (better) found.set(key, { ...original, mtime });
  };

  for (const dir of findSkillDirs(path.join(configDir(), 'skills'), 3)) {
    const real = fs.realpathSync(dir);
    const { top, commit, source } = gitInfo(real);
    add({
      name: skillName(real, top),
      dir: real,
      pack: top ? slug(path.basename(top)) : 'personal',
      source: top ? source : tilde(real),
      commit,
      where: 'personal',
    });
  }

  /** @type {[string, Original['where']][]} */
  const pluginRoots = [['cache', 'plugin']];
  if (opts.catalog) pluginRoots.push(['marketplaces', 'catalog']);
  for (const [sub, where] of pluginRoots) {
    for (const dir of findSkillDirs(path.join(configDir(), 'plugins', sub), 8)) {
      if (path.basename(path.dirname(dir)) !== 'skills') continue;

      const pluginRoot = path.dirname(path.dirname(dir));
      let pack = path.basename(pluginRoot);
      try {
        const manifest = path.join(pluginRoot, '.claude-plugin', 'plugin.json');
        pack = JSON.parse(fs.readFileSync(manifest, 'utf8')).name || pack;
      } catch {
        // no manifest: the folder name will do
      }
      add({
        name: path.basename(dir),
        dir: fs.realpathSync(dir),
        pack: slug(pack),
        source: `plugin:${slug(pack)}`,
        commit: '',
        where,
      });
    }
  }

  if (opts.root) {
    const project = path.join(opts.root, '.claude', 'skills');
    for (const dir of findSkillDirs(project, 3)) {
      const name = path.basename(dir);
      if (dir === project || CORE_SKILLS.includes(name)) continue;

      const rel = path.relative(project, dir).split(path.sep);
      add({
        name,
        dir: fs.realpathSync(dir),
        pack: rel.length > 1 ? slug(rel[0]) : 'project',
        source: `.claude/skills/${rel.join('/')}`,
        commit: '',
        where: 'project',
      });
    }
  }

  return [...found.values()]
    .map(({ mtime, ...original }) => original)
    .sort((a, b) => a.pack.localeCompare(b.pack) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------------------------
// Declared packs: shipwise/packs.json

/**
 * The packs the repo declares in shipwise/packs.json, skipping malformed entries.
 *
 * @param {string} root - The repo root.
 * @returns {Record<string, PackEntry>} The packs by name, or none when the file is missing.
 */
export function readPacks(root) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(root, DIR, 'packs.json'), 'utf8'));
    /** @type {Record<string, PackEntry>} */
    const out = {};
    for (const [pack, entry] of Object.entries(raw ?? {})) {
      if (!NAME.test(pack) || typeof entry?.source !== 'string') continue;

      const skills = Array.isArray(entry.skills)
        ? entry.skills.filter((/** @type {unknown} */ name) => typeof name === 'string')
        : '*';
      out[pack] = { source: entry.source, skills };
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Writes shipwise/packs.json, sorted by pack name so diffs stay small.
 *
 * @param {string} root - The repo root.
 * @param {Record<string, PackEntry>} packs - Every pack the repo declares.
 */
function writePacks(root, packs) {
  const sorted = Object.fromEntries(Object.entries(packs).sort(([a], [b]) => a.localeCompare(b)));
  fs.mkdirSync(path.join(root, DIR), { recursive: true });
  fs.writeFileSync(path.join(root, DIR, 'packs.json'), `${JSON.stringify(sorted, null, 2)}\n`);
}

/**
 * A git URL for a remote source (github:owner/repo, owner/repo, https or file URL).
 *
 * owner/repo counts only when no such local folder exists, so a relative path isn't mistaken
 * for a GitHub repo.
 *
 * @param {string} ref - The source as the user or packs.json gave it.
 * @returns {{ url: string, source: string, repo: string } | null} The URL to clone, the source
 *   to record and the repo's name, or null when ref isn't remote.
 */
function remoteOf(ref) {
  const github = ref.match(/^(?:github:)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/);
  if (github && !fs.existsSync(untilde(ref))) {
    const [, owner, repo] = github;
    return {
      url: `https://github.com/${owner}/${repo}.git`,
      source: `github:${owner}/${repo}`,
      repo,
    };
  }

  if (/^(https|file):\/\/\S+$/.test(ref)) {
    return { url: ref, source: ref, repo: path.basename(ref).replace(/\.git$/, '') };
  }

  return null;
}

/**
 * Shallow-clones a remote into a temp folder.
 *
 * @param {string} url - The git URL to clone.
 * @returns {{ dir: string, commit: string, cleanup: () => void }} The clone's root, its commit,
 *   and a function that removes it.
 */
function clone(url) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-pack-'));

  /**
   * Removes the temp folder and the clone in it.
   */
  const cleanup = () => {
    fs.rmSync(tmp, { recursive: true, force: true });
  };

  const args = ['clone', '--depth', '1', '--quiet', url, path.join(tmp, 'repo')];
  const result = spawnSync('git', args, {
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  if (result.status !== 0) {
    cleanup();
    const lastLine = (result.stderr || '').trim().split('\n').pop();
    throw new Error(`couldn't fetch ${url}: ${lastLine}`);
  }

  const dir = fs.realpathSync(path.join(tmp, 'repo'));
  return { dir, commit: git(['rev-parse', '--short', 'HEAD'], dir), cleanup };
}

/**
 * Where a fetched pack is kept: shipwise/local/packs/<pack>/.
 *
 * @param {string} root - The repo root.
 * @param {string} pack - The pack's name.
 * @returns {string} The folder's path.
 */
function cacheDir(root, pack) {
  return path.join(root, DIR, 'local', 'packs', pack);
}

/**
 * Fetches a remote pack's skills (instruction files only) into shipwise/local/packs/<pack>/.
 *
 * @param {string} root - The repo root.
 * @param {string} pack - The pack's name.
 * @param {string} source - Where to fetch it from (see remoteOf).
 * @returns {string[]} The names of the skills fetched.
 */
export function fetchPack(root, pack, source) {
  const remote = remoteOf(source);
  if (!remote) throw new Error(`${pack}'s source (${source}) can't be fetched`);

  const checkout = clone(remote.url);
  try {
    const dest = cacheDir(root, pack);
    fs.rmSync(dest, { recursive: true, force: true });

    /** @type {string[]} */
    const names = [];
    for (const skillDir of findSkillDirs(checkout.dir, 6)) {
      const name = skillName(skillDir, checkout.dir, remote.repo);
      if (!NAME.test(name) || fs.existsSync(path.join(dest, name))) continue;
      copyInstructions(skillDir, path.join(dest, name), []);
      names.push(name);
    }

    const fetched = {
      source,
      commit: checkout.commit,
      fetched: new Date().toISOString().slice(0, 10),
    };
    fs.writeFileSync(path.join(dest, '.fetched.json'), `${JSON.stringify(fetched, null, 2)}\n`);

    return names;
  } finally {
    checkout.cleanup();
  }
}

/**
 * Declares a pack the repo uses, in shipwise/packs.json, so every teammate's /shipwise can use
 * it.
 *
 * ref is an installed pack (gstack), pack:skill, owner/repo or a URL, or a path. A remote pack
 * is fetched now. Nothing is copied into the repo.
 *
 * @param {string} root - The repo root.
 * @param {string} ref - The pack or skill to declare.
 * @param {object} [opts] - How to declare it.
 * @param {string} [opts.as] - The pack name to use instead of the one ref implies.
 * @param {string[]} [opts.only] - Declare only these skills of the pack.
 * @returns {{ pack: string, source: string, skills: string[], all: boolean, installed: boolean }}
 *   The pack as declared, its skills, whether all of them are used, and whether it's installed
 *   on this machine.
 */
export function declarePack(root, ref, opts = {}) {
  /** @type {{ pack: string, source: string, names: string[], all: boolean, installed: boolean }} */
  let target;
  const local = untilde(ref);
  const remote = isDir(local) ? null : remoteOf(ref);

  if (isDir(local)) {
    const real = fs.realpathSync(local);
    const { top, source } = gitInfo(real);
    const names = findSkillDirs(real, 6).map((dir) => skillName(dir, top));
    if (!names.length) throw new Error(`no SKILL.md in ${ref}`);

    const isRepoTop = top !== null && real === fs.realpathSync(top);
    const isPackRoot = !fs.existsSync(path.join(real, 'SKILL.md')) || isRepoTop;
    // Record a source teammates can fetch when there is one; else this machine's folder.
    const fetchable = source.startsWith('github:') || /^https?:/.test(source);
    target = {
      pack: slug(path.basename(top ?? real)),
      source: fetchable ? source : tilde(real),
      names,
      all: isPackRoot,
      installed: false,
    };
  } else if (remote) {
    target = {
      pack: slug(remote.repo),
      source: remote.source,
      names: [],
      all: true,
      installed: false,
    };
  } else {
    const all = installedSkills({ root, catalog: true });
    const [packPart, namePart] = ref.includes(':') ? ref.split(':', 2) : [null, ref];
    let pick = packPart
      ? all.filter((skill) => skill.pack === slug(packPart) && skill.name === namePart)
      : all.filter((skill) => skill.pack === slug(ref));
    const whole = !packPart && pick.length > 0;

    if (!packPart && !pick.length) {
      pick = all.filter((skill) => skill.name === ref);
      if (pick.length > 1) {
        const choices = pick.map((skill) => `${skill.pack}:${skill.name}`).join(', ');
        throw new Error(
          `several skills are called "${ref}": ${choices}. Name one as <pack>:${ref}.`,
        );
      }
    }
    if (!pick.length) {
      const packs = [...new Set(all.map((skill) => skill.pack))];
      const known = packs.length ? ` (packs on this machine: ${packs.join(', ')})` : '';
      throw new Error(
        `no installed pack or skill called "${ref}"${known}. `
          + 'You can also give owner/repo, a URL or a path.',
      );
    }
    if (pick[0].where === 'project') {
      throw new Error(
        `${ref} is already in this repo's .claude/skills/, so every teammate has it. `
          + '/shipwise uses it as it is.',
      );
    }

    target = {
      pack: pick[0].pack,
      source: pick[0].source,
      names: pick.map((skill) => skill.name),
      all: whole,
      installed: pick[0].where !== 'catalog',
    };
  }

  const pack = opts.as ?? target.pack;
  if (!NAME.test(pack)) throw new Error(`"${pack}" isn't a usable pack name; pass --as <name>`);
  if (remote) target.names = fetchPack(root, pack, target.source);

  const only = opts.only?.length ? opts.only : null;
  if (only) {
    const unknown = target.names.length ? only.filter((name) => !target.names.includes(name)) : [];
    if (unknown.length) throw new Error(`${pack} has no skill called ${unknown.join(', ')}`);
  }

  // Declaring more of a pack already declared from the same source adds to its list.
  const packs = readPacks(root);
  const prev = packs[pack];
  /** @type {'*' | string[]} */
  let skills = only ?? (target.all ? '*' : target.names);
  if (prev && prev.source === target.source) {
    if (prev.skills === '*' || skills === '*') skills = '*';
    else skills = [...new Set([...prev.skills, ...skills])].sort();
  }
  packs[pack] = { source: target.source, skills };
  writePacks(root, packs);

  return {
    pack,
    source: target.source,
    skills: skills === '*' ? target.names : skills,
    all: skills === '*',
    installed: target.installed,
  };
}

// ---------------------------------------------------------------------------------------------
// Resolving: what /shipwise uses, and from where

/**
 * Why a declared pack isn't available on this machine.
 *
 * @param {string} pack - The pack's name.
 * @param {string} source - Its source in packs.json.
 * @returns {string} A line for the missing list, saying what to do about it.
 */
function missingPack(pack, source) {
  if (source.startsWith('plugin:')) return `${pack} (install the ${pack} plugin in Claude Code)`;
  if (remoteOf(source)) return `${pack} (not fetched yet: ./shipwise/cli skills --update)`;
  return `${pack} (${source} isn't on this machine)`;
}

/**
 * Every skill from outside shipwise/skills/ that the repo can use: installed ones, plus the
 * declared packs (from the machine if installed, else from the cache, fetched if allowed).
 *
 * @param {string} root - The repo root.
 * @param {object} [opts] - How to resolve.
 * @param {boolean} [opts.fetch] - Fetch declared remote packs that aren't cached yet.
 * @returns {{ originals: Original[], missing: string[] }} The skills, and a line for each
 *   declared pack or skill that isn't available.
 */
export function originals(root, opts = {}) {
  const installed = installedSkills({ root });
  /** @type {Original[]} */
  const out = [...installed];
  /** @type {string[]} */
  const missing = [];

  for (const [pack, entry] of Object.entries(readPacks(root))) {
    /**
     * Whether the repo uses a skill of this pack.
     *
     * @param {string} name - The skill's name.
     * @returns {boolean} True when packs.json lists it, or lists "*".
     */
    const wanted = (name) => entry.skills === '*' || entry.skills.includes(name);

    const have = installed.filter((skill) => skill.pack === pack || skill.source === entry.source);
    if (have.length) {
      // Already on this machine: installed skills are all candidates anyway.
      const named = entry.skills === '*' ? [] : entry.skills;
      for (const name of named) {
        if (!have.some((skill) => skill.name === name)) {
          missing.push(`${pack}:${name} (not in the installed ${pack})`);
        }
      }
      continue;
    }

    const local = untilde(entry.source);
    if (!remoteOf(entry.source) && !entry.source.startsWith('plugin:') && isDir(local)) {
      const { top, commit } = gitInfo(local);
      for (const skillDir of findSkillDirs(local, 6)) {
        const name = skillName(skillDir, top);
        if (!wanted(name)) continue;
        out.push({
          name,
          dir: fs.realpathSync(skillDir),
          pack,
          source: entry.source,
          commit,
          where: 'path',
        });
      }
      continue;
    }

    const cache = cacheDir(root, pack);
    if (!fs.existsSync(cache) && opts.fetch && remoteOf(entry.source)) {
      try {
        fetchPack(root, pack, entry.source);
      } catch (err) {
        missing.push(`${pack} (${errorMessage(err)})`);
        continue;
      }
    }
    if (!fs.existsSync(cache)) {
      missing.push(missingPack(pack, entry.source));
      continue;
    }

    let commit = '';
    try {
      const fetched = fs.readFileSync(path.join(cache, '.fetched.json'), 'utf8');
      commit = JSON.parse(fetched).commit ?? '';
    } catch {
      // no record of the commit: leave it blank
    }
    const cached = fs.readdirSync(cache).filter((name) => !name.startsWith('.')).sort();
    for (const name of cached) {
      if (!wanted(name) || !fs.existsSync(path.join(cache, name, 'SKILL.md'))) continue;
      out.push({
        name,
        dir: path.join(cache, name),
        pack,
        source: entry.source,
        commit,
        where: 'cache',
      });
    }
  }

  return { originals: out, missing };
}

/**
 * An override's .origin.json.
 *
 * @param {string} dir - The override's folder.
 * @returns {Origin | null} Its contents, or null when it has none (the repo's own skill).
 */
function readOrigin(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, '.origin.json'), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The skills /shipwise can use, each read from one place: the repo's own skill or override in
 * shipwise/skills/, else the original.
 *
 * A name two packs share (and the repo doesn't override) gets the id <pack>:<name>, so runs can
 * say which one they mean. Skills in config.json's skills.ignore are left out.
 *
 * @param {string} root - The repo root.
 * @param {object} [opts] - How to resolve.
 * @param {boolean} [opts.fetch] - Fetch declared remote packs that aren't cached yet.
 * @returns {{ skills: Skill[], missing: string[] }} The skills sorted by id, and a line for each
 *   declared pack or skill that isn't available.
 */
export function resolveSkills(root, opts = {}) {
  const { originals: outside, missing } = originals(root, opts);
  const own = path.join(root, DIR, 'skills');
  /** @type {Skill[]} */
  const skills = [];
  /** @type {Set<string>} */
  const ownNames = new Set();

  for (const name of safeList(own)) {
    const dir = path.join(own, name);
    if (!fs.existsSync(path.join(dir, 'SKILL.md'))) continue;
    ownNames.add(name);

    const origin = readOrigin(dir);
    const shadowed = outside.filter((original) => original.name === name);
    const where = `${DIR}/skills`;
    if (!origin && !shadowed.length) {
      skills.push({
        id: name,
        name,
        kind: 'repo',
        pack: '',
        dir,
        description: describe(dir),
        where,
      });
      continue;
    }

    const pack = origin?.pack ?? shadowed[0].pack;
    const original = shadowed.find((candidate) => candidate.pack === pack) ?? shadowed[0];
    /** @type {Skill} */
    const skill = {
      id: name,
      name,
      kind: 'override',
      pack,
      dir,
      description: describe(dir),
      where,
    };
    if (origin) {
      skill.edited = sha(readText(path.join(dir, 'SKILL.md')) ?? '') !== origin.copy_sha256;
      const now = original ? readText(path.join(original.dir, 'SKILL.md')) : null;
      if (now === null) skill.upstream = 'gone';
      else if (sha(now) === origin.sha256) skill.upstream = 'same';
      else skill.upstream = 'changed';
    }
    skills.push(skill);
  }

  const rest = outside.filter((original) => !ownNames.has(original.name));
  /** @type {Map<string, number>} */
  const nameCounts = new Map();
  for (const original of rest) {
    nameCounts.set(original.name, (nameCounts.get(original.name) ?? 0) + 1);
  }
  for (const original of rest) {
    const shared = (nameCounts.get(original.name) ?? 0) > 1;
    skills.push({
      id: shared ? `${original.pack}:${original.name}` : original.name,
      name: original.name,
      kind: 'original',
      pack: original.pack,
      dir: original.dir,
      description: describe(original.dir),
      where: original.where,
    });
  }

  const ignore = readConfig(root).skills.ignore;

  /**
   * Whether config.json's skills.ignore leaves a skill out: by id, name, pack:name or pack:*.
   *
   * @param {Skill} skill - The skill to check.
   * @returns {boolean} True when it's ignored.
   */
  const ignored = (skill) => ignore.some((pattern) => {
    if (pattern === skill.id || pattern === skill.name) return true;
    if (!skill.pack) return false;
    return pattern === `${skill.pack}:${skill.name}` || pattern === `${skill.pack}:*`;
  });

  return {
    skills: skills.filter((skill) => !ignored(skill)).sort((a, b) => a.id.localeCompare(b.id)),
    missing,
  };
}

// ---------------------------------------------------------------------------------------------
// Overrides: the repo's own copy of a skill from outside it

/**
 * Makes the repo's own copy of a skill from outside it, in shipwise/skills/<name>/, so it can
 * be edited for this repo.
 *
 * From then on it overrides the original in shipwise runs; the original is never changed. An
 * existing override is kept unless force is set.
 *
 * @param {string} root - The repo root.
 * @param {string} ref - A skill name, or pack:name.
 * @param {object} [opts] - How to copy.
 * @param {boolean} [opts.force] - Replace an existing override.
 * @param {string} [opts.date] - The copy date to record, as YYYY-MM-DD (default today).
 * @returns {{ name: string, pack: string, dir: string, kept: boolean, skipped: string[] }}
 *   The override, whether an existing one was kept, and each file left out with the reason.
 */
export function overrideSkill(root, ref, opts = {}) {
  const [packPart, name] = ref.includes(':') ? ref.split(':', 2) : [null, ref];
  if (!NAME.test(name)) throw new Error(`"${name}" isn't a skill name`);

  const catalog = installedSkills({ catalog: true }).filter((skill) => skill.where === 'catalog');
  const all = [...originals(root, { fetch: true }).originals, ...catalog];
  const matches = all.filter((original) => {
    return original.name === name && (!packPart || original.pack === packPart);
  });
  const packs = [...new Set(matches.map((original) => original.pack))];
  if (!matches.length) {
    throw new Error(
      `no skill called "${ref}" outside the repo. ./shipwise/cli skills --installed lists them.`,
    );
  }
  if (packs.length > 1) {
    throw new Error(
      `several packs have a skill called "${name}": ${packs.join(', ')}. `
        + `Name one as <pack>:${name}.`,
    );
  }
  const original = matches.find((candidate) => candidate.where !== 'catalog') ?? matches[0];

  const dest = path.join(root, DIR, 'skills', name);
  if (fs.existsSync(dest)) {
    const origin = readOrigin(dest);
    if (!origin) {
      throw new Error(
        `the repo already has its own skill called "${name}" (${DIR}/skills/${name}/), `
          + 'which already takes its place',
      );
    }
    if (!opts.force) return { name, pack: origin.pack, dir: dest, kept: true, skipped: [] };
    fs.rmSync(dest, { recursive: true, force: true });
  }

  /** @type {string[]} */
  const skipped = [];
  const date = opts.date ?? new Date().toISOString().slice(0, 10);
  const originalText = /** @type {string} */ (readText(path.join(original.dir, 'SKILL.md')));
  copyInstructions(original.dir, dest, skipped, (text) => withHeader(text, original, date));

  const copyText = /** @type {string} */ (readText(path.join(dest, 'SKILL.md')));
  /** @type {Origin} */
  const origin = {
    pack: original.pack,
    name,
    source: original.source,
    commit: original.commit || undefined,
    copied: date,
    sha256: sha(originalText),
    copy_sha256: sha(copyText),
  };
  fs.writeFileSync(path.join(dest, '.origin.json'), `${JSON.stringify(origin, null, 2)}\n`);

  return { name, pack: original.pack, dir: dest, kept: false, skipped };
}

/**
 * SKILL.md with a note after its frontmatter saying what it overrides.
 *
 * @param {string} text - The original SKILL.md.
 * @param {Original} original - The skill being overridden.
 * @param {string} date - The copy date, as YYYY-MM-DD.
 * @returns {string} The text with the note added.
 */
function withHeader(text, original, date) {
  const at = original.commit ? ` @ ${original.commit}` : '';
  const note = `<!-- This repo's override of ${original.pack}'s ${original.name} skill `
    + `(${original.source}${at}), copied by shipwise on ${date}. `
    + 'shipwise runs use this copy instead of the original, and the retro edits it here. '
    + 'The original is unchanged. -->\n';

  const frontmatter = text.match(/^---\n[\s\S]*?\n---\n/);
  if (!frontmatter) return `${note}\n${text}`;

  return `${frontmatter[0]}\n${note}${text.slice(frontmatter[0].length)}`;
}

/**
 * Copies a skill's instruction files: .md and .txt, small, at most three levels down.
 *
 * Only instruction files, because a copy in the repo is something the retro edits and
 * teammates read, never something that runs; and never through a link that leads outside the
 * skill, so a link can't pull in other files. A folder that holds other skills (a pack's root
 * skill) gives only its top-level files, leaving those skills to be copied on their own.
 *
 * @param {string} src - The skill's folder.
 * @param {string} dest - The folder to copy into.
 * @param {string[]} skipped - Collects each file left out, with the reason.
 * @param {(text: string) => string} [transform] - Applied to SKILL.md's text before writing.
 */
function copyInstructions(src, dest, skipped, transform) {
  const base = fs.realpathSync(src);
  const holdsSkills = findSkillDirs(base, 3).length > 1;
  /** @type {string[]} */
  const files = [];

  /**
   * Collects the files to copy from one folder, recording the ones left out.
   *
   * @param {string} rel - The folder, relative to the skill.
   * @param {number} depth - How far below the skill it is.
   */
  const walk = (rel, depth) => {
    for (const entry of fs.readdirSync(path.join(base, rel), { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;

      const relPath = path.join(rel, entry.name);
      let real;
      try {
        real = fs.realpathSync(path.join(base, relPath));
      } catch {
        continue;
      }
      if (real !== base && !real.startsWith(base + path.sep)) {
        skipped.push(`${relPath} (links outside the skill)`);
        continue;
      }

      const stat = fs.statSync(real);
      if (stat.isDirectory()) {
        if (depth < 3 && !holdsSkills) walk(relPath, depth + 1);
      } else if (!COPY_EXT.has(path.extname(entry.name).toLowerCase())) {
        skipped.push(`${relPath} (not an instruction file)`);
      } else if (stat.size > MAX_FILE) {
        skipped.push(`${relPath} (over 256 KB)`);
      } else if (files.length >= MAX_FILES) {
        skipped.push(`${relPath} (over ${MAX_FILES} files)`);
      } else {
        files.push(relPath);
      }
    }
  };

  walk('', 0);
  if (!files.includes('SKILL.md')) files.unshift('SKILL.md');

  for (const rel of files) {
    let text = fs.readFileSync(path.join(base, rel), 'utf8');
    if (rel === 'SKILL.md' && transform) text = transform(text);
    fs.mkdirSync(path.dirname(path.join(dest, rel)), { recursive: true });
    fs.writeFileSync(path.join(dest, rel), text);
  }
}
