// Which skills /shipwise can use, and where each one is read from.
//
// shipwise never writes to a skill it doesn't own. It reads:
//   1. the repo's own skills         shipwise/skills/<name>/
//   2. skills installed outside it   ~/.claude/skills (gstack clones there), installed plugins (pstack),
//                                    and skills vendored into the repo's .claude/skills/
//   3. packs the repo declares       shipwise/packs.json, for teammates who don't have them installed;
//                                    a GitHub pack is fetched into shipwise/local/packs/ (gitignored)
//
// A skill in shipwise/skills/ with the same name as one from 2 or 3 OVERRIDES it in shipwise runs.
// `shipwise override <name>` makes one by copying the original there (with .origin.json saying
// what it overrides), and /shipwise-retro edits only that copy. Skills that never need changing
// stay unoverridden and keep tracking their originals. Copies and fetches take instruction files
// only (.md, .txt): never scripts or binaries, and nothing through a link outside the skill.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readConfig } from './config.js';
import { DIR, git } from './runs.js';

const COPY_EXT = new Set(['.md', '.txt']);
const MAX_FILE = 256 * 1024;
const MAX_FILES = 50;
const SKIP_DIRS = new Set(['.git', 'node_modules']);
const NAME = /^[a-z0-9][a-z0-9._-]*$/;
/** shipwise's own commands in .claude/skills/: never candidates for review. */
export const CORE_SKILLS = ['shipwise', 'shipwise-retro', 'shipwise-setup'];

/**
 * A skill from outside shipwise/skills/.
 * @typedef {{ name: string, dir: string, pack: string, source: string, commit: string,
 *   where: 'personal' | 'plugin' | 'project' | 'catalog' | 'cache' | 'path' | 'clone' }} Original
 * A skill /shipwise can use.
 * @typedef {{ id: string, name: string, kind: 'repo' | 'override' | 'original', pack: string,
 *   dir: string, description: string, where: string, edited?: boolean,
 *   upstream?: 'same' | 'changed' | 'gone' }} Skill
 * @typedef {{ source: string, skills: '*' | string[] }} PackEntry
 */

/** Claude Code's config folder: CLAUDE_CONFIG_DIR, else ~/.claude. */
export function configDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

/** A path with the home folder written as ~, so no user name ends up in the repo. @param {string} p */
function tilde(p) {
  const home = os.homedir();
  return p === home || p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p;
}

/** @param {string} p */
function untilde(p) {
  return p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p;
}

/** @param {string} s */
function sha(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

/** @param {string} s */
function slug(s) {
  return s.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '') || 'skills';
}

