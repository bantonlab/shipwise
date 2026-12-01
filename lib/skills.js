/**
 * Skills for workflows: the repo's own, in .agents/skills/<name>/, and importing more from
 * packs such as gstack and pstack.
 *
 * A workflow agent follows the repo's copy of a skill when there is one
 * (.agents/skills/<name>/SKILL.md), and otherwise loads it by name with the Skill tool, from
 * wherever Claude Code finds it: ~/.claude/skills/ or an installed plugin (`pack:name`). Skills
 * in the repo are committed with it, so teammates get the same ones and the repo can change
 * them; an installed skill works only for people who have it installed.
 *
 * Importing copies a skill into the repo from where it's installed on this
 * machine (~/.claude/skills, where gstack clones itself, or an installed plugin, as pstack is),
 * or from a GitHub repo. Only instruction files (.md, .txt) are copied: never scripts or
 * binaries, and nothing through a link that leads outside the skill.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { claudeConfigDir } from './runs.js';

/** Where the repo's skills live, relative to its root. */
export const SKILLS_DIR = '.agents/skills';

/** shipwise's own commands in .agents/skills/, which aren't skills for workflows. */
export const OWN_COMMANDS = ['shipwise', 'shipwise-setup'];

const COPY_EXT = new Set(['.md', '.txt']);
const MAX_FILE = 256 * 1024;
const MAX_FILES = 50;
const SKIP_DIRS = new Set(['.git', 'node_modules']);
const NAME = /^[a-zA-Z0-9][\w.-]{0,63}$/;

/**
 * A skill the page can offer.
 *
 * @typedef {object} SkillInfo
 * @property {string} name - Its folder name, which workflows use.
 * @property {string} description - Its one-line description.
 */

/**
 * A skill installed on this machine, outside the repo.
 *
 * @typedef {object} InstalledSkill
 * @property {string} name - Its folder name.
 * @property {string} pack - The pack it belongs to: a git repo's name (gstack), a plugin's
 *   name (pstack), or "personal".
 * @property {string} dir - Its folder.
 * @property {string} description - Its one-line description.
 * @property {string} loadName - The name Claude Code loads it by (`review` for a skill in
 *   ~/.claude/skills/, `pstack:ship` for a plugin's), or '' when Claude Code doesn't load it at
 *   all, such as a skill inside a pack's clone that isn't linked into ~/.claude/skills/.
 * @property {boolean} typedOnly - Marked `disable-model-invocation`, so agents can't load it.
 */

/**
 * A skill the page's picker offers.
 *
 * @typedef {object} PickerSkill
 * @property {string} name - The name a workflow uses: the folder name for the repo's own, else
 *   the name Claude Code loads it by.
 * @property {string} description - Its one-line description.
 * @property {string} source - "repo" for the repo's own, else the pack it's installed from.
 * @property {boolean} typedOnly - Agents can't load it by name: only the repo's own copy works.
 */

/**
 * What an import did.
 *
 * @typedef {object} ImportResult
 * @property {string[]} imported - Skills copied into .agents/skills/.
 * @property {string[]} kept - Skills already in the repo, left as they are.
 * @property {string[]} skipped - Files left out, each with why.
 */

// ---------------------------------------------------------------------------------------------
// Listing

/**
 * The repo's skills, in .agents/skills/, without shipwise's own commands.
 *
 * @param {string} root - The repo root.
 * @returns {SkillInfo[]} The skills, by name.
 */
export function repoSkills(root) {
  const dir = path.join(root, SKILLS_DIR);

  return safeList(dir)
    .filter((name) => !OWN_COMMANDS.includes(name) && fs.existsSync(path.join(dir, name, 'SKILL.md')))
    .map((name) => ({ name, description: describe(path.join(dir, name)) }));
}

/**
 * Skills installed on this machine: personal ones in ~/.claude/skills (named by the git repo
 * they're in, so a gstack clone is "gstack") and installed plugins' (named by plugin).
 *
 * @returns {InstalledSkill[]} The skills, by pack then name.
 */
