/**
 * `shipwise init`, `shipwise upgrade` and `shipwise doctor`.
 *
 * What belongs to whom:
 *
 * - shipwise's (upgrade replaces them while unedited): .claude/skills/shipwise,
 *   shipwise-setup; .claude/agents/shipwise-*.md; .claude/hooks/shipwise-stop.mjs; shipwise/cli;
 *   shipwise/version.json; the CLAUDE.md section.
 * - the repo's (written once by init, never replaced): shipwise/skills/, rubric.md, config.json,
 *   tasks/, packs.json.
 * - nobody's business: every other file in .claude/, and everything outside the repo.
 *
 * version.json records the sha256 of each shipwise file as installed, so upgrade can tell an
 * untouched file (replace it) from one edited in the repo (keep it, and put the new version in
 * shipwise/local/upgrade/ to merge).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from './config.js';
import { errorMessage } from './errors.js';
import { DIR } from './runs.js';
import { resolveSkills } from './skills.js';

export const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATES = path.join(PKG, 'templates');
const HOOK_FILE = 'shipwise-stop.mjs';
export const HOOK_COMMAND = `node "$CLAUDE_PROJECT_DIR/.claude/hooks/${HOOK_FILE}"`;
const SECTION_START = '<!-- shipwise:start';
const SECTION_END = '<!-- shipwise:end -->';
const SECTION_KEY = 'CLAUDE.md#shipwise';
const SECTION_LABEL = 'CLAUDE.md (## shipwise section)';
const STOP_HOOK_LABEL = '.claude/settings.json (Stop hook)';
const GITIGNORE = ['# shipwise', `${DIR}/local/`];

/**
 * One of shipwise's own files, as this version ships it.
 *
 * @typedef {object} CoreFile
 * @property {string} content - The file's content.
 * @property {number} mode - Its file mode.
 */

/**
 * shipwise/version.json: what was installed, and the hash of each shipwise file at the time.
 *
 * @typedef {object} VersionInfo
 * @property {string} [version] - The installed shipwise version.
 * @property {string} [source] - Where it was installed from.
 * @property {Record<string, string>} [files] - Repo path (or SECTION_KEY) → sha256 as installed.
 */

/**
 * What upgrade did, file by file.
 *
 * @typedef {object} UpgradeResult
 * @property {string} from - The version upgraded from, or "unknown".
 * @property {string} to - The version upgraded to.
 * @property {string[]} updated - Files replaced with the new version.
 * @property {string[]} added - Files that were missing and are now installed.
 * @property {string[]} edited - Files edited in the repo and kept; the new version is in
 *   shipwise/local/upgrade/ to merge.
 * @property {string[]} removed - Files this version no longer has, deleted because unedited.
 * @property {string[]} orphaned - Files this version no longer has, kept because edited.
 */

/**
 * A CLAUDE.md section split into the lines the repo fills in and everything else.
 *
 * @typedef {object} SplitSection
 * @property {Map<string, string[]>} entries - Each fillable key, with its line and the
 *   lines that continue it.
 * @property {string[]} rest - The other lines, with each fillable entry reduced to `- Key:`.
 */

// ---------------------------------------------------------------------------------------------
// Files

/**
 * The sha256 of some text, as hex.
 *
 * @param {string} text - The text to hash.
 * @returns {string} The hex digest.
 */
function sha(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/**
 * A template file's content.
 *
 * @param {string} rel - The path under templates/.
 * @returns {string} The content.
 */
function template(rel) {
  return fs.readFileSync(path.join(TEMPLATES, rel), 'utf8');
}

/**
 * Relative paths of every file under a folder.
 *
 * @param {string} dir - The folder.
 * @returns {string[]} The paths, sorted.
 */
function walk(dir) {
  return fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => fs.statSync(path.join(dir, file)).isFile())
    .sort();
}

/**
 * shipwise's own files, as this version ships them.
 *
 * @returns {Map<string, CoreFile>} Repo path → content and mode.
 */
function coreFiles() {
  /** @type {Map<string, CoreFile>} */
  const files = new Map();

  for (const file of walk(path.join(TEMPLATES, 'commands'))) {
    const rel = path.posix.join('.claude/skills', file.split(path.sep).join('/'));
    files.set(rel, { content: template(path.join('commands', file)), mode: 0o644 });
  }
  for (const file of walk(path.join(TEMPLATES, 'agents'))) {
    const content = template(path.join('agents', file));
    files.set(`.claude/agents/${file}`, { content, mode: 0o644 });
  }
  files.set(`.claude/hooks/${HOOK_FILE}`, {
    content: template(path.join('hooks', HOOK_FILE)),
    mode: 0o755,
  });

  return files;
}

