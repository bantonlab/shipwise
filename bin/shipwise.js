#!/usr/bin/env node
/**
 * shipwise: workflows for Claude Code, drawn on a canvas and kept in the repo they're for.
 *
 *   npx github:bantonlab/shipwise
 *       In a repo: set it up the first time, then open the workflow editor.
 *       --port <n> picks the port; --no-open doesn't open a browser.
 *
 *   Better: ask your coding agent to set shipwise up (SETUP.md); it runs init and tailors
 *   the skills. Then ask in your own words: "run build on task 5", "create a workflow that …".
 *
 * Other commands:
 *   shipwise init [--instructions <file>] [--restore] [--reset <name> ...]
 *       Set the repo up without opening the editor. Safe to run again: it keeps what the repo
 *       has and never re-adds a starter skill or workflow the repo deleted. --instructions
 *       names the agent instruction file to point at shipwise (CLAUDE.md, AGENTS.md; else each
 *       that exists, else CLAUDE.md). --restore puts back missing ones; --reset replaces one
 *       with the starter copy.
 *   shipwise upgrade             Bring shipwise's own skills and instruction-file section up to
 *                                this version, and add new starter skills and workflows.
 *   shipwise ui                  Open the editor without setting anything up.
 *   shipwise list                The repo's workflows.
 *   shipwise check [name]        Check the workflows (or one); exits 1 on errors.
 *   shipwise skills              The repo's skills, and the packs installed on this machine.
 *   shipwise import <pack | pack:skill | owner/repo | folder> [--only a,b] [--force]
 *       Copy skills into .agents/skills/: an installed pack such as gstack or pstack, one skill
 *       of it, a GitHub repo, or a folder. Instruction files only.
 *   shipwise version
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { errorMessage } from '../lib/errors.js';
import { FLOWS_DIR, NPX, RUNS_DIR, checkFlow, listFlows, readFlow } from '../lib/flow.js';
import { CONFIG_FILE, DEFAULT_TASKS, readConfig, readRawConfig, userSlug } from '../lib/config.js';
import { claudeConfigDir, projectSlug } from '../lib/runs.js';
import {
  CLAUDE_SKILLS_DIR, SKILLS_DIR, importSkills, installedSkills, linkForClaude, repoSkills,
} from '../lib/skills.js';
import { nextSteps, painters, styleFor, summary, wordmark } from '../lib/screen.js';
import { DEFAULT_PORT, startUi } from '../lib/ui.js';
import { WORKFLOWS_DIR, listWorkflows, readWorkflow } from '../lib/workflows.js';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8')).version;
const TEMPLATES = path.join(PKG, 'templates');

/**
 * shipwise's own skills: template file → where it goes in the repo. Init adds them; only
 * `upgrade` replaces them, so a repo keeps the instructions it was set up with.
 */
const COMMAND_FILES = {
  'SKILL.md': `${SKILLS_DIR}/shipwise/SKILL.md`,
  'commands/shipwise/run-record.md': `${SKILLS_DIR}/shipwise/run-record.md`,
  'commands/shipwise/skill-writing.md': `${SKILLS_DIR}/shipwise/skill-writing.md`,
  'commands/shipwise/retro.md': `${SKILLS_DIR}/shipwise/retro.md`,
  'commands/shipwise-workflows/SKILL.md': `${SKILLS_DIR}/shipwise-workflows/SKILL.md`,
  'commands/shipwise-setup/SKILL.md': `${SKILLS_DIR}/shipwise-setup/SKILL.md`,
};

/**
 * The agent instruction files init can add its section to: Claude Code reads CLAUDE.md, most
 * other agents AGENTS.md. The section sits between these markers.
 */
const INSTRUCTION_FILES = ['CLAUDE.md', 'AGENTS.md'];
const SECTION_START = '<!-- shipwise: start -->';
/** What --instructions takes: a Markdown file, by a plain path inside the repo. */
const INSTRUCTION_FILE = /^[\w.-]+(\/[\w.-]+)*\.md$/i;
const SECTION_END = '<!-- shipwise: end -->';

/** What init adds to .gitignore: run records are local. */
const IGNORED = [`/${RUNS_DIR}/`];

/** The record of the starter skills and workflows shipwise has added. */
const INSTALLED_FILE = '.shipwise/installed.json';

/**
 * Prints an error and exits with status 1.
 *
 * @param {string} msg - What went wrong, without the "shipwise: " prefix.
 * @returns {never} Never returns.
 */