/** @param {string} p */
function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** @param {string} p */
function readText(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

/** A skill's one-line description, from its frontmatter. @param {string} dir */
export function describe(dir) {
  const text = readText(path.join(dir, 'SKILL.md')) ?? '';
  const fm = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
  return (fm.match(/^description:[ \t]*(.*)$/m)?.[1] ?? '').trim().replace(/^(["'])(.*)\1$/, '$2');
}

/**
 * Every folder holding a SKILL.md under root, up to maxDepth levels down, following symlinks
 * (gstack links each skill into ~/.claude/skills) but never visiting a real path twice.
 * @param {string} root @param {number} maxDepth
 */
function findSkillDirs(root, maxDepth) {
  /** @type {string[]} */
  const out = [];
  const seen = new Set();
  /** @param {string} dir @param {number} depth */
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
    for (const e of entries) {
      if (SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory() || (e.isSymbolicLink() && isDir(p))) walk(p, depth + 1);
    }
  };
  walk(root, 0);
  return out;
}

/** @type {Map<string, { top: string | null, commit: string, source: string }>} */
const gitCache = new Map();

/**
 * The git repo a folder is in: its top folder, commit, and a source teammates could fetch it
 * from (github:owner/repo, else the remote URL, else the folder with ~).
 * @param {string} dir
 */
function gitInfo(dir) {
  const top = git(['rev-parse', '--show-toplevel'], dir) || null;
  if (top && gitCache.has(top)) return /** @type {{ top: string, commit: string, source: string }} */ (gitCache.get(top));
  const commit = top ? git(['rev-parse', '--short', 'HEAD'], dir) : '';
  const url = top ? git(['remote', 'get-url', 'origin'], dir) : '';
  const gh = url.match(/github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/);
  const source = gh ? `github:${gh[1]}/${gh[2]}` : url || tilde(top ?? dir);
  const info = { top, commit, source };
  if (top) gitCache.set(top, info);
  return info;
}

/** The name a skill folder goes by: its folder name, or the repo's name for a pack's root skill. @param {string} dir @param {string | null} top @param {string} [repoName] */
function skillName(dir, top, repoName) {
  const real = fs.realpathSync(dir);
  if (top && real === fs.realpathSync(top)) return slug(repoName ?? path.basename(top));
  return path.basename(dir);
}

/**
 * Skills on this machine outside shipwise/skills/: personal ones (~/.claude/skills, labelled by
 * the git repo they're in, so a gstack clone is "gstack"), installed plugins' (labelled by plugin
 * name), and those vendored into the repo's .claude/skills/. With catalog, also plugins that are
 * only in a marketplace's catalog. The same pack and name found twice keeps the installed copy,
 * else the newest.
 * @param {{ root?: string, catalog?: boolean }} [opts]
 * @returns {Original[]}
 */
export function installedSkills(opts = {}) {
  /** @type {Map<string, Original & { mtime: number }>} */
  const found = new Map();
  /** @param {Original} o */
  const add = (o) => {
    const key = `${o.pack}/${o.name}`;
    const mtime = fs.statSync(path.join(o.dir, 'SKILL.md')).mtimeMs;
    const prev = found.get(key);
    const rank = (/** @type {Original} */ x) => (x.where === 'catalog' ? 0 : 1);
    if (!prev || rank(o) > rank(prev) || (rank(o) === rank(prev) && mtime > prev.mtime)) found.set(key, { ...o, mtime });
  };
  for (const dir of findSkillDirs(path.join(configDir(), 'skills'), 3)) {
    const real = fs.realpathSync(dir);
    const { top, commit, source } = gitInfo(real);
    add({ name: skillName(real, top), dir: real, pack: top ? slug(path.basename(top)) : 'personal', source: top ? source : tilde(real), commit, where: 'personal' });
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
        pack = JSON.parse(fs.readFileSync(path.join(pluginRoot, '.claude-plugin', 'plugin.json'), 'utf8')).name || pack;
      } catch {
        // no manifest: the folder name will do
      }
      add({ name: path.basename(dir), dir: fs.realpathSync(dir), pack: slug(pack), source: `plugin:${slug(pack)}`, commit: '', where });
    }
  }
  if (opts.root) {
    const project = path.join(opts.root, '.claude', 'skills');
    for (const dir of findSkillDirs(project, 3)) {
      const name = path.basename(dir);
      if (dir === project || CORE_SKILLS.includes(name)) continue;
      const rel = path.relative(project, dir).split(path.sep);
      add({ name, dir: fs.realpathSync(dir), pack: rel.length > 1 ? slug(rel[0]) : 'project', source: `.claude/skills/${rel.join('/')}`, commit: '', where: 'project' });
    }
  }
  return [...found.values()].map(({ mtime, ...o }) => o).sort((a, b) => a.pack.localeCompare(b.pack) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------------------------
// Declared packs: shipwise/packs.json

/** @param {string} root @returns {Record<string, PackEntry>} */
export function readPacks(root) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(root, DIR, 'packs.json'), 'utf8'));
    /** @type {Record<string, PackEntry>} */
    const out = {};
    for (const [pack, e] of Object.entries(raw ?? {})) {
      if (!NAME.test(pack) || typeof e?.source !== 'string') continue;
      out[pack] = { source: e.source, skills: Array.isArray(e.skills) ? e.skills.filter((/** @type {unknown} */ s) => typeof s === 'string') : '*' };
    }
    return out;
  } catch {
    return {};
  }
}

/** @param {string} root @param {Record<string, PackEntry>} packs */
function writePacks(root, packs) {
  const sorted = Object.fromEntries(Object.entries(packs).sort(([a], [b]) => a.localeCompare(b)));
  fs.mkdirSync(path.join(root, DIR), { recursive: true });
  fs.writeFileSync(path.join(root, DIR, 'packs.json'), `${JSON.stringify(sorted, null, 2)}\n`);
}