export function installedSkills() {
  /** @type {Map<string, InstalledSkill>} */
  const found = new Map();
  const config = claudeConfigDir();

  // Claude Code loads a personal skill only from a folder (or link) right in ~/.claude/skills/,
  // by that folder's name
  const personal = path.join(config, 'skills');
  /** @type {Map<string, string>} */
  const loadNames = new Map();
  for (const name of safeList(personal)) {
    const dir = path.join(personal, name);
    if (!fs.existsSync(path.join(dir, 'SKILL.md'))) continue;
    try {
      loadNames.set(fs.realpathSync(dir), name);
    } catch {
      // a broken link: Claude Code can't load it either
    }
  }

  for (const dir of findSkillDirs(personal, 3)) {
    const real = fs.realpathSync(dir);
    const top = gitTop(real);
    const pack = top ? path.basename(top) : 'personal';
    const name = top && real === fs.realpathSync(top) ? pack : path.basename(dir);
    const loadName = loadNames.get(real) ?? '';
    // a second copy deeper down (a synced folder, say) doesn't hide the one Claude Code loads
    if (!loadName && found.get(`${pack}/${name}`)?.loadName) continue;
    found.set(`${pack}/${name}`, {
      name, pack, dir: real, description: describe(real), loadName, typedOnly: typedOnly(real),
    });
  }

  for (const dir of findSkillDirs(path.join(config, 'plugins', 'cache'), 8)) {
    if (path.basename(path.dirname(dir)) !== 'skills') continue;
    const pluginRoot = path.dirname(path.dirname(dir));
    let pack = path.basename(pluginRoot);
    try {
      const manifest = path.join(pluginRoot, '.claude-plugin', 'plugin.json');
      pack = JSON.parse(fs.readFileSync(manifest, 'utf8')).name || pack;
    } catch {
      // no manifest: the folder name will do
    }
    const name = path.basename(dir);
    found.set(`${pack}/${name}`, {
      name, pack, dir: fs.realpathSync(dir), description: describe(dir),
      loadName: `${pack}:${name}`, typedOnly: typedOnly(dir),
    });
  }

  return [...found.values()].sort((a, b) => a.pack.localeCompare(b.pack) || a.name.localeCompare(b.name));
}

/**
 * Every skill a workflow agent can follow, for the page's skill picker: the repo's own first,
 * then the ones installed on this machine that Claude Code loads by name. An installed skill
 * with the same name as one of the repo's is left out, since agents follow the repo's copy.
 *
 * @param {string} root - The repo root.
 * @returns {PickerSkill[]} The skills.
 */
export function pickerSkills(root) {
  /** @type {PickerSkill[]} */
  const skills = repoSkills(root).map((skill) => ({ ...skill, source: 'repo', typedOnly: false }));
  const taken = new Set(skills.map((skill) => skill.name));

  for (const skill of installedSkills()) {
    if (!skill.loadName || taken.has(skill.loadName)) continue;
    taken.add(skill.loadName);
    skills.push({
      name: skill.loadName,
      description: skill.description,
      source: skill.pack,
      typedOnly: skill.typedOnly,
    });
  }

  return skills;
}

// ---------------------------------------------------------------------------------------------
// Importing

/**
 * Copies skills into the repo's .agents/skills/, from where they're installed or from GitHub.
 *
 * @param {string} root - The repo root.
 * @param {string} ref - What to import: an installed pack (gstack), pack:skill (gstack:review),
 *   a skill name, owner/repo or a git URL, or a folder.
 * @param {object} [opts] - How.
 * @param {string[]} [opts.only] - Import only these skills from the pack.
 * @param {boolean} [opts.force] - Replace skills the repo already has.
 * @returns {ImportResult} What it did.
 * @throws {Error} When nothing matches.
 */
export function importSkills(root, ref, opts = {}) {
  const remote = remoteUrl(ref);
  if (remote) {
    const checkout = clone(remote);
    try {
      const skills = findSkillDirs(checkout, 4).map((dir) => ({
        name: dir === checkout ? path.basename(remote).replace(/\.git$/, '') : path.basename(dir),
        dir,
      }));
      return copyAll(root, pick(skills, opts.only, ref), opts.force);
    } finally {
      fs.rmSync(path.dirname(checkout), { recursive: true, force: true });
    }
  }

  const folder = ref.startsWith('~/') ? path.join(os.homedir(), ref.slice(2)) : path.resolve(ref);
  if ((ref.includes('/') || ref.startsWith('.')) && fs.existsSync(folder)) {
    const skills = findSkillDirs(folder, 4).map((dir) => ({ name: path.basename(dir), dir }));
    return copyAll(root, pick(skills, opts.only, ref), opts.force);
  }

  const [pack, skill] = ref.includes(':') ? ref.split(':', 2) : [ref, ''];
  const installed = installedSkills();
  let matches = installed.filter((each) => each.pack === pack && (!skill || each.name === skill));
  // a bare name that's no pack is a skill's name
  if (!matches.length && !skill) matches = installed.filter((each) => each.name === ref);
  if (!matches.length) {
    const packs = [...new Set(installed.map((each) => each.pack))].join(', ') || 'none';
    throw new Error(`nothing installed matches "${ref}" (packs here: ${packs}). `
      + 'Or give owner/repo, a git URL or a folder.');
  }

  return copyAll(root, pick(matches, opts.only, ref), opts.force);
}