function die(msg) {
  console.error(`shipwise: ${msg}`);
  process.exit(1);
}

/**
 * The root of the git repo the command runs in, or exits when there isn't one.
 *
 * SHIPWISE_ROOT names it instead. Without git, it's the nearest folder up from here that has a
 * .git.
 *
 * @returns {string} The repo root.
 */
function findRepoRoot() {
  return repoRoot() ?? die('not inside a git repository');
}

/**
 * The root of the git repo the command runs in, as findRepoRoot finds it.
 *
 * @returns {string | null} The root, or null outside a repo.
 */
function repoRoot() {
  if (process.env.SHIPWISE_ROOT) return process.env.SHIPWISE_ROOT;

  const git = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (git.status === 0) return git.stdout.trim();
  for (let dir = process.cwd(); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

/**
 * Whether the command runs inside a git repo.
 *
 * @returns {boolean} True in a repo.
 */
function inRepo() {
  return repoRoot() !== null;
}

/**
 * Opens a file or URL in its default app, without waiting or failing when it can't.
 *
 * @param {string} target - What to open.
 */
function openInBrowser(target) {
  /** @type {Record<string, string>} */
  const openers = { darwin: 'open', win32: 'explorer' };
  try {
    spawn(openers[process.platform] ?? 'xdg-open', [target], { stdio: 'ignore', detached: true })
      .on('error', () => {})
      .unref();
  } catch {
    // printing the link is enough
  }
}

/**
 * Runs a function, turning what it throws into a clean error exit.
 *
 * @template T
 * @param {() => T} fn - The function.
 * @returns {T} What it returned.
 */
function attempt(fn) {
  try {
    return fn();
  } catch (err) {
    return die(errorMessage(err));
  }
}

// ---------------------------------------------------------------------------------------------
// init, list and check

/**
 * What init changed, by kind.
 *
 * @typedef {object} InitChanges
 * @property {string[]} linked - Skills linked into .claude/skills/ for Claude Code.
 * @property {boolean} sampleTask - Whether the task list added has the sample task.
 * @property {string[]} commands - shipwise's own command files added.
 * @property {string[]} updatedCommands - shipwise's own command files brought up to date.
 * @property {string[]} outdated - shipwise's own files that differ from this version, left as
 *   they are (only `upgrade` replaces them).
 * @property {{ file: string, what: 'added' | 'updated' }[]} instructions - What happened to the
 *   shipwise section in each agent instruction file.
 * @property {string[]} skills - Starter skills added.
 * @property {string[]} workflows - Default workflows added, by name.
 * @property {string[]} restored - Starter skills and workflows put back by --restore or --reset.
 * @property {string[]} tasks - Task files added.
 * @property {string | null} settings - The settings file, when it was added.
 * @property {string[]} ignored - Lines added to .gitignore.
 * @property {boolean} dockerIgnored - Whether run records were added to .dockerignore.
 * @property {import('../lib/config.js').TaskSettings} taskSettings - The task settings.
 */

/**
 * The starter skills and default workflows shipwise has added to a repo, from
 * .shipwise/installed.json. init never adds these again, so one the repo deleted stays
 * deleted, while ones new in a later version still arrive.
 *
 * @typedef {object} Installed
 * @property {string[]} skills - Starter skill names.
 * @property {string[]} workflows - Default workflow names.
 */

/**
 * The names of the starter skills or default workflows in this version.
 *
 * @param {'skills' | 'workflows'} kind - Which.
 * @returns {string[]} Their names, sorted.
 */
function starterNames(kind) {
  if (kind === 'skills') return fs.readdirSync(path.join(TEMPLATES, 'skills')).sort();
  return fs.readdirSync(path.join(TEMPLATES, 'flows'))
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.replace(/\.json$/, ''))
    .sort();
}

/**
 * A list of names from a JSON value.
 *
 * @param {unknown} value - The value.
 * @returns {string[]} Its items as strings, or none when it isn't a list.
 */
function namesIn(value) {
  return Array.isArray(value) ? value.map(String) : [];
}

/**
 * What shipwise has added to the repo before.
 *
 * A repo set up before this record existed counts as having everything this version offers,
 * so a starter skill it deleted doesn't come back.
 *
 * @param {string} root - The repo root.
 * @returns {Installed} The record.
 */
function readInstalled(root) {
  const file = path.join(root, INSTALLED_FILE);
  if (fs.existsSync(file)) {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { skills: namesIn(raw.skills), workflows: namesIn(raw.workflows) };
  }

  const setUpBefore = fs.existsSync(path.join(root, COMMAND_FILES['SKILL.md']));
  if (!setUpBefore) return { skills: [], workflows: [] };
  return { skills: starterNames('skills'), workflows: starterNames('workflows') };
}

/**
 * Writes the record of what shipwise has added, when it changed.
 *
 * @param {string} root - The repo root.
 * @param {Installed} installed - The record.
 */
function writeInstalled(root, installed) {
  const file = path.join(root, INSTALLED_FILE);
  const text = `${JSON.stringify({
    about: 'Starter skills and workflows shipwise has added. `shipwise init` won\'t add these '
      + 'again, so deleted ones stay deleted. `init --restore` puts back missing ones; '
      + '`init --reset <name>` replaces one with the starter copy.',
    skills: [...new Set(installed.skills)].sort(),
    workflows: [...new Set(installed.workflows)].sort(),
  }, null, 2)}\n`;
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/**
 * Adds shipwise's own skills, the CLAUDE.md section, the starter skills, the default workflows
 * and the task list, and gitignores run records. A starter skill or workflow is added once:
 * never over the repo's own, and never again after the repo deletes it, unless asked to
 * restore or reset it. shipwise's own skills and CLAUDE.md section are replaced only on
 * upgrade.
 *
 * @param {string} root - The repo root.
 * @param {object} [opts] - What to put back or replace.
 * @param {boolean} [opts.restore] - Put back every missing starter skill and workflow.
 * @param {string[]} [opts.reset] - Starter skills or workflows to replace with the starter copy.
 * @param {boolean} [opts.upgrade] - Replace shipwise's own skills and instruction-file section.
 * @param {string[]} [opts.instructions] - The agent instruction files to add the section to,
 *   as the agent setting the repo up names them; see setUpInstructions.
 * @returns {InitChanges} What changed.
 */
function setUp(root, { restore = false, reset = [], upgrade = false, instructions = [] } = {}) {
  /** @type {InitChanges} */
  const changes = {
    sampleTask: false, linked: [], commands: [], updatedCommands: [], outdated: [], instructions: [],
    skills: [], workflows: [], restored: [], tasks: [],
    settings: null, ignored: [], dockerIgnored: false,
    taskSettings: readConfig(root).tasks,
  };
  const unknown = reset.filter((name) => {
    return !starterNames('skills').includes(name) && !starterNames('workflows').includes(name);
  });
  if (unknown.length) {
    throw new Error(`--reset takes a starter skill or workflow, not ${unknown.join(', ')}. `
      + `They are: ${[...starterNames('skills'), ...starterNames('workflows')].join(', ')}`);
  }
  const installed = readInstalled(root);
  // someone set the repo up before: this is a teammate, or a later run
  const first = !fs.existsSync(path.join(root, COMMAND_FILES['SKILL.md']));

  for (const [from, to] of Object.entries(COMMAND_FILES)) {
    const dest = path.join(root, to);
    const text = fs.readFileSync(path.join(TEMPLATES, from), 'utf8');
    const old = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : null;
    if (old === text) continue;
    if (old !== null && !upgrade) {
      changes.outdated.push(to);
      continue;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, text);
    (old === null ? changes.commands : changes.updatedCommands).push(to);
  }

  for (const kind of /** @type {const} */ (['skills', 'workflows'])) {
    for (const name of starterNames(kind)) {
      const from = kind === 'skills'
        ? path.join(TEMPLATES, 'skills', name)
        : path.join(TEMPLATES, 'flows', `${name}.json`);
      const dest = kind === 'skills'
        ? path.join(root, SKILLS_DIR, name)
        : path.join(root, FLOWS_DIR, `${name}.json`);
      const exists = fs.existsSync(dest);
      const known = installed[kind].includes(name);
      const resetting = reset.includes(name);

      // the repo's own copy, or one it deleted: leave it, unless asked
      if (!resetting && (exists || (known && !restore))) {
        installed[kind].push(name);
        continue;
      }
      if (exists) fs.rmSync(dest, { recursive: true });
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.cpSync(from, dest, { recursive: true });
      installed[kind].push(name);
      if (known || resetting) changes.restored.push(name);
      else changes[kind].push(name);
    }
  }
  writeInstalled(root, installed);

  setUpTasks(root, changes, first);
  changes.instructions = setUpInstructions(root, changes, { first, upgrade, files: instructions });
  changes.linked = linkForClaude(root);

  const gitignore = path.join(root, '.gitignore');
  const ignored = fs.existsSync(gitignore) ? fs.readFileSync(gitignore, 'utf8') : '';
  // run records are always local; tasks too, when they aren't committed
  const { taskSettings } = changes;
  const keepLocal = taskSettings.enabled && !taskSettings.commit ? [`/${taskSettings.dir}/`] : [];
  const present = ignored.split('\n');
  changes.ignored = [...IGNORED, ...keepLocal].filter((line) => !present.includes(line));
  if (changes.ignored.length) {
    const lead = ignored && !ignored.endsWith('\n') ? '\n' : '';
    fs.appendFileSync(gitignore, `${lead}# shipwise: kept local\n${changes.ignored.join('\n')}\n`);
  }

  // run records hold task text and agents' replies: keep them out of the repo's images too, when
  // it builds any (a repo without a .dockerignore doesn't get one)
  const dockerignore = path.join(root, '.dockerignore');
  if (fs.existsSync(dockerignore)) {
    const text = fs.readFileSync(dockerignore, 'utf8');
    const has = text.split('\n').some((line) => line.trim().replace(/^\/|\/$/g, '') === RUNS_DIR);
    if (!has) {
      const lead = text && !text.endsWith('\n') ? '\n' : '';
      fs.appendFileSync(dockerignore, `${lead}# shipwise run records\n${RUNS_DIR}\n`);
      changes.dockerIgnored = true;
    }
  }

  return changes;
}

/**
 * Adds the shipwise section to the repo's agent instruction files, so the agent knows to use
 * the shipwise skills when someone asks to run or build a workflow, in any words.
 *
 * Which files: those the agent setting the repo up names (`--instructions`, the one its
 * harness reads); else each of CLAUDE.md and AGENTS.md that exists; else a new CLAUDE.md. A
 * file that has the section keeps it as it is, unless upgrading. A repo set up before the
 * section existed gets it on upgrade, not on every run.
 *
 * @param {string} root - The repo root.
 * @param {InitChanges} changes - What changed so far, for the task settings.
 * @param {object} opts - Where and when to write it.
 * @param {boolean} opts.first - Whether the repo is being set up for the first time.
 * @param {boolean} opts.upgrade - Whether to replace a section that's there.
 * @param {string[]} opts.files - The files named with --instructions.
 * @returns {{ file: string, what: 'added' | 'updated' }[]} What happened, per file.
 */
function setUpInstructions(root, changes, { first, upgrade, files }) {
  const tasks = changes.taskSettings.enabled ? changes.taskSettings.dir : null;
  const template = fs.readFileSync(path.join(TEMPLATES, 'instructions.md'), 'utf8');
  const body = template
    .replace(/\{\{TASKS\}\}\n?/, tasks
      ? `Each person's tasks are in \`${tasks}/<name>/tasks.md\`, so "task 5" means Task 5 in theirs.\n`
      : '')
    .trim();
  const section = `${SECTION_START}\n${body}\n${SECTION_END}`;

  /**
   * Whether a file in the repo has the section.
   *
   * @param {string} file - The file, relative to the root.
   * @returns {boolean} True when it does.
   */
  const hasSection = (file) => {
    const full = path.join(root, file);
    return fs.existsSync(full) && fs.readFileSync(full, 'utf8').includes(SECTION_START);
  };
  const existing = INSTRUCTION_FILES.filter((file) => fs.existsSync(path.join(root, file)));
  const named = files.length ? files : existing.length ? existing : [INSTRUCTION_FILES[0]];
  const targets = [...new Set([...named, ...INSTRUCTION_FILES.filter(hasSection)])];

  /** @type {{ file: string, what: 'added' | 'updated' }[]} */
  const done = [];
  for (const file of targets) {
    const full = path.join(root, file);
    const old = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '';
    const start = old.indexOf(SECTION_START);
    const end = old.indexOf(SECTION_END, start);
    if (start !== -1 && end !== -1) {
      if (!upgrade) continue;
      const next = `${old.slice(0, start)}${section}${old.slice(end + SECTION_END.length)}`;
      if (next === old) continue;
      fs.writeFileSync(full, next);
      done.push({ file, what: 'updated' });
      continue;
    }
    if (!first && !upgrade && !files.includes(file)) continue;
    const lead = !old ? '' : old.endsWith('\n\n') ? '' : old.endsWith('\n') ? '\n' : '\n\n';
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, `${old}${lead}${section}\n`);
    done.push({ file, what: 'added' });
  }

  return done;
}

/**
 * Sets up the task folder: settings on first use (tasks/, or shp-tasks/ when the repo has a
 * tasks/ of its own), its README, and this person's tasks.md with a sample task.
 *
 * @param {string} root - The repo root.
 * @param {InitChanges} changes - Where to note what was added.
 * @param {boolean} first - Whether the repo is being set up for the first time, which adds a
 *   task list with a sample task for the person doing it.
 */
function setUpTasks(root, changes, first) {
  if (!readRawConfig(root)) {
    const taken = fs.existsSync(path.join(root, DEFAULT_TASKS.dir));
    const dir = taken ? `shp-${DEFAULT_TASKS.dir}` : DEFAULT_TASKS.dir;
    const settings = { tasks: { ...DEFAULT_TASKS, dir }, retro: true, models: [] };
    fs.mkdirSync(path.dirname(path.join(root, CONFIG_FILE)), { recursive: true });
    fs.writeFileSync(path.join(root, CONFIG_FILE), `${JSON.stringify(settings, null, 2)}\n`);
    changes.settings = CONFIG_FILE;
  }
  const { tasks } = readConfig(root);
  changes.taskSettings = tasks;
  if (!tasks.enabled) return;

  const readme = path.join(root, tasks.dir, 'README.md');
  if (!fs.existsSync(readme)) {
    fs.mkdirSync(path.dirname(readme), { recursive: true });
    fs.copyFileSync(path.join(TEMPLATES, 'tasks', 'README.md'), readme);
    changes.tasks.push(`${tasks.dir}/README.md`);
  }
  const list = startTaskList(root, userSlug(root), first);
  if (list) {
    changes.tasks.push(list);
    changes.sampleTask = first;
  }
}

/**
 * Starts a person's task list when they don't have one: with the sample task for whoever sets
 * the repo up, empty for a teammate joining later.
 *
 * @param {string} root - The repo root.
 * @param {string} user - Their folder name.
 * @param {boolean} sample - Whether to include the sample task.
 * @returns {string | null} The list, relative to the repo root, when it was added.
 */
function startTaskList(root, user, sample) {
  const file = path.join(root, readConfig(root).tasks.dir, user, 'tasks.md');
  if (fs.existsSync(file)) return null;
  const template = fs.readFileSync(path.join(TEMPLATES, 'tasks', 'tasks.md'), 'utf8');
  const text = sample ? template : `${template.split(/\n## /)[0].trimEnd()}\n`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);

  return path.relative(root, file).split(path.sep).join('/');
}

