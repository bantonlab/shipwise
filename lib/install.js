// `shipwise init`, `shipwise upgrade` and `shipwise doctor`.
//
// What belongs to whom:
//   shipwise's (upgrade replaces them while unedited)   .claude/skills/shipwise, shipwise-retro, shipwise-setup
//                                                       .claude/agents/shipwise-*.md, .claude/hooks/shipwise-stop.mjs
//                                                       shipwise/cli, shipwise/version.json, the CLAUDE.md section
//   the repo's (written once by init, never replaced)   shipwise/skills/, rubric.md, config.json, tasks/, packs.json
//   nobody's business                                   every other file in .claude/, and everything outside the repo
//
// version.json records the sha256 of each shipwise file as installed, so upgrade can tell an
// untouched file (replace it) from one edited in the repo (keep it, and put the new version in
// shipwise/local/upgrade/ to merge).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from './config.js';
import { DIR } from './runs.js';
import { resolveSkills } from './skills.js';

export const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATES = path.join(PKG, 'templates');
const HOOK_FILE = 'shipwise-stop.mjs';
export const HOOK_COMMAND = `node "$CLAUDE_PROJECT_DIR/.claude/hooks/${HOOK_FILE}"`;
const SECTION_START = '<!-- shipwise:start';
const SECTION_END = '<!-- shipwise:end -->';
const SECTION_KEY = 'CLAUDE.md#shipwise';
const GITIGNORE = ['# shipwise', `${DIR}/local/`];

/** @param {string} s */
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
/** @param {string} rel */
const template = (rel) => fs.readFileSync(path.join(TEMPLATES, rel), 'utf8');

/** Relative paths of every file under dir. @param {string} dir */
function walk(dir) {
  return fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => fs.statSync(path.join(dir, f)).isFile())
    .sort();
}

/** shipwise's own files: repo path → template content. */
function coreFiles() {
  /** @type {Map<string, { content: string, mode: number }>} */
  const files = new Map();
  for (const f of walk(path.join(TEMPLATES, 'commands'))) files.set(path.posix.join('.claude/skills', f.split(path.sep).join('/')), { content: template(path.join('commands', f)), mode: 0o644 });
  for (const f of walk(path.join(TEMPLATES, 'agents'))) files.set(`.claude/agents/${f}`, { content: template(path.join('agents', f)), mode: 0o644 });
  files.set(`.claude/hooks/${HOOK_FILE}`, { content: template(path.join('hooks', HOOK_FILE)), mode: 0o755 });
  return files;
}

/** @param {string} root @param {string} rel */
function readRel(root, rel) {
  try {
    return fs.readFileSync(path.join(root, rel), 'utf8');
  } catch {
    return null;
  }
}

/** @param {string} root @param {string} rel @param {string} content @param {number} [mode] */
function writeRel(root, rel, content, mode = 0o644) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, { mode });
  fs.chmodSync(abs, mode);
}

/** @param {string} root @returns {{ version?: string, source?: string, files?: Record<string, string> }} */
export function readVersion(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, DIR, 'version.json'), 'utf8'));
  } catch {
    return {};
  }
}

/**
 * Copy shipwise into a repo. Nothing that exists is overwritten except shipwise/cli and
 * version.json. Returns the paths it created or changed.
 * @param {string} root @param {{ user: string, wrapper: string, version: string, source: string }} opts
 */
export function install(root, { user, wrapper, version, source }) {
  /** @type {string[]} */
  const changed = [];
  /** @param {string} rel @param {string} content @param {number} [mode] */
  const create = (rel, content, mode) => {
    if (readRel(root, rel) !== null) return;
    writeRel(root, rel, content, mode);
    changed.push(rel);
  };
  /** @type {Record<string, string>} */
  const hashes = {};
  for (const [rel, f] of coreFiles()) {
    create(rel, f.content, f.mode);
    hashes[rel] = sha(f.content);
  }
  // the repo's own skills, rubric and settings: written once, then the repo's to change
  for (const skill of fs.readdirSync(path.join(TEMPLATES, 'skills')).sort()) {
    const dest = path.join(root, DIR, 'skills', skill);
    if (fs.existsSync(dest)) continue;
    fs.cpSync(path.join(TEMPLATES, 'skills', skill), dest, { recursive: true });
    changed.push(`${DIR}/skills/${skill}/`);
  }
  create(`${DIR}/README.md`, template('folder-README.md'));
  create(`${DIR}/rubric.md`, template('rubric.md'));
  create(`${DIR}/config.json`, DEFAULT_CONFIG);
  for (const f of walk(path.join(TEMPLATES, 'tasks', 'Username'))) create(path.join(DIR, 'tasks', user, f), template(path.join('tasks', 'Username', f)));

  if (addStopHook(root)) changed.push('.claude/settings.json (Stop hook)');
  if (addClaudeMdSection(root)) changed.push('CLAUDE.md (## shipwise section)');
  hashes[SECTION_KEY] = sha(sectionSkeleton(template('claude-md-section.md')));
  if (addGitignore(root)) changed.push('.gitignore');
  const versionJson = `${JSON.stringify({ version, source, files: hashes }, null, 2)}\n`;
  for (const [rel, content, mode] of /** @type {[string, string, number][]} */ ([[`${DIR}/cli`, wrapper, 0o755], [`${DIR}/version.json`, versionJson, 0o644]])) {
    if (readRel(root, rel) === content) continue;
    writeRel(root, rel, content, mode);
    changed.push(rel);
  }
  return changed;
}