/**
 * The skills to import, narrowed to `only` when given.
 *
 * @param {{ name: string, dir: string }[]} skills - The skills found.
 * @param {string[] | undefined} only - The names wanted.
 * @param {string} ref - What was asked for, for the error.
 * @returns {{ name: string, dir: string }[]} The skills to import.
 */
function pick(skills, only, ref) {
  const wanted = only?.length ? skills.filter((skill) => only.includes(skill.name)) : skills;
  if (!wanted.length) throw new Error(`no skills found in ${ref}${only?.length ? ` named ${only.join(', ')}` : ''}`);

  return wanted;
}

/**
 * Copies each skill into .agents/skills/<name>/, keeping ones the repo already has unless
 * forced.
 *
 * @param {string} root - The repo root.
 * @param {{ name: string, dir: string }[]} skills - The skills.
 * @param {boolean} [force] - Replace skills the repo already has.
 * @returns {ImportResult} What it did.
 */
function copyAll(root, skills, force) {
  /** @type {ImportResult} */
  const result = { imported: [], kept: [], skipped: [] };

  for (const skill of skills) {
    if (!NAME.test(skill.name) || OWN_COMMANDS.includes(skill.name)) {
      result.skipped.push(`${skill.name} (not a usable skill name)`);
      continue;
    }
    const dest = path.join(root, SKILLS_DIR, skill.name);
    if (fs.existsSync(dest) && !force) {
      result.kept.push(skill.name);
      continue;
    }

    fs.rmSync(dest, { recursive: true, force: true });
    /** @type {string[]} */
    const skipped = [];
    copyInstructions(skill.dir, dest, skipped);
    result.skipped.push(...skipped.map((file) => `${skill.name}/${file}`));
    result.imported.push(skill.name);
  }

  return result;
}

/**
 * A git URL to clone, when a reference names a remote rather than something on this machine.
 *
 * @param {string} ref - owner/repo, github:owner/repo, or an https or file URL.
 * @returns {string | null} The URL, or null.
 */
function remoteUrl(ref) {
  const github = ref.match(/^(?:github:)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/);
  if (github && !fs.existsSync(path.resolve(ref))) return `https://github.com/${github[1]}/${github[2]}.git`;
  if (/^(https|file):\/\/\S+$/.test(ref)) return ref;

  return null;
}

/**
 * Shallow-clones a remote into a temp folder.
 *
 * @param {string} url - The git URL.
 * @returns {string} The clone's folder; its parent is a temp folder to remove afterwards.
 */
function clone(url) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-import-'));
  const dir = path.join(tmp, 'repo');
  const result = spawnSync('git', ['clone', '--depth', '1', '--quiet', url, dir], {
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  if (result.status !== 0) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw new Error(`couldn't fetch ${url}: ${(result.stderr || '').trim().split('\n').pop()}`);
  }

  return fs.realpathSync(dir);
}

/**
 * Copies a skill's instruction files: .md and .txt, small, at most three levels down, never
 * through a link that leads outside the skill. A folder that holds other skills (a pack's root
 * skill) gives only its top-level files, leaving those skills to be copied on their own.
 *
 * @param {string} src - The skill's folder.
 * @param {string} dest - The folder to copy into.
 * @param {string[]} skipped - Collects each file left out, with why.
 */
function copyInstructions(src, dest, skipped) {
  const base = fs.realpathSync(src);
  const holdsSkills = findSkillDirs(base, 3).length > 1;
  /** @type {string[]} */
  const files = [];

  /**
   * Collects the files to copy from one folder.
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
  for (const rel of files) {
    fs.mkdirSync(path.dirname(path.join(dest, rel)), { recursive: true });
    fs.copyFileSync(path.join(base, rel), path.join(dest, rel));
  }
}

// ---------------------------------------------------------------------------------------------
// Helpers

/**
 * Every folder holding a SKILL.md under root, up to maxDepth levels down. Follows links,
 * because gstack links its skills into ~/.claude/skills, but visits each real folder once.
 *
 * @param {string} root - The folder to search.
 * @param {number} maxDepth - How many levels below root to look.
 * @returns {string[]} The skill folders.
 */
function findSkillDirs(root, maxDepth) {
  /** @type {string[]} */
  const out = [];
  const seen = new Set();

  /**
   * Records a folder if it's a skill, then searches its subfolders.
   *
   * @param {string} dir - The folder.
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
    for (const name of safeList(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const child = path.join(dir, name);
      if (isDir(child)) walk(child, depth + 1);
    }
  };

  walk(root, 0);
  return out;
}

/**
 * The top folder of the git repo a folder is in: the nearest folder up from it holding a .git.
 * Read from the file system rather than asked of git, which is quicker for many skills.
 *
 * @param {string} dir - The folder.
 * @returns {string | null} The top folder, or null outside a repo.
 */
function gitTop(dir) {
  for (let at = dir; ; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, '.git'))) return at;
    if (path.dirname(at) === at) return null;
  }
}