/**
 * The slash commands that command files belong to.
 *
 * @param {string[]} files - Files in .agents/skills/<command>/.
 * @returns {string} The skills, such as "shipwise, shipwise-setup".
 */
function commandNames(files) {
  return [...new Set(files.map((file) => file.split('/').at(-2)))].join(', ');
}

/**
 * The setup summary's lines for what changed.
 *
 * @param {InitChanges} changes - What changed.
 * @returns {import('../lib/screen.js').SummaryLine[]} One line per kind of change.
 */
function summaryLines(changes) {
  /** @type {import('../lib/screen.js').SummaryLine[]} */
  const lines = [];
  if (changes.restored.length) {
    lines.push({ label: 'Restored', text: changes.restored.join(', '), updated: true });
  }
  if (changes.commands.length) {
    lines.push({ label: 'Skills', text: commandNames(changes.commands), detail: SKILLS_DIR });
  }
  if (changes.updatedCommands.length) {
    lines.push({
      label: 'Skills',
      text: `${commandNames(changes.updatedCommands)} updated to v${VERSION}`,
      updated: true,
    });
  }
  for (const { file, what } of changes.instructions) {
    const text = what === 'added' ? 'when to use the shipwise skills' : `updated to v${VERSION}`;
    lines.push({ label: file, text, detail: 'a shipwise section', updated: what === 'updated' });
  }
  if (changes.skills.length) {
    const count = changes.skills.length;
    lines.push({
      label: 'Skills',
      text: `${count} starter skill${count === 1 ? '' : 's'}`,
      detail: `${SKILLS_DIR}/shp-*`,
    });
  }
  if (changes.linked.length) {
    const count = changes.linked.length;
    lines.push({
      label: 'Claude Code',
      text: `${count} skill${count === 1 ? '' : 's'} linked, so it finds them itself`,
      detail: CLAUDE_SKILLS_DIR,
    });
  }
  if (changes.workflows.length) {
    lines.push({ label: 'Workflows', text: changes.workflows.join(', '), detail: FLOWS_DIR });
  }
  const list = changes.tasks.find((file) => file.endsWith('/tasks.md'));
  if (list) {
    const text = changes.sampleTask ? 'your task list, with a sample task' : 'your task list';
    lines.push({ label: 'Tasks', text, detail: list });
  }
  else if (changes.tasks.length) lines.push({ label: 'Tasks', text: changes.tasks.join(', ') });
  if (changes.settings) {
    lines.push({ label: 'Settings', text: 'tasks and retro', detail: changes.settings });
  }
  if (changes.ignored.length) {
    const detail = changes.ignored.join(' ');
    lines.push({ label: '.gitignore', text: 'run records stay local', detail });
  }
  if (changes.dockerIgnored) {
    lines.push({
      label: '.dockerignore', text: 'run records stay out of images', detail: RUNS_DIR,
    });
  }

  return lines;
}