/** A git URL for a remote source (github:owner/repo, owner/repo, https or file URL), else null. @param {string} ref */
function remoteOf(ref) {
  const m = ref.match(/^(?:github:)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/);
  if (m && !fs.existsSync(untilde(ref))) return { url: `https://github.com/${m[1]}/${m[2]}.git`, source: `github:${m[1]}/${m[2]}`, repo: m[2] };
  if (/^(https|file):\/\/\S+$/.test(ref)) return { url: ref, source: ref, repo: path.basename(ref).replace(/\.git$/, '') };
  return null;
}

/** Shallow-clone a remote into a temp folder. Returns its root and a cleanup function. @param {string} url */
function clone(url) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-pack-'));
  const cleanup = () => fs.rmSync(tmp, { recursive: true, force: true });
  const r = spawnSync('git', ['clone', '--depth', '1', '--quiet', url, path.join(tmp, 'repo')], {
    encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  if (r.status !== 0) {
    cleanup();
    throw new Error(`couldn't fetch ${url}: ${(r.stderr || '').trim().split('\n').pop()}`);
  }
  const dir = fs.realpathSync(path.join(tmp, 'repo'));
  return { dir, commit: git(['rev-parse', '--short', 'HEAD'], dir), cleanup };
}

/** @param {string} root @param {string} pack */
function cacheDir(root, pack) {
  return path.join(root, DIR, 'local', 'packs', pack);
}

/**
 * Fetch a remote pack's skills (instruction files only) into shipwise/local/packs/<pack>/.
 * @param {string} root @param {string} pack @param {string} source
 */
export function fetchPack(root, pack, source) {
  const remote = remoteOf(source);
  if (!remote) throw new Error(`${pack}'s source (${source}) can't be fetched`);
  const c = clone(remote.url);
  try {
    const dest = cacheDir(root, pack);
    fs.rmSync(dest, { recursive: true, force: true });
    const names = [];
    for (const d of findSkillDirs(c.dir, 6)) {
      const name = skillName(d, c.dir, remote.repo);
      if (!NAME.test(name) || fs.existsSync(path.join(dest, name))) continue;
      copyInstructions(d, path.join(dest, name), []);
      names.push(name);
    }
    fs.writeFileSync(path.join(dest, '.fetched.json'), `${JSON.stringify({ source, commit: c.commit, fetched: new Date().toISOString().slice(0, 10) }, null, 2)}\n`);
    return names;
  } finally {
    c.cleanup();
  }
}

/**
 * Declare a pack the repo uses, in shipwise/packs.json, so every teammate's /shipwise can use it.
 * <ref> is an installed pack (gstack), pack:skill, owner/repo or a URL, or a path. A remote pack
 * is fetched now. Nothing is copied into the repo.
 * @param {string} root @param {string} ref @param {{ as?: string, only?: string[] }} [opts]
 * @returns {{ pack: string, source: string, skills: string[], all: boolean, installed: boolean }}
 */
export function declarePack(root, ref, opts = {}) {
  /** @type {{ pack: string, source: string, names: string[], all: boolean, installed: boolean }} */
  let d;
  const local = untilde(ref);
  const remote = isDir(local) ? null : remoteOf(ref);
  if (isDir(local)) {
    const real = fs.realpathSync(local);
    const { top, source } = gitInfo(real);
    const names = findSkillDirs(real, 6).map((x) => skillName(x, top));
    if (!names.length) throw new Error(`no SKILL.md in ${ref}`);
    const isPackRoot = !fs.existsSync(path.join(real, 'SKILL.md')) || (top !== null && real === fs.realpathSync(top));
    d = { pack: slug(path.basename(top ?? real)), source: source.startsWith('github:') || /^https?:/.test(source) ? source : tilde(real), names, all: isPackRoot, installed: false };
  } else if (remote) {
    d = { pack: slug(remote.repo), source: remote.source, names: [], all: true, installed: false };
  } else {
    const all = installedSkills({ root, catalog: true });
    const [packPart, namePart] = ref.includes(':') ? ref.split(':', 2) : [null, ref];
    let pick = packPart ? all.filter((s) => s.pack === slug(packPart) && s.name === namePart) : all.filter((s) => s.pack === slug(ref));
    const whole = !packPart && pick.length > 0;
    if (!packPart && !pick.length) {
      pick = all.filter((s) => s.name === ref);
      if (pick.length > 1) throw new Error(`several skills are called "${ref}": ${pick.map((s) => `${s.pack}:${s.name}`).join(', ')}. Name one as <pack>:${ref}.`);
    }
    if (!pick.length) {
      const packs = [...new Set(all.map((s) => s.pack))];
      throw new Error(`no installed pack or skill called "${ref}"${packs.length ? ` (packs on this machine: ${packs.join(', ')})` : ''}. You can also give owner/repo, a URL or a path.`);
    }
    if (pick[0].where === 'project') throw new Error(`${ref} is already in this repo's .claude/skills/, so every teammate has it. /shipwise uses it as it is.`);
    d = { pack: pick[0].pack, source: pick[0].source, names: pick.map((s) => s.name), all: whole, installed: pick[0].where !== 'catalog' };
  }
  const pack = opts.as ?? d.pack;
  if (!NAME.test(pack)) throw new Error(`"${pack}" isn't a usable pack name; pass --as <name>`);
  if (remote) d.names = fetchPack(root, pack, d.source);
  const only = opts.only?.length ? opts.only : null;
  if (only) {
    const unknown = d.names.length ? only.filter((n) => !d.names.includes(n)) : [];
    if (unknown.length) throw new Error(`${pack} has no skill called ${unknown.join(', ')}`);
  }
  const packs = readPacks(root);
  const prev = packs[pack];
  /** @type {'*' | string[]} */
  let skills = only ?? (d.all ? '*' : d.names);
  if (prev && prev.source === d.source) {
    if (prev.skills === '*' || skills === '*') skills = '*';
    else skills = [...new Set([...prev.skills, ...skills])].sort();
  }
  packs[pack] = { source: d.source, skills };
  writePacks(root, packs);
  return { pack, source: d.source, skills: skills === '*' ? d.names : skills, all: skills === '*', installed: d.installed };
}

// ---------------------------------------------------------------------------------------------
// Resolving: what /shipwise uses, and from where

/**
 * Every skill from outside shipwise/skills/ that the repo can use: installed ones, plus the
 * declared packs (from the machine if installed, else from the cache, fetched if allowed).
 * @param {string} root @param {{ fetch?: boolean }} [opts]
 * @returns {{ originals: Original[], missing: string[] }}
 */
export function originals(root, opts = {}) {
  const installed = installedSkills({ root });
  /** @type {Original[]} */
  const out = [...installed];
  /** @type {string[]} */
  const missing = [];
  for (const [pack, entry] of Object.entries(readPacks(root))) {
    const wanted = (/** @type {string} */ n) => entry.skills === '*' || entry.skills.includes(n);
    const have = installed.filter((s) => s.pack === pack || s.source === entry.source);
    if (have.length) {
      // already on this machine: installed skills are all candidates anyway
      for (const n of entry.skills === '*' ? [] : entry.skills) if (!have.some((s) => s.name === n)) missing.push(`${pack}:${n} (not in the installed ${pack})`);
      continue;
    }
    const local = untilde(entry.source);
    if (!remoteOf(entry.source) && !entry.source.startsWith('plugin:') && isDir(local)) {
      const { top, commit } = gitInfo(local);
      for (const d of findSkillDirs(local, 6)) {
        const name = skillName(d, top);
        if (wanted(name)) out.push({ name, dir: fs.realpathSync(d), pack, source: entry.source, commit, where: 'path' });
      }
      continue;
    }
    const cache = cacheDir(root, pack);
    if (!fs.existsSync(cache) && opts.fetch && remoteOf(entry.source)) {
      try {
        fetchPack(root, pack, entry.source);
      } catch (e) {
        missing.push(`${pack} (${/** @type {Error} */ (e).message})`);
        continue;
      }
    }
    if (!fs.existsSync(cache)) {
      missing.push(entry.source.startsWith('plugin:')
        ? `${pack} (install the ${pack} plugin in Claude Code)`
        : remoteOf(entry.source) ? `${pack} (not fetched yet: ./shipwise/cli skills --update)` : `${pack} (${entry.source} isn't on this machine)`);
      continue;
    }
    let commit = '';
    try {
      commit = JSON.parse(fs.readFileSync(path.join(cache, '.fetched.json'), 'utf8')).commit ?? '';
    } catch {
      // unknown
    }
    for (const name of fs.readdirSync(cache).filter((n) => !n.startsWith('.')).sort()) {
      if (wanted(name) && fs.existsSync(path.join(cache, name, 'SKILL.md'))) out.push({ name, dir: path.join(cache, name), pack, source: entry.source, commit, where: 'cache' });
    }
  }
  return { originals: out, missing };
}

/** @param {string} dir */
function readOrigin(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, '.origin.json'), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The skills /shipwise can use, each read from one place: the repo's own skill or override in
 * shipwise/skills/, else the original. A name two packs share (and the repo doesn't override)
 * gets the id <pack>:<name>. Skills in config.json's skills.ignore are left out.
 * @param {string} root @param {{ fetch?: boolean }} [opts]
 * @returns {{ skills: Skill[], missing: string[] }}
 */
export function resolveSkills(root, opts = {}) {
  const { originals: orig, missing } = originals(root, opts);
  const own = path.join(root, DIR, 'skills');
  /** @type {Skill[]} */
  const skills = [];
  const ownNames = new Set();
  for (const name of safeList(own)) {
    const dir = path.join(own, name);
    if (!fs.existsSync(path.join(dir, 'SKILL.md'))) continue;
    ownNames.add(name);
    const origin = readOrigin(dir);
    const shadowed = orig.filter((o) => o.name === name);
    if (!origin && !shadowed.length) {
      skills.push({ id: name, name, kind: 'repo', pack: '', dir, description: describe(dir), where: `${DIR}/skills` });
      continue;
    }
    const pack = origin?.pack ?? shadowed[0].pack;
    const original = shadowed.find((o) => o.pack === pack) ?? shadowed[0];
    /** @type {Skill} */
    const s = { id: name, name, kind: 'override', pack, dir, description: describe(dir), where: `${DIR}/skills` };
    if (origin) {
      s.edited = sha(readText(path.join(dir, 'SKILL.md')) ?? '') !== origin.copy_sha256;
      const now = original ? readText(path.join(original.dir, 'SKILL.md')) : null;
      s.upstream = now === null ? 'gone' : sha(now) === origin.sha256 ? 'same' : 'changed';
    }
    skills.push(s);
  }
  const rest = orig.filter((o) => !ownNames.has(o.name));
  const count = new Map();
  for (const o of rest) count.set(o.name, (count.get(o.name) ?? 0) + 1);
  for (const o of rest) {
    const id = count.get(o.name) > 1 ? `${o.pack}:${o.name}` : o.name;
    skills.push({ id, name: o.name, kind: 'original', pack: o.pack, dir: o.dir, description: describe(o.dir), where: o.where });
  }
  const ignore = readConfig(root).skills.ignore;
  const ignored = (/** @type {Skill} */ s) => ignore.some((p) => p === s.id || p === s.name || (s.pack && (p === `${s.pack}:${s.name}` || p === `${s.pack}:*`)));
  return { skills: skills.filter((s) => !ignored(s)).sort((a, b) => a.id.localeCompare(b.id)), missing };
}

/**
 * Make the repo's own copy of a skill from outside it, in shipwise/skills/<name>/, so it can be
 * edited for this repo. From then on it overrides the original in shipwise runs; the original
 * is never changed. An existing override is kept unless force is set.
 * @param {string} root @param {string} ref a name, or pack:name @param {{ force?: boolean, date?: string }} [opts]
 * @returns {{ name: string, pack: string, dir: string, kept: boolean, skipped: string[] }}
 */
export function overrideSkill(root, ref, opts = {}) {
  const [packPart, name] = ref.includes(':') ? ref.split(':', 2) : [null, ref];
  if (!NAME.test(name)) throw new Error(`"${name}" isn't a skill name`);
  const all = [...originals(root, { fetch: true }).originals, ...installedSkills({ catalog: true }).filter((s) => s.where === 'catalog')];
  const matches = all.filter((o) => o.name === name && (!packPart || o.pack === packPart));
  const packs = [...new Set(matches.map((o) => o.pack))];
  if (!matches.length) throw new Error(`no skill called "${ref}" outside the repo. ./shipwise/cli skills --installed lists them.`);
  if (packs.length > 1) throw new Error(`several packs have a skill called "${name}": ${packs.join(', ')}. Name one as <pack>:${name}.`);
  const original = matches.find((o) => o.where !== 'catalog') ?? matches[0];
  const dest = path.join(root, DIR, 'skills', name);
  if (fs.existsSync(dest)) {
    const origin = readOrigin(dest);
    if (!origin) throw new Error(`the repo already has its own skill called "${name}" (${DIR}/skills/${name}/), which already takes its place`);
    if (!opts.force) return { name, pack: origin.pack, dir: dest, kept: true, skipped: [] };
    fs.rmSync(dest, { recursive: true, force: true });
  }
  /** @type {string[]} */
  const skipped = [];
  const date = opts.date ?? new Date().toISOString().slice(0, 10);
  const originalText = /** @type {string} */ (readText(path.join(original.dir, 'SKILL.md')));
  copyInstructions(original.dir, dest, skipped, (text) => withHeader(text, original, date));
  const origin = {
    pack: original.pack, name, source: original.source, commit: original.commit || undefined, copied: date,
    sha256: sha(originalText), copy_sha256: sha(/** @type {string} */ (readText(path.join(dest, 'SKILL.md')))),
  };
  fs.writeFileSync(path.join(dest, '.origin.json'), `${JSON.stringify(origin, null, 2)}\n`);
  return { name, pack: original.pack, dir: dest, kept: false, skipped };
}

/** SKILL.md with a note after its frontmatter saying what it overrides. @param {string} text @param {Original} o @param {string} date */
function withHeader(text, o, date) {
  const note = `<!-- This repo's override of ${o.pack}'s ${o.name} skill (${o.source}${o.commit ? ` @ ${o.commit}` : ''}), copied by shipwise on ${date}. shipwise runs use this copy instead of the original, and /shipwise-retro edits it here. The original is unchanged. -->\n`;
  const fm = text.match(/^---\n[\s\S]*?\n---\n/);
  return fm ? `${fm[0]}\n${note}${text.slice(fm[0].length)}` : `${note}\n${text}`;
}

/**
 * Copy a skill's instruction files: .md and .txt, small, at most three levels down, never
 * through a link that leads outside the skill, and only top-level files of a folder that holds
 * other skills (a pack's root skill).
 * @param {string} src @param {string} dest @param {string[]} skipped @param {(text: string) => string} [transform] applied to SKILL.md
 */
function copyInstructions(src, dest, skipped, transform) {
  const base = fs.realpathSync(src);
  const holdsSkills = findSkillDirs(base, 3).length > 1;
  /** @type {string[]} */
  const files = [];
  /** @param {string} rel @param {number} depth */
  const walk = (rel, depth) => {
    for (const e of fs.readdirSync(path.join(base, rel), { withFileTypes: true })) {
      if (SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      const r = path.join(rel, e.name);
      let real;
      try {
        real = fs.realpathSync(path.join(base, r));
      } catch {
        continue;
      }
      if (real !== base && !real.startsWith(base + path.sep)) {
        skipped.push(`${r} (links outside the skill)`);
        continue;
      }
      const st = fs.statSync(real);
      if (st.isDirectory()) {
        if (depth < 3 && !holdsSkills) walk(r, depth + 1);
      } else if (!COPY_EXT.has(path.extname(e.name).toLowerCase())) skipped.push(`${r} (not an instruction file)`);
      else if (st.size > MAX_FILE) skipped.push(`${r} (over 256 KB)`);
      else if (files.length >= MAX_FILES) skipped.push(`${r} (over ${MAX_FILES} files)`);
      else files.push(r);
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

/** @param {string} dir */
function safeList(dir) {
  try {
    return fs.readdirSync(dir).filter((n) => !n.startsWith('.')).sort();
  } catch {
    return [];
  }
}