/**
 * Whether a skill is marked `disable-model-invocation: true`, so only a person can start it:
 * an agent's Skill tool won't load it.
 *
 * @param {string} dir - The skill's folder.
 * @returns {boolean} True when it's marked.
 */
function typedOnly(dir) {
  try {
    const frontmatter = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8').match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
    return /^disable-model-invocation:[ \t]*["']?true["']?[ \t]*$/m.test(frontmatter);
  } catch {
    return false;
  }
}

/**
 * A skill's one-line description, from its frontmatter.
 *
 * @param {string} dir - The skill's folder.
 * @returns {string} The description, or ''.
 */
function describe(dir) {
  let text = '';
  try {
    text = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
  } catch {
    return '';
  }
  const frontmatter = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
  const match = frontmatter.match(/^description:[ \t]*(.*)$/m);
  if (!match) return '';

  // a YAML block (`description: >-` then indented lines) is joined into one line
  if (/^[>|][-+]?\s*$/.test(match[1])) {
    const after = frontmatter.slice((match.index ?? 0) + match[0].length + 1).split('\n');
    const end = after.findIndex((line) => line.trim() && !/^\s/.test(line));
    return (end < 0 ? after : after.slice(0, end)).map((line) => line.trim()).filter(Boolean).join(' ');
  }

  return match[1].trim().replace(/^(["'])(.*)\1$/, '$2');
}

/**
 * Whether a path is a folder, following links.
 *
 * @param {string} filePath - The path.
 * @returns {boolean} True for a folder.
 */
function isDir(filePath) {
  try {
    return fs.statSync(filePath).isDirectory();
  } catch {
    return false;
  }
}

/**
 * A folder's entries, without hidden ones.
 *
 * @param {string} dir - The folder.
 * @returns {string[]} The names, sorted; none when it can't be read.
 */
function safeList(dir) {
  try {
    return fs.readdirSync(dir).filter((name) => !name.startsWith('.')).sort();
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Links for Claude Code

/** Where Claude Code looks for a repo's skills; it doesn't read .agents/skills/. */
export const CLAUDE_SKILLS_DIR = '.claude/skills';

/**
 * Links each skill in .agents/skills/ into .claude/skills/, so Claude Code finds them itself,
 * by their descriptions. Only in a repo with a CLAUDE.md (one that uses Claude Code), never
 * over anything already in .claude/skills/, and not on Windows, where links need special
 * rights and git checks them out as plain files; there, the CLAUDE.md section is enough.
 * Each link is relative, `../../.agents/skills/<name>`, so it works in every clone.
 *
 * @param {string} root - The repo root.
 * @returns {string[]} The skills linked now.
 */
export function linkForClaude(root) {
  if (process.platform === 'win32' || !fs.existsSync(path.join(root, 'CLAUDE.md'))) return [];
  let names = [];
  try {
    names = fs.readdirSync(path.join(root, SKILLS_DIR), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(root, SKILLS_DIR, entry.name, 'SKILL.md')))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }

  /** @type {string[]} */
  const linked = [];
  for (const name of names) {
    const link = path.join(root, CLAUDE_SKILLS_DIR, name);
    // lstat: a link that's there, even a broken one, is left alone
    if (lstatOrNull(link)) continue;
    fs.mkdirSync(path.dirname(link), { recursive: true });
    try {
      fs.symlinkSync(path.posix.join('..', '..', SKILLS_DIR, name), link, 'dir');
      linked.push(name);
    } catch {
      // the file system can't link: the CLAUDE.md section still points at the skill
    }
  }

  return linked;
}

/**
 * A path's own stats, without following a link.
 *
 * @param {string} file - The path.
 * @returns {fs.Stats | null} Its stats, or null when nothing is there.
 */
function lstatOrNull(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}