/**
 * Prints lines one after another, with a short pause between them in an interactive terminal.
 *
 * @param {string[]} lines - The lines.
 * @param {boolean} reveal - Whether to pause between them.
 * @returns {Promise<void>} Once they're all printed.
 */
async function printLines(lines, reveal) {
  for (const line of lines) {
    console.log(line);
    if (reveal) await new Promise((resolve) => setTimeout(resolve, 45));
  }
}

/**
 * Sets the repo up and shows what was done: the full welcome the first time, then the one
 * step that matters next. Later runs print only what changed.
 *
 * @param {object} opts - How to show it.
 * @param {boolean} opts.opening - Whether the page opens next (the bare command).
 * @param {boolean} [opts.restore] - Put back every missing starter skill and workflow.
 * @param {string[]} [opts.reset] - Starter skills or workflows to replace with the starter copy.
 * @param {boolean} [opts.upgrade] - Replace shipwise's own skills and instruction-file section.
 * @param {string[]} [opts.instructions] - Agent instruction files to add the section to.
 * @returns {Promise<void>} Once it's printed.
 */
async function setUpAndShow({ opening, restore, reset, upgrade, instructions = [] }) {
  const root = findRepoRoot();
  const bad = instructions.find((file) => !INSTRUCTION_FILE.test(file) || file.split('/').includes('..'));
  if (bad) die(`--instructions takes a Markdown file in the repo, such as CLAUDE.md or AGENTS.md, not ${bad}`);
  const first = !fs.existsSync(path.join(root, COMMAND_FILES['SKILL.md']));
  const changes = setUp(root, { restore, reset, upgrade, instructions });
  const lines = summaryLines(changes);
  const style = styleFor(process.stdout, process.env);
  const reveal = style.color && !process.env.CI;

  const outdated = changes.outdated.length
    ? `  ${commandNames(changes.outdated)} here differ${changes.outdated.length === 1 ? 's' : ''} from v${VERSION}. `
      + `\`${NPX.replace(' -y', '')} upgrade\` replaces them.`
    : null;

  if (!first) {
    if (lines.length) await printLines(summary(style, lines), false);
    else if (!opening && !outdated) console.log('shipwise is already set up here; nothing changed.');
    if (outdated) console.log(outdated.trim());
    return;
  }

  const { dim } = painters(style);
  console.log(`\n  ${wordmark(style, VERSION)}`);
  console.log(`  ${dim(`Setting up ${path.basename(root)}`)}\n`);
  await printLines(summary(style, lines), reveal);
  console.log('');
  await printLines(nextSteps(style, nextStepsFor(changes, opening)), false);
  console.log('');
}