/**
 * Deletes a folder shipwise emptied, and its parents up to .claude/ or shipwise/.
 *
 * Why: when a version drops a whole command (shipwise-retro, in earlier versions), deleting its files
 * would otherwise leave an empty folder that Claude Code still lists as a skill folder.
 *
 * @param {string} root - The repo root.
 * @param {string} rel - The folder, relative to the root.
 */
function removeIfEmpty(root, rel) {
  let dir = rel;
  while (dir.includes('/') && !['.claude', DIR].includes(dir)) {
    const full = path.join(root, dir);
    if (!fs.existsSync(full) || fs.readdirSync(full).length) return;
    fs.rmdirSync(full);
    dir = path.dirname(dir);
  }
}

/**
 * A repo file's content.
 *
 * @param {string} root - The repo root.
 * @param {string} rel - The path relative to the root.
 * @returns {string | null} The content, or null when it can't be read.
 */
function readRel(root, rel) {
  try {
    return fs.readFileSync(path.join(root, rel), 'utf8');
  } catch {
    return null;
  }
}

/**
 * Writes a repo file, creating its folder and setting its mode.
 *
 * @param {string} root - The repo root.
 * @param {string} rel - The path relative to the root.
 * @param {string} content - The content to write.
 * @param {number} [mode] - The file mode.
 */
function writeRel(root, rel, content, mode = 0o644) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, { mode });
  // writeFileSync's mode only applies to a new file
  fs.chmodSync(abs, mode);
}

/**
 * The repo's shipwise/version.json.
 *
 * @param {string} root - The repo root.
 * @returns {VersionInfo} What it records, or {} when it's missing or invalid.
 */
export function readVersion(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, DIR, 'version.json'), 'utf8'));
  } catch {
    return {};
  }
}

/**
 * The content of shipwise/version.json.
 *
 * @param {string} version - The installed version.
 * @param {string} source - Where it was installed from.
 * @param {Record<string, string>} hashes - Repo path → sha256 of each shipwise file.
 * @returns {string} The JSON, ending in a newline.
 */
function versionJson(version, source, hashes) {
  return `${JSON.stringify({ version, source, files: hashes }, null, 2)}\n`;
}

// ---------------------------------------------------------------------------------------------
// Install

/**
 * Copies shipwise into a repo. Nothing that exists is overwritten except shipwise/cli and
 * version.json.
 *
 * @param {string} root - The repo root.
 * @param {object} opts - What to install.
 * @param {string} opts.user - The task folder name for the person running init.
 * @param {string} opts.wrapper - The content of shipwise/cli.
 * @param {string} opts.version - The shipwise version being installed.
 * @param {string} opts.source - Where it's installed from.
 * @returns {string[]} The paths it created or changed.
 */