/**
 * Bring shipwise's own files up to this version. A file that's unchanged since it was installed
 * is replaced; one edited in the repo is kept, with the new version written to
 * shipwise/local/upgrade/<path> for merging (force replaces it instead). Files this version no
 * longer has are deleted if unedited. The repo's skills, rubric, config, tasks and scores, and
 * every other file in .claude/, are never touched.
 * @param {string} root @param {{ wrapper: string, version: string, source: string, force?: boolean }} opts
 */
export function upgrade(root, { wrapper, version, source, force = false }) {
  const prev = readVersion(root);
  const recorded = prev.files ?? {};
  /** @type {{ from: string, to: string, updated: string[], added: string[], edited: string[], removed: string[], orphaned: string[] }} */
  const out = { from: prev.version ?? 'unknown', to: version, updated: [], added: [], edited: [], removed: [], orphaned: [] };
  /** @type {Record<string, string>} */
  const hashes = {};
  const core = coreFiles();
  for (const [rel, f] of core) {
    hashes[rel] = sha(f.content);
    const cur = readRel(root, rel);
    if (cur === f.content) continue;
    if (cur === null) {
      writeRel(root, rel, f.content, f.mode);
      out.added.push(rel);
    } else if (force || recorded[rel] === sha(cur)) {
      writeRel(root, rel, f.content, f.mode);
      out.updated.push(rel);
    } else {
      writeRel(root, path.join(DIR, 'local', 'upgrade', rel), f.content);
      out.edited.push(rel);
    }
  }
  for (const [rel, hash] of Object.entries(recorded)) {
    if (core.has(rel) || rel === SECTION_KEY) continue;
    const cur = readRel(root, rel);
    if (cur === null) continue;
    if (force || sha(cur) === hash) {
      fs.rmSync(path.join(root, rel));
      out.removed.push(rel);
    } else out.orphaned.push(rel);
  }

  // the CLAUDE.md section: replaced if only its filled-in lines changed, keeping those lines
  const tmpl = template('claude-md-section.md');
  hashes[SECTION_KEY] = sha(sectionSkeleton(tmpl));
  const file = path.join(root, 'CLAUDE.md');
  const md = readRel(root, 'CLAUDE.md') ?? '';
  const at = md.indexOf(SECTION_START);
  const end = md.indexOf(SECTION_END, at);
  if (at < 0 || end < 0) {
    if (addClaudeMdSection(root)) out.added.push('CLAUDE.md (## shipwise section)');
  } else {
    const current = md.slice(at, end + SECTION_END.length);
    const merged = mergeSection(current, tmpl.trimEnd());
    if (merged !== current) {
      if (force || recorded[SECTION_KEY] === sha(sectionSkeleton(current))) {
        fs.writeFileSync(file, md.slice(0, at) + merged + md.slice(end + SECTION_END.length));
        out.updated.push('CLAUDE.md (## shipwise section)');
      } else {
        writeRel(root, path.join(DIR, 'local', 'upgrade', 'CLAUDE.md-section.md'), `${merged}\n`);
        out.edited.push('CLAUDE.md (## shipwise section)');
      }
    }
  }
  if (addStopHook(root)) out.added.push('.claude/settings.json (Stop hook)');
  addGitignore(root);
  writeRel(root, `${DIR}/cli`, wrapper, 0o755);
  writeRel(root, `${DIR}/version.json`, `${JSON.stringify({ version, source, files: hashes }, null, 2)}\n`);
  return out;
}

/** A section's lines with the ones that get filled in (`- Key: …` and what continues them) removed. @param {string} text */
function sectionSkeleton(text) {
  return fillable(text).rest.join('\n').trim();
}

/**
 * Split a section into its fillable entries (`- Key: <fill in …>` in the template, or whatever the
 * repo wrote under that key, with indented lines that continue it) and the rest.
 * @param {string} text
 */
function fillable(text) {
  const keys = new Set([...template('claude-md-section.md').matchAll(/^- ([A-Z][^:\n]*):.*<fill in/gm)].map((m) => m[1]));
  /** @type {Map<string, string[]>} */
  const entries = new Map();
  /** @type {string[]} */
  const rest = [];
  /** @type {string[] | null} */
  let cur = null;
  for (const line of text.split('\n')) {
    const key = line.match(/^- ([A-Z][^:\n]*):/)?.[1];
    if (key && keys.has(key)) {
      cur = [line];
      entries.set(key, cur);
      rest.push(`- ${key}:`);
    } else if (cur && /^\s+\S/.test(line)) cur.push(line);
    else {
      cur = null;
      rest.push(line);
    }
  }
  return { entries, rest };
}