/**
 * What to do after setting up: the agent's tailoring now, then the optional steps.
 *
 * @param {InitChanges} changes - What was set up.
 * @param {boolean} opening - Whether the page is about to open.
 * @returns {{ command: string, why: string, later: import('../lib/screen.js').Step[] }} The
 *   steps.
 */
function nextStepsFor(changes, opening) {
  const { taskSettings } = changes;
  const list = changes.tasks.find((file) => file.endsWith('/tasks.md'));
  const ui = NPX.replace(' -y', '');
  const shared = taskSettings.enabled && taskSettings.commit ? ` ${taskSettings.dir}` : '';

  /** @type {import('../lib/screen.js').Step[]} */
  const later = [];
  if (list) later.push({ command: 'run build on task 1', why: `ask your agent: the sample task in ${list}` });
  else later.push({ command: 'run build on <task>', why: 'ask your agent to run a workflow on a task' });
  later.push({ command: 'create a workflow that …', why: 'ask your agent to build one' });
  if (!opening) later.push({ command: ui, why: 'design workflows on the canvas' });
  later.push({
    command: ['git add .agents .shipwise', changes.linked.length ? '.claude' : '', shared.trim(),
      ...new Set(changes.instructions.map((each) => each.file)), '.gitignore'].filter(Boolean).join(' '),
    why: 'then commit, to share it with your team',
  });

  return {
    command: 'set up shipwise: follow .agents/skills/shipwise-setup/SKILL.md',
    why: 'Ask your agent. It sets the models and tailors the starter skills to this repo.',
    later,
  };
}