export function install(root, { user, wrapper, version, source }) {
  /** @type {string[]} */
  const changed = [];

  /**
   * Writes a file unless it already exists.
   *
   * @param {string} rel - The path relative to the repo root.
   * @param {string} content - The content to write.
   * @param {number} [mode] - The file mode.
   */
  const create = (rel, content, mode) => {
    if (readRel(root, rel) !== null) return;
    writeRel(root, rel, content, mode);
    changed.push(rel);
  };

  // hashed as shipped, not as found, so upgrade later treats a file the repo already had (and
  // so kept) as edited
  /** @type {Record<string, string>} */
  const hashes = {};
  for (const [rel, file] of coreFiles()) {
    create(rel, file.content, file.mode);
    hashes[rel] = sha(file.content);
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
  for (const file of walk(path.join(TEMPLATES, 'tasks', 'Username'))) {
    create(path.join(DIR, 'tasks', user, file), template(path.join('tasks', 'Username', file)));
  }

  if (addStopHook(root)) changed.push(STOP_HOOK_LABEL);
  if (addClaudeMdSection(root)) changed.push(SECTION_LABEL);
  hashes[SECTION_KEY] = sha(sectionSkeleton(template('claude-md-section.md')));
  if (addGitignore(root)) changed.push('.gitignore');

  /** @type {[string, string, number][]} */
  const alwaysCurrent = [
    [`${DIR}/cli`, wrapper, 0o755],
    [`${DIR}/version.json`, versionJson(version, source, hashes), 0o644],
  ];
  for (const [rel, content, mode] of alwaysCurrent) {
    if (readRel(root, rel) === content) continue;
    writeRel(root, rel, content, mode);
    changed.push(rel);
  }

  return changed;
}

// ---------------------------------------------------------------------------------------------
// Upgrade

/**
 * Brings shipwise's own files up to this version.
 *
 * A file that's unchanged since it was installed is replaced; one edited in the repo is kept,
 * with the new version written to shipwise/local/upgrade/<path> for merging (force replaces it
 * instead). Files this version no longer has are deleted if unedited. The repo's skills,
 * rubric, config, tasks and scores, and every other file in .claude/, are never touched.
 *
 * @param {string} root - The repo root.
 * @param {object} opts - What to upgrade to.
 * @param {string} opts.wrapper - The content of shipwise/cli.
 * @param {string} opts.version - The shipwise version being installed.
 * @param {string} opts.source - Where it's installed from.
 * @param {boolean} [opts.force] - Replace files even when they were edited in the repo.
 * @returns {UpgradeResult} What changed, file by file.
 */
export function upgrade(root, { wrapper, version, source, force = false }) {
  const previous = readVersion(root);
  const recorded = previous.files ?? {};
  /** @type {UpgradeResult} */
  const result = {
    from: previous.version ?? 'unknown',
    to: version,
    updated: [],
    added: [],
    edited: [],
    removed: [],
    orphaned: [],
  };
  /** @type {Record<string, string>} */
  const hashes = {};
  const core = coreFiles();

  // a file whose hash still matches the one recorded at install is untouched, so safe to replace
  for (const [rel, file] of core) {
    hashes[rel] = sha(file.content);
    const current = readRel(root, rel);
    if (current === file.content) continue;

    if (current === null) {
      writeRel(root, rel, file.content, file.mode);
      result.added.push(rel);
    } else if (force || recorded[rel] === sha(current)) {
      writeRel(root, rel, file.content, file.mode);
      result.updated.push(rel);
    } else {
      writeRel(root, path.join(DIR, 'local', 'upgrade', rel), file.content);
      result.edited.push(rel);
    }
  }

  // files an earlier version installed that this one doesn't have
  for (const [rel, hash] of Object.entries(recorded)) {
    if (core.has(rel) || rel === SECTION_KEY) continue;
    const current = readRel(root, rel);
    if (current === null) continue;

    if (force || sha(current) === hash) {
      fs.rmSync(path.join(root, rel));
      removeIfEmpty(root, path.dirname(rel));
      result.removed.push(rel);
    } else {
      result.orphaned.push(rel);
    }
  }

  hashes[SECTION_KEY] = upgradeClaudeMdSection(root, recorded[SECTION_KEY], force, result);

  if (addStopHook(root)) result.added.push(STOP_HOOK_LABEL);
  addGitignore(root);
  writeRel(root, `${DIR}/cli`, wrapper, 0o755);
  writeRel(root, `${DIR}/version.json`, versionJson(version, source, hashes));

  return result;
}

// ---------------------------------------------------------------------------------------------
// CLAUDE.md section merging

/**
 * Brings CLAUDE.md's ## shipwise section up to this version, recording what it did in result.
 *
 * The section is replaced when only its filled-in lines changed since install, keeping those
 * lines; otherwise the merged section goes to shipwise/local/upgrade/ (force replaces it
 * instead). A missing section is added.
 *
 * @param {string} root - The repo root.
 * @param {string | undefined} recordedHash - The skeleton hash recorded at install, if any.
 * @param {boolean} force - Replace the section even when it was edited in the repo.
 * @param {UpgradeResult} result - Where to record what changed.
 * @returns {string} The hash of the new template's skeleton, for version.json.
 */
function upgradeClaudeMdSection(root, recordedHash, force, result) {
  const sectionTemplate = template('claude-md-section.md');
  const skeletonHash = sha(sectionSkeleton(sectionTemplate));
  const md = readRel(root, 'CLAUDE.md') ?? '';
  const start = md.indexOf(SECTION_START);
  const end = md.indexOf(SECTION_END, start);

  if (start < 0 || end < 0) {
    if (addClaudeMdSection(root)) result.added.push(SECTION_LABEL);
    return skeletonHash;
  }

  const sectionEnd = end + SECTION_END.length;
  const current = md.slice(start, sectionEnd);
  const merged = mergeSection(current, sectionTemplate.trimEnd());
  if (merged === current) return skeletonHash;

  // the skeleton leaves out the filled-in lines, so filling them in doesn't count as an edit
  if (force || recordedHash === sha(sectionSkeleton(current))) {
    const updated = md.slice(0, start) + merged + md.slice(sectionEnd);
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), updated);
    result.updated.push(SECTION_LABEL);
  } else {
    writeRel(root, path.join(DIR, 'local', 'upgrade', 'CLAUDE.md-section.md'), `${merged}\n`);
    result.edited.push(SECTION_LABEL);
  }

  return skeletonHash;
}