/** The new section, with the repo's filled-in lines kept. @param {string} current @param {string} tmpl */
function mergeSection(current, tmpl) {
  const filled = fillable(current).entries;
  const { entries } = fillable(tmpl);
  let out = tmpl;
  for (const [key, lines] of entries) {
    const mine = filled.get(key);
    if (mine && !mine.join('\n').includes('<fill in')) out = out.replace(lines.join('\n'), () => mine.join('\n'));
  }
  return out;
}

/** Register the Stop hook in .claude/settings.json unless it's there. @param {string} root */
function addStopHook(root) {
  const file = path.join(root, '.claude', 'settings.json');
  /** @type {any} */
  let settings = {};
  if (fs.existsSync(file)) {
    try {
      settings = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      throw new Error(`.claude/settings.json isn't valid JSON (${/** @type {Error} */ (e).message}). Fix it and rerun.`);
    }
  }
  if (hasStopHook(settings)) return false;
  settings.hooks ??= {};
  settings.hooks.Stop ??= [];
  settings.hooks.Stop.push({ hooks: [{ type: 'command', command: HOOK_COMMAND }] });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  return true;
}

/** @param {any} settings */
function hasStopHook(settings) {
  const groups = Array.isArray(settings?.hooks?.Stop) ? settings.hooks.Stop : [];
  return groups.some((/** @type {any} */ g) => (Array.isArray(g?.hooks) ? g.hooks : []).some((/** @type {any} */ h) => String(h?.command ?? '').includes(HOOK_FILE)));
}

/** Append the ## shipwise section to CLAUDE.md (creating it) unless it's there. @param {string} root */
function addClaudeMdSection(root) {
  const file = path.join(root, 'CLAUDE.md');
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (current.includes(SECTION_START)) return false;
  const sep = !current ? '' : current.endsWith('\n\n') ? '' : current.endsWith('\n') ? '\n' : '\n\n';
  fs.writeFileSync(file, `${current || '# CLAUDE.md\n\n'}${sep}${template('claude-md-section.md')}`);
  return true;
}

/** @param {string} root */
function addGitignore(root) {
  const file = path.join(root, '.gitignore');
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (current.split('\n').includes(GITIGNORE[1])) return false;
  const sep = !current || current.endsWith('\n') ? '' : '\n';
  fs.writeFileSync(file, `${current}${sep}${current ? '\n' : ''}${GITIGNORE.join('\n')}\n`);
  return true;
}

/**
 * The install checks: [ok, what] pairs.
 * @param {string} root @param {{ hasClaude: boolean }} env
 * @returns {[boolean, string][]}
 */
export function doctor(root, { hasClaude }) {
  const exists = (/** @type {string} */ rel) => fs.existsSync(path.join(root, rel));
  /** @type {any} */
  let settings = null;
  try {
    settings = JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8'));
  } catch {
    // reported below
  }
  const claudeMd = readRel(root, 'CLAUDE.md') ?? '';
  const generic = (/** @type {string} */ rel) => (readRel(root, rel) ?? '').includes('Starting point from shipwise');
  const own = exists(`${DIR}/skills`) ? fs.readdirSync(path.join(root, DIR, 'skills')) : [];
  const untailored = own.filter((s) => generic(`${DIR}/skills/${s}/SKILL.md`));
  if (generic(`${DIR}/rubric.md`)) untailored.push('rubric.md');
  const { missing } = resolveSkills(root, { fetch: false });
  return [
    [hasClaude, 'Claude Code (claude) is on PATH'],
    [['shipwise', 'shipwise-retro', 'shipwise-setup'].every((s) => exists(`.claude/skills/${s}/SKILL.md`)), 'the /shipwise, /shipwise-retro and /shipwise-setup commands are in .claude/skills/'],
    [['shipwise-reviewer', 'shipwise-tester', 'shipwise-scorer'].every((a) => exists(`.claude/agents/${a}.md`)), 'the shipwise-reviewer, shipwise-tester and shipwise-scorer agents are in .claude/agents/'],
    [exists(`.claude/hooks/${HOOK_FILE}`) && hasStopHook(settings), 'the Stop hook is installed and registered in .claude/settings.json'],
    [exists(`${DIR}/skills/review-core/SKILL.md`), `review-core is in ${DIR}/skills/ (every review uses it)`],
    [exists(`${DIR}/rubric.md`), `the rubric is at ${DIR}/rubric.md`],
    [claudeMd.includes(SECTION_START), 'CLAUDE.md has the ## shipwise section'],
    [!/<fill in/.test(claudeMd), "CLAUDE.md's ## shipwise section is filled in (run /shipwise-setup)"],
    [!untailored.length, untailored.length ? `skills and rubric tailored to this repo (still generic: ${untailored.join(', ')}; run /shipwise-setup)` : 'skills and rubric tailored to this repo'],
    [!missing.length, missing.length ? `packs in ${DIR}/packs.json are available (missing: ${missing.join('; ')})` : `packs in ${DIR}/packs.json are available`],
  ];
}