/**
 * `shipwise init`: sets the repo up, without opening the page.
 *
 * @param {object} [opts] - What to put back.
 * @param {boolean} [opts.restore] - Put back every missing starter skill and workflow.
 * @param {string[]} [opts.reset] - Starter skills or workflows to replace with the starter copy.
 * @param {string[]} [opts.instructions] - Agent instruction files to add the section to.
 * @returns {Promise<void>} Once it's done.
 */
function cmdInit(opts = {}) {
  return setUpAndShow({ opening: false, ...opts });
}

/**
 * `shipwise upgrade`: brings shipwise's own skills and instruction-file section up to this
 * version, and adds new starter skills and workflows.
 *
 * @param {string[]} instructions - Agent instruction files to add the section to as well.
 * @returns {Promise<void>} Once it's printed.
 */
function cmdUpgrade(instructions) {
  return setUpAndShow({ opening: false, upgrade: true, instructions });
}

/**
 * `shipwise` alone: sets the repo up the first time, and opens the page.
 */
async function cmdDefault() {
  await setUpAndShow({ opening: true });
  await cmdUi({ port: values.port, open: !values['no-open'] });
}

/**
 * `shipwise list`: the workflows, and any plain workflow scripts.
 */
function cmdList() {
  const root = findRepoRoot();
  const flows = listFlows(root);
  const scripts = listWorkflows(root);
  if (!flows.length && !scripts.length) console.log('No workflows yet: shipwise init adds some.');

  for (const flow of flows) {
    console.log(`${flow.name}${flow.errors ? '  (has errors)' : ''}`);
    if (flow.description) console.log(`    ${flow.description}`);
  }
  if (scripts.length) console.log(`\nWorkflow scripts in ${WORKFLOWS_DIR}/:`);
  for (const script of scripts) console.log(`  ${script.file}${script.errors ? '  (has errors)' : ''}`);
}