/**
 * A section's text without the lines that get filled in (`- Key: …` and what continues them).
 *
 * @param {string} text - The section.
 * @returns {string} The skeleton, trimmed.
 */
function sectionSkeleton(text) {
  return fillable(text).rest.join('\n').trim();
}

/**
 * The keys the template marks to be filled in: `- Key: <fill in …>`.
 *
 * @returns {Set<string>} The keys.
 */
function fillableKeys() {
  const matches = template('claude-md-section.md').matchAll(/^- ([A-Z][^:\n]*):.*<fill in/gm);

  return new Set([...matches].map((match) => match[1]));
}

/**
 * Splits a section into its fillable entries (`- Key: <fill in …>` in the template, or whatever
 * the repo wrote under that key, with indented lines that continue it) and the rest.
 *
 * @param {string} text - The section.
 * @returns {SplitSection} The entries and the other lines.
 */
function fillable(text) {
  const keys = fillableKeys();
  /** @type {Map<string, string[]>} */
  const entries = new Map();
  /** @type {string[]} */
  const rest = [];
  /** @type {string[] | null} */
  let entry = null;

  for (const line of text.split('\n')) {
    const key = line.match(/^- ([A-Z][^:\n]*):/)?.[1];
    if (key && keys.has(key)) {
      entry = [line];
      entries.set(key, entry);
      rest.push(`- ${key}:`);
    } else if (entry && /^\s+\S/.test(line)) {
      entry.push(line);
    } else {
      entry = null;
      rest.push(line);
    }
  }

  return { entries, rest };
}

/**
 * The new section, with the repo's filled-in lines kept.
 *
 * @param {string} current - The section now in CLAUDE.md.
 * @param {string} sectionTemplate - The new version's section.
 * @returns {string} The merged section.
 */
function mergeSection(current, sectionTemplate) {
  const filled = fillable(current).entries;
  const { entries } = fillable(sectionTemplate);
  let merged = sectionTemplate;

  // an entry still saying <fill in …> takes the new template's wording instead
  for (const [key, lines] of entries) {
    const mine = filled.get(key);
    if (!mine || mine.join('\n').includes('<fill in')) continue;
    // a function replacement, so a `$` in the repo's text isn't read as a pattern
    merged = merged.replace(lines.join('\n'), () => mine.join('\n'));
  }

  return merged;
}

/**
 * Appends the ## shipwise section to CLAUDE.md, creating the file, unless it's there.
 *
 * @param {string} root - The repo root.
 * @returns {boolean} True when it added the section.
 */
function addClaudeMdSection(root) {
  const file = path.join(root, 'CLAUDE.md');
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (current.includes(SECTION_START)) return false;

  const head = current || '# CLAUDE.md\n\n';
  fs.writeFileSync(file, `${head}${blankLineAfter(current)}${template('claude-md-section.md')}`);

  return true;
}

/**
 * What to add after existing text so a blank line separates it from what follows.
 *
 * @param {string} text - The existing text.
 * @returns {string} '', '\n' or '\n\n'; '' when the text is empty.
 */
function blankLineAfter(text) {
  if (!text || text.endsWith('\n\n')) return '';
  if (text.endsWith('\n')) return '\n';
  return '\n\n';
}

// ---------------------------------------------------------------------------------------------
// Settings and .gitignore

/**
 * Registers the Stop hook in .claude/settings.json unless it's there.
 *
 * @param {string} root - The repo root.
 * @returns {boolean} True when it registered the hook.
 */