/**
 * `shipwise check`: checks every workflow and script, or one, and exits 1 when any has errors.
 *
 * @param {string | undefined} only - A workflow name or script file to check alone.
 */
function cmdCheck(only) {
  const root = findRepoRoot();
  const flows = listFlows(root).map((flow) => flow.name).filter((name) => !only || name === only);
  const scripts = listWorkflows(root).map((each) => each.file).filter((file) => !only || file === only);
  if (only && !flows.length && !scripts.length) die(`no workflow named ${only}`);

  let failed = false;
  /**
   * Prints one result.
   *
   * @param {string} name - What was checked.
   * @param {string[]} errors - Its errors.
   * @param {string[]} warnings - Its warnings.
   */
  const report = (name, errors, warnings) => {
    console.log(`${errors.length ? '✗' : '✓'} ${name}`);
    for (const error of errors) console.log(`    error: ${error}`);
    for (const warning of warnings) console.log(`    warning: ${warning}`);
    failed ||= errors.length > 0;
  };

  for (const name of flows) {
    try {
      const { errors, warnings } = checkFlow(readFlow(root, name), { models: readConfig(root).models });
      report(name, errors, warnings);
    } catch (err) {
      report(name, [errorMessage(err)], []);
    }
  }
  for (const file of scripts) {
    const { check } = readWorkflow(root, file);
    report(file, check.errors, check.warnings);
  }
  if (!flows.length && !scripts.length) console.log('No workflows yet.');
  if (failed) process.exit(1);
}

// ---------------------------------------------------------------------------------------------
// Skills

/**
 * `shipwise import`: copies skills into the repo's .agents/skills/.
 *
 * @param {string | undefined} ref - What to import.
 * @param {object} opts - Parsed flags.
 * @param {string} [opts.only] - Comma-separated skill names to take from the pack.
 * @param {boolean} [opts.force] - Replace skills the repo already has.
 */