function addStopHook(root) {
  const file = path.join(root, '.claude', 'settings.json');
  /** @type {any} */
  let settings = {};
  if (fs.existsSync(file)) {
    try {
      settings = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      throw new Error(
        `.claude/settings.json isn't valid JSON (${errorMessage(err)}). Fix it and rerun.`,
      );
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

/**
 * Whether settings register shipwise's Stop hook.
 *
 * @param {any} settings - The parsed .claude/settings.json, or null.
 * @returns {boolean} True when a Stop hook runs shipwise-stop.mjs.
 */
function hasStopHook(settings) {
  const groups = Array.isArray(settings?.hooks?.Stop) ? settings.hooks.Stop : [];

  return groups.some((/** @type {any} */ group) => {
    const hooks = Array.isArray(group?.hooks) ? group.hooks : [];
    return hooks.some((/** @type {any} */ hook) => String(hook?.command ?? '').includes(HOOK_FILE));
  });
}

/**
 * Adds shipwise/local/ to .gitignore unless it's there.
 *
 * @param {string} root - The repo root.
 * @returns {boolean} True when it changed .gitignore.
 */
function addGitignore(root) {
  const file = path.join(root, '.gitignore');
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (current.split('\n').includes(GITIGNORE[1])) return false;

  let head = current;
  if (current) head += current.endsWith('\n') ? '\n' : '\n\n';
  fs.writeFileSync(file, `${head}${GITIGNORE.join('\n')}\n`);

  return true;
}

// ---------------------------------------------------------------------------------------------
// Doctor

/**
 * The install checks.
 *
 * @param {string} root - The repo root.
 * @param {object} env - What the caller found outside the repo.
 * @param {boolean} env.hasClaude - Whether Claude Code (claude) is on PATH.
 * @returns {[boolean, string][]} [ok, what] pairs, one per check.
 */
export function doctor(root, { hasClaude }) {
  /**
   * Whether a repo path exists.
   *
   * @param {string} rel - The path relative to the repo root.
   * @returns {boolean} True when it exists.
   */
  const exists = (rel) => fs.existsSync(path.join(root, rel));

  /**
   * Whether a file is still shipwise's generic starting point, not yet tailored to the repo.
   *
   * @param {string} rel - The path relative to the repo root.
   * @returns {boolean} True when it's still generic.
   */
  const generic = (rel) => (readRel(root, rel) ?? '').includes('Starting point from shipwise');

  /** @type {any} */
  let settings = null;
  try {
    settings = JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8'));
  } catch {
    // reported below
  }
  const claudeMd = readRel(root, 'CLAUDE.md') ?? '';

  const ownSkills = exists(`${DIR}/skills`) ? fs.readdirSync(path.join(root, DIR, 'skills')) : [];
  const untailored = ownSkills.filter((skill) => generic(`${DIR}/skills/${skill}/SKILL.md`));
  if (generic(`${DIR}/rubric.md`)) untailored.push('rubric.md');
  const { missing } = resolveSkills(root, { fetch: false });

  const commands = ['shipwise/SKILL.md', 'shipwise/retro.md', 'shipwise/checkpoint.md', 'shipwise-setup/SKILL.md'];
  const agents = ['shipwise-reviewer', 'shipwise-tester', 'shipwise-scorer'];

  let tailoredCheck = 'skills and rubric tailored to this repo';
  if (untailored.length) {
    tailoredCheck += ` (still generic: ${untailored.join(', ')}; run /shipwise-setup)`;
  }
  let packsCheck = `packs in ${DIR}/packs.json are available`;
  if (missing.length) packsCheck += ` (missing: ${missing.join('; ')})`;

  return [
    [hasClaude, 'Claude Code (claude) is on PATH'],
    [
      commands.every((command) => exists(`.claude/skills/${command}`)),
      'the /shipwise and /shipwise-setup commands are in .claude/skills/',
    ],
    [
      agents.every((agent) => exists(`.claude/agents/${agent}.md`)),
      'the shipwise-reviewer, shipwise-tester and shipwise-scorer agents are in .claude/agents/',
    ],
    [
      exists(`.claude/hooks/${HOOK_FILE}`) && hasStopHook(settings),
      'the Stop hook is installed and registered in .claude/settings.json',
    ],
    [
      exists(`${DIR}/skills/review-core/SKILL.md`),
      `review-core is in ${DIR}/skills/ (every review uses it)`,
    ],
    [exists(`${DIR}/rubric.md`), `the rubric is at ${DIR}/rubric.md`],
    [claudeMd.includes(SECTION_START), 'CLAUDE.md has the ## shipwise section'],
    [
      !/<fill in/.test(claudeMd),
      "CLAUDE.md's ## shipwise section is filled in (run /shipwise-setup)",
    ],
    [!untailored.length, tailoredCheck],
    [!missing.length, packsCheck],
  ];
}