function cmdImport(ref, opts) {
  if (!ref) die('import takes a pack (gstack), pack:skill, owner/repo or a folder');
  const root = findRepoRoot();
  const only = opts.only?.split(',').map((name) => name.trim()).filter(Boolean);
  const result = attempt(() => importSkills(root, ref, { only, force: opts.force }));

  for (const name of result.imported) console.log(`+ ${SKILLS_DIR}/${name}/`);
  if (result.kept.length) {
    console.log(`Kept the repo's own ${result.kept.join(', ')} (--force replaces them).`);
  }
  if (result.skipped.length) console.log(`Left out:\n  ${result.skipped.join('\n  ')}`);
  const linked = linkForClaude(root);
  if (linked.length) console.log(`Linked into ${CLAUDE_SKILLS_DIR}/ for Claude Code: ${linked.join(', ')}`);
  if (result.imported.length) {
    console.log('\nWorkflow agents can now follow them: pick one on a node in the canvas.'
      + '\nCommit them so teammates get them, and tailor them to this repo in place.');
  }
}

/**
 * `shipwise skills`: the repo's skills, then the packs installed on this machine.
 */
function cmdSkills() {
  const root = findRepoRoot();
  const own = repoSkills(root);
  console.log(`In this repo (${SKILLS_DIR}/), for workflows to use:`);
  for (const skill of own) console.log(`  ${skill.name}`);
  if (!own.length) console.log('  none yet: shipwise init adds starters');

  /** @type {Map<string, string[]>} */
  const packs = new Map();
  for (const skill of installedSkills()) {
    packs.set(skill.pack, [...(packs.get(skill.pack) ?? []), skill.name]);
  }
  console.log('\nInstalled on this machine (shipwise import <pack> copies them in):');
  for (const [pack, names] of packs) console.log(`  ${pack}: ${names.join(', ')}`);
  if (!packs.size) console.log('  none');
}

// ---------------------------------------------------------------------------------------------
// ui

/**
 * `shipwise ui`: serves the workflow canvas, runs and sessions until stopped.
 *
 * @param {object} opts - Parsed flags.
 * @param {string} [opts.port] - The port to use.
 * @param {boolean} opts.open - Open the page in a browser.
 */
async function cmdUi(opts) {
  const root = findRepoRoot();
  const port = opts.port ? Number(opts.port) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    die('--port takes a port number (0 for any free one)');
  }

  const ui = await startUi({
    root,
    projectDir: path.join(claudeConfigDir(), 'projects', projectSlug(root)),
    port,
    version: VERSION,
  }).catch((err) => die(`couldn't start on port ${port}: ${errorMessage(err)} (try --port)`));

  console.log(`shipwise ui: ${ui.url}\nCtrl+C stops it.`);
  if (opts.open) openInBrowser(ui.url);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => ui.close().then(() => process.exit(0)));
  }
}

// ---------------------------------------------------------------------------------------------
// Dispatch

/**
 * Prints the usage: the text of this file's opening JSDoc block.
 */
function printUsage() {
  const source = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
  const block = source.match(/\/\*\*\n \* shipwise:[\s\S]*?\*\//)?.[0] ?? '';
  console.log(block.replace(/^\/\*\*\n|\*\/$/g, '').replace(/^ \* ?/gm, '').trim());
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: 'boolean', short: 'h' },
    'no-open': { type: 'boolean' },
    instructions: { type: 'string', multiple: true },
    port: { type: 'string' },
    only: { type: 'string' },
    force: { type: 'boolean' },
    restore: { type: 'boolean' },
    reset: { type: 'string', multiple: true },
  },
});

/**
 * Each command, by the name typed after `shipwise`.
 *
 * @type {Record<string, () => void>}
 */
const COMMANDS = {
  init: () => cmdInit({ restore: values.restore, reset: values.reset ?? [], instructions: values.instructions ?? [] }),
  upgrade: () => cmdUpgrade(values.instructions ?? []),
  list: () => cmdList(),
  check: () => cmdCheck(positionals[1]),
  import: () => cmdImport(positionals[1], { only: values.only, force: values.force }),
  skills: () => cmdSkills(),
  ui: () => {
    cmdUi({ port: values.port, open: !values['no-open'] });
  },
  version: () => console.log(VERSION),
};

const command = positionals[0];
if (command && Object.hasOwn(COMMANDS, command)) {
  Promise.resolve().then(COMMANDS[command]).catch((err) => die(errorMessage(err)));
} else if (!command && !values.help && inRepo()) {
  cmdDefault().catch((err) => die(errorMessage(err)));
} else {
  printUsage();
  process.exit(command && !values.help ? 1 : 0);
}
