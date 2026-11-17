#!/usr/bin/env node
// @ts-check
/**
 * sgb: command-line interface for sgb-orchestrator. Node built-ins only.
 *
 *   sgb init [--force] [--docker]  scaffold sgb-orchestrator/ and start the Claude setup agent
 *                                (--docker: run the dashboard in Docker; see "Docker" in the README)
 *   sgb setup                    rerun the setup agent (re-scan the repo, refresh skills)
 *   sgb import <name|url> [--update]  import another system's skills, tools and workflow
 *   sgb packs                    list imported packs
 *   sgb new ["<title>"] [--workflow <name>]  add "## Task N" at the top of your tasks.md
 *   sgb run [N] [--no-wait] [--set key=value]...  run or resume Task N (default: the newest) through
 *                                its workflow; waits at gates. --set gives run inputs ({input.key})
 *   sgb archive                  move tasks past the newest 3 from tasks.md to archive/ (sgb new and run do this too)
 *   sgb status [--all]           list tasks: workflow, current step, what each waits on
 *   sgb approve <N> [--run]      approve where Task N waits (a gate, or a step to continue as passed)
 *   sgb changes <N> "<note>"     request changes where Task N waits (the note becomes a checkbox under it)
 *   sgb choose <N> <choice> ["<note>"]  pick one of the choices of the gate where Task N waits
 *   sgb qa <N> "<issue>"         request changes with a [qa] issue
 *   sgb workflows                list the workflows and check them
 *   sgb dashboard [--port N] [--no-open]  open the workflow editor and active runs
 *   sgb whoami                   show your user folder
 *   sgb doctor                   check the install
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { EXIT, engineCommand, waitingMessage } from './launch.js';
import { appendLine } from './frontmatter.js';
import { addQaIssue, approve, choose, newTask, requestChanges } from './gates.js';
import * as paths from './paths.js';
import { DIR, PKG, SgbError, resolveTask } from './paths.js';
import { acquireLock, readLock } from './runlock.js';
import { listTasks } from './state.js';
import { duplicateTasks, listTasksFile, tidyTasks } from './tasks.js';
import { listSkills, listWorkflows, loadWorkflow, validateWorkflow } from './workflow.js';

const MANIFEST = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'));
const VERSION = MANIFEST.version;
/** Where the repo's wrapper fetches the tool from: a pinned git tag, or this checkout when developing locally. */
const SOURCE = process.env.SGB_SOURCE
  ?? (fs.existsSync(path.join(PKG, '.git')) ? `local:${PKG}` : `${MANIFEST.sgb.source}#v${VERSION}`);
/** The .gitignore line for raw claude output, run locks and pending decisions. */
const RAW_IGNORE = `${DIR}/tasks/*/runs/*/raw/`;

// ── helpers ─────────────────────────────────────────────────────────────────

/** @param {string} msg @returns {never} */
function die(msg) {
  console.error(`sgb: ${msg}`);
  process.exit(1);
}

/** Run git and return trimmed stdout, or '' on failure. @param {string[]} args */
function git(args, cwd = process.cwd()) {
  return paths.git(args, cwd);
}

/** Run a lib call, turning its SgbError into the usual `sgb: <message>` exit. @template T @param {() => T} fn @returns {T} */
function attempt(fn) {
  try {
    return fn();
  } catch (e) {
    if (e instanceof SgbError) die(e.message);
    throw e;
  }
}

/** @param {string} cmd */
function hasCommand(cmd) {
  return spawnSync('sh', ['-c', `command -v ${cmd}`], { stdio: 'ignore' }).status === 0;
}

function repoRoot() {
  return attempt(() => paths.repoRoot());
}

/** The user folder name: SGB_USER, else git user.name, made filesystem-safe. */
function userSlug() {
  return attempt(() => paths.userSlug());
}

/** @param {string} root */
function defaultBranch(root) {
  const head = git(['symbolic-ref', 'refs/remotes/origin/HEAD'], root);
  if (head) return head.replace('refs/remotes/origin/', '');
  for (const b of ['main', 'master']) if (git(['rev-parse', '--verify', '--quiet', b], root)) return b;
  return 'main';
}

/** Resolve a task number (or run folder path) to its run folder, checked against the write allowlist. @param {string} root @param {string} ref */
function task(root, ref) {
  return attempt(() => resolveTask(root, paths.taskDir(root, ref)));
}

/** Number new tasks and archive old ones in your tasks.md, saying what moved. @param {string} root */
function tidy(root) {
  const r = attempt(() => tidyTasks(root, userSlug()));
  const list = (/** @type {number[]} */ ns) => ns.sort((a, b) => b - a).map((n) => `Task ${n}`).join(', ');
  const numbered = r.numbered.filter((n) => n !== r.fromNext);
  if (numbered.length) console.log(`Numbered: ${list(numbered)}`);
  if (r.fromNext) console.log(`Task ${r.fromNext}: made from the checkboxes under "## Next"`);
  if (r.archived.length) console.log(`Archived: ${list(r.archived)} (${DIR}/tasks/${userSlug()}/archive/)`);
  return { ...r, duplicates: warnDuplicates(root) };
}

/** Say which task numbers are used twice; returns them. @param {string} root */
function warnDuplicates(root) {
  const dups = duplicateTasks(root, userSlug());
  for (const d of dups) {
    console.error(`! Task ${d.number} is used more than once (${d.files.join(', ')}). Give one of them another number, or remove its number to get the next free one.`);
  }
  return dups.map((d) => d.number);
}

// ── commands ────────────────────────────────────────────────────────────────

/** @param {{ force?: boolean, docker?: boolean }} opts */
function cmdInit(opts) {
  const root = repoRoot();
  const branch = git(['branch', '--show-current'], root);
  const main = defaultBranch(root);
  // adding Docker to an existing install only writes the Docker files, so it skips the branch checks
  const addingDocker = opts.docker && paths.isInstalled(root);
  if (!addingDocker) {
    if (branch === main && !opts.force) die(`you're on ${main}. Check out a new branch first, e.g.\n  git checkout -b sgb-setup`);
    if (git(['status', '--porcelain'], root) && !opts.force) {
      die('the working tree has uncommitted changes. Commit or stash them first, so the setup diff is easy to review.');
    }
  }
  // in Docker mode the launcher checks host tools; claude runs on the host, not in the image
  if (!opts.docker) for (const cmd of ['claude', 'jq', 'bash']) if (!hasCommand(cmd)) die(`${cmd} is required but wasn't found on PATH`);

  const base = path.join(root, DIR);
  // the user folder: your git user name made folder-safe, or "username" when there's none
  const user = paths.userSlug();
  const created = [];
  /** @param {string} rel @param {string} content */
  const write = (rel, content, mode = 0o644, replace = false) => {
    const abs = path.join(base, rel);
    if (fs.existsSync(abs) && (!replace || fs.readFileSync(abs, 'utf8') === content)) return;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, { mode });
    created.push(path.join(DIR, rel));
  };

  const config = JSON.parse(fs.readFileSync(path.join(PKG, 'templates', 'config.json'), 'utf8'));
  config.main_branch = main;
  write('config.json', `${JSON.stringify(config, null, 2)}\n`);
  write('sgb.json', `${JSON.stringify({ version: VERSION, source: SOURCE }, null, 2)}\n`);
  write('README.md', fs.readFileSync(path.join(PKG, 'templates', 'folder-README.md'), 'utf8'));
  if (opts.docker) {
    // these two files belong to sgb, so they're replaced (the npx wrapper becomes the Docker launcher)
    write('sgb', dockerTemplate('sgb'), 0o755, true);
    write('compose.yaml', dockerTemplate('compose.yaml'), 0o644, true);
  } else write('sgb', wrapperScript(), 0o755);
  // templates/tasks/Username/ becomes tasks/<user>/ (existing files are kept)
  const userTemplate = path.join(PKG, 'templates', 'tasks', 'Username');
  const files = fs.existsSync(userTemplate) ? fs.readdirSync(userTemplate, { recursive: true, encoding: 'utf8' }) : [];
  for (const f of files.sort()) {
    if (fs.statSync(path.join(userTemplate, f)).isFile()) write(path.join('tasks', user, f), fs.readFileSync(path.join(userTemplate, f), 'utf8'));
  }

  // starter skills: copied into .claude/skills/ unless the repo already has one by that name
  const starters = path.join(PKG, 'templates', 'skills');
  for (const skill of fs.existsSync(starters) ? fs.readdirSync(starters) : []) {
    const dest = path.join(root, '.claude', 'skills', skill);
    if (!fs.existsSync(path.join(starters, skill, 'SKILL.md')) || fs.existsSync(dest)) continue;
    fs.cpSync(path.join(starters, skill), dest, { recursive: true });
    created.push(`.claude/skills/${skill}/ (starter)`);
  }

  const gi = path.join(root, '.gitignore');
  const ignore = ['# sgb-orchestrator', `${DIR}/local/`, RAW_IGNORE];
  const current = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : '';
  const missing = ignore.filter((l) => !current.split('\n').includes(l));
  if (missing.length > 1 || (missing.length === 1 && missing[0] !== ignore[0])) {
    appendLine(gi, `\n${missing.join('\n')}`);
    created.push('.gitignore (entries added)');
  }

  console.log(`sgb-orchestrator ${VERSION}: scaffolded`);
  for (const c of created) console.log(`  + ${c}`);
  console.log(`\nYour user folder: ${DIR}/tasks/${user}/`);
  if (opts.docker) {
    console.log([
      '',
      'Docker mode: the dashboard runs in a container; runs (sgb run) happen on this machine with your own Claude Code setup.',
      `  ./${DIR}/sgb doctor     check Docker, bash, git, jq and claude on this machine`,
      addingDocker ? '' : `  ./${DIR}/sgb setup      run the Claude setup agent (uses your local claude)`,
      `  ./${DIR}/sgb up         start the dashboard (workflow editor and active runs)`,
      '',
      firstSteps(user, `./${DIR}/sgb`, 'up'),
    ].filter((l, i, all) => l || i === 0 || all[i - 1]).join('\n'));
    return;
  }
  console.log('Starting the Claude setup agent. It inventories the repo, proposes a plan, and asks before it changes any of your existing files.\n');
  launchSetup(root, true);
}

/** A Docker-mode file from templates/docker, with the version and image filled in. @param {string} name */
function dockerTemplate(name) {
  const image = process.env.SGB_IMAGE_DEFAULT ?? `ghcr.io/bantonlab/sgb-orchestrator:${VERSION}`;
  return fs.readFileSync(path.join(PKG, 'templates', 'docker', name), 'utf8')
    .replaceAll('__SGB_VERSION__', VERSION)
    .replaceAll('__SGB_IMAGE__', image);
}

/** The committed sgb-orchestrator/sgb wrapper. SGB_HOME=<checkout> always wins, for working on the tool itself. */
function wrapperScript() {
  const run = SOURCE.startsWith('local:')
    ? `exec node "${SOURCE.slice('local:'.length)}/engine/sgb.js" "$@"`
    : `exec npx -y "${SOURCE}" "$@"`;
  return [
    '#!/usr/bin/env sh',
    `# Runs sgb-orchestrator ${VERSION}. To upgrade, change the version below (or rerun init with a newer version).`,
    '# SGB_HOME=<path to a checkout> runs a local copy instead.',
    'if [ -n "$SGB_HOME" ]; then exec node "$SGB_HOME/engine/sgb.js" "$@"; fi',
    run,
    '',
  ].join('\n');
}

/** @param {string} root @param {boolean} first */
function launchSetup(root, first) {
  // someone with no tasks yet gets walked through their first one (Phase 6 of SETUP.md)
  const noTasks = !fs.existsSync(path.join(root, DIR, 'tasks')) || !listTasksFile(root, userSlug()).length;
  const what = first ? 'first install' : 'rerun: sgb-orchestrator is already installed, so re-scan for drift and refresh';
  const status = launchAgent(root, 'SETUP.md', `Run the sgb-orchestrator setup for this repository (${what}).${noTasks ? ' The user has no tasks yet: finish with Phase 6, getting them started on their first task.' : ''}`);
  if (noTasks) console.log(`\n${firstSteps(userSlug(), `./${DIR}/sgb`)}`);
  process.exit(status);
}

/**
 * What to do after installing: review and commit, add a task, (optionally) change the workflow, run.
 * @param {string} user @param {string} cli how to call sgb @param {string} [dashboard] the command that opens it
 */
function firstSteps(user, cli, dashboard = 'dashboard') {
  const tasks = `${DIR}/tasks/${user}/tasks.md`;
  return [
    'Next steps:',
    '  1. Review the setup diff and commit it.',
    `  2. Add work in ${tasks}: checkboxes under "## Next" (the next run makes them a task),`,
    '     or a task section at the top, above the Task 0 sample:',
    '',
    '       ## Task: Rate-limit the login form',
    '       - [ ] Allow 5 attempts per minute per IP',
    '       - [ ] Show a friendly error when the limit is hit',
    '',
    `     (or run: ${cli} new "Rate-limit the login form"). Link a spec in specs/ for bigger work.`,
    `  3. Optional: change the workflow in the dashboard: ${cli} ${dashboard} (Workflow Setup).`,
    `  4. On a branch for the work (runs won't start on the main branch): ${cli} run`,
    `     It runs the newest task and stops for you only when a step flags it: ${cli} approve <N>`,
    `     or ${cli} changes <N> "<note>". Nothing is committed; a Result line under the task says what was done.`,
  ].join('\n');
}

/** @param {string} source @param {{ update?: boolean }} opts */
function cmdImport(source, opts) {
  if (!source) die('give a pack name or repository URL, e.g. sgb import gstack');
  const root = repoRoot();
  if (!fs.existsSync(path.join(root, DIR, 'config.json'))) die('sgb-orchestrator isn\'t installed here. Run sgb init first.');
  const task = opts.update
    ? `Update the imported pack "${source}" from its upstream (see sgb-orchestrator/packs/${source}/pack.json).`
    : `Import "${source}" into this repository as an sgb-orchestrator pack.`;
  process.exit(launchAgent(root, 'IMPORT.md', task));
}

function cmdPacks() {
  const dir = path.join(repoRoot(), DIR, 'packs');
  const packs = fs.existsSync(dir) ? fs.readdirSync(dir).filter((p) => fs.existsSync(path.join(dir, p, 'pack.json'))) : [];
  if (!packs.length) return console.log('No packs imported. Try: sgb import <name or URL>');
  for (const p of packs) {
    const m = JSON.parse(fs.readFileSync(path.join(dir, p, 'pack.json'), 'utf8'));
    console.log(`${m.name.padEnd(16)}${String(m.commit).slice(0, 8).padEnd(10)}${(m.scope ?? '').padEnd(10)}${m.files?.length ?? 0} files, ${m.tools?.length ?? 0} tools  ${m.source}`);
  }
}

/**
 * The claude arguments for an agent session. `pkg` is where the package lives on the machine
 * that runs claude, and `cli` is how that agent should call sgb.
 * @param {string} root @param {string} file @param {string} task @param {{ pkg: string, cli: string }} where
 */
function agentArgs(root, file, task, where) {
  const user = userSlug();
  const instructions = fs.readFileSync(path.join(PKG, 'setup', file), 'utf8');
  const prompt = [
    task,
    `Package directory: ${where.pkg}`,
    `Reference docs: ${where.pkg}/setup/reference/   Templates: ${where.pkg}/templates/`,
    `CLI for checks: ${where.cli} doctor`,
    `Installing user: ${user} (user folder ${DIR}/tasks/${user}/)`,
    `Default branch: ${defaultBranch(root)}. Current branch: ${git(['branch', '--show-current'], root)}.`,
  ].join('\n');
  return [prompt, '--append-system-prompt', instructions, '--add-dir', `${where.pkg}/setup`, `${where.pkg}/templates`, '--permission-mode', 'acceptEdits'];
}

/** Start an interactive Claude session with one of the agent instruction files. @param {string} root @param {string} file @param {string} task */
function launchAgent(root, file, task) {
  if (process.env.SGB_AGENT_COMMAND) {
    // Docker mode: print the arguments; the launcher runs the user's own claude on the host
    process.stdout.write(`${JSON.stringify({ args: agentArgs(root, file, task, { pkg: process.env.SGB_AGENT_COMMAND, cli: `./${DIR}/sgb` }) })}\n`);
    process.exit(0);
  }
  if (!hasCommand('claude')) die('claude is required but wasn\'t found on PATH');
  const r = spawnSync('claude', agentArgs(root, file, task, { pkg: PKG, cli: `node ${PKG}/engine/sgb.js` }), {
    cwd: root, stdio: 'inherit', env: { ...process.env, SGB_HOME: PKG },
  });
  return r.status ?? 1;
}

/** @param {string} title @param {{ workflow?: string }} opts */
function cmdNew(title, opts) {
  const root = repoRoot();
  for (const l of attempt(() => newTask(root, userSlug(), { title, workflow: opts.workflow })).lines) console.log(l);
  warnDuplicates(root);
}

function cmdArchive() {
  const root = repoRoot();
  const r = tidy(root);
  if (!r.numbered.length && !r.archived.length) console.log('Nothing to archive.');
}

function cmdWorkflows() {
  const root = repoRoot();
  const skills = listSkills(root);
  let bad = false;
  for (const name of listWorkflows(root)) {
    const w = attempt(() => loadWorkflow(root, name));
    const { errors, warnings } = validateWorkflow(w.workflow, { skills, root });
    bad ||= errors.length > 0;
    console.log(`${name.padEnd(20)}${String(w.workflow.nodes.length).padStart(3)} steps  ${w.builtin ? '(built in)' : w.file}`);
    for (const e of errors) console.log(`    ✗ ${e}`);
    for (const x of warnings) console.log(`    ! ${x}`);
  }
  process.exit(bad ? 1 : 0);
}

/** @param {string | undefined} ref @param {{ 'no-wait'?: boolean, set?: string[] }} [opts] */
function cmdRun(ref, opts = {}) {
  if (process.env.SGB_IN_CONTAINER === '1') die(`runs happen on your machine, not in the container: ./${DIR}/sgb run ${ref ?? '<N>'}`);
  const root = repoRoot();
  const { duplicates } = tidy(root);
  if (!ref) {
    const top = listTasksFile(root, userSlug()).find((s) => s.number); // the newest, skipping the Task 0 sample
    if (!top?.number) die(`no tasks in ${DIR}/tasks/${userSlug()}/tasks.md. Add checkboxes under "## Next", or a "## Task: title" section at the top, or run sgb new "<title>"`);
    ref = String(top.number);
    console.log(`Running Task ${ref}${top.title ? `: ${top.title}` : ''}`);
  }
  const t = task(root, ref);
  if (duplicates.includes(t.number)) die(`Task ${t.number} is used more than once, so it's unclear which one to run. Renumber one of them first.`);
  const { command, args, options } = attempt(() => engineCommand(t, { wait: !opts['no-wait'], inputs: opts.set }));
  const lock = attempt(() => acquireLock(t.abs, 'cli'));
  // async, so the lock's heartbeat keeps running; Ctrl-C reaches the engine, which exits, then we do
  const child = spawn(command, args, { ...options, stdio: 'inherit' });
  process.on('SIGINT', () => {});
  child.on('error', (e) => {
    lock.release();
    die(`could not start the engine: ${e.message}`);
  });
  child.on('close', (code) => {
    lock.release();
    if (code === EXIT.WAITING) console.log(waitingMessage(t.number));
    process.exit(code ?? 1);
  });
}

/** @param {{ all?: boolean }} opts */
function cmdStatus(opts) {
  const root = repoRoot();
  if (!fs.existsSync(path.join(root, DIR, 'tasks'))) die('no tasks folder. Run sgb init first.');
  const tasks = listTasks(root, opts.all ? { all: true } : { user: userSlug() });
  for (const t of tasks) {
    const who = opts.all ? `${t.user}/` : '';
    const running = t.running ? '▶ ' : '';
    const name = `${who}Task ${t.number}${t.archived ? ' (archived)' : ''}`;
    const title = t.title.length > 34 ? `${t.title.slice(0, 33)}…` : t.title;
    console.log(name.padEnd(opts.all ? 32 : 20) + title.padEnd(36) + t.workflow.padEnd(14) + `${running}${t.stage}`.padEnd(18) + (t.waiting_on ? `⏸ ${t.waiting_on}` : ''));
  }
  warnDuplicates(root);
  if (!tasks.length) console.log(`No tasks yet. In ${DIR}/tasks/${userSlug()}/tasks.md, put checkboxes under "## Next" or add a "## Task: title" section at the top, or run: sgb new "<title>"`);
}

/** @param {string} name @param {{ run?: boolean }} opts */
function cmdApprove(name, opts) {
  const t = task(repoRoot(), name);
  for (const l of attempt(() => approve(t)).lines) console.log(l);
  if (opts.run) cmdRun(name);
  else if (!readLock(t.abs)) console.log(`Continue with: sgb run ${t.number}`);
}

/** @param {string} name @param {string} note */
function cmdChanges(name, note) {
  if (!note) die('give a note describing the change');
  const t = task(repoRoot(), name);
  for (const l of attempt(() => requestChanges(t, note)).lines) console.log(l);
}

/** @param {string} name @param {string} choice @param {string} [note] */
function cmdChoose(name, choice, note) {
  if (!choice) die('give the choice, e.g. sgb choose 4 ship');
  const t = task(repoRoot(), name);
  for (const l of attempt(() => choose(t, choice, note)).lines) console.log(l);
  if (!readLock(t.abs)) console.log(`Continue with: sgb run ${t.number}`);
}

/** @param {string} name @param {string} issue */
function cmdQa(name, issue) {
  if (!issue) die('describe the issue: what is wrong, where, and what you expected');
  const t = task(repoRoot(), name);
  for (const l of attempt(() => addQaIssue(t, issue)).lines) console.log(l);
}

/**
 * Environment (set by the Docker launcher, templates/docker/sgb): SGB_DASHBOARD_TOKEN fixes the
 * sign-in token, SGB_WATCH=poll polls files instead of watching them.
 * @param {{ port?: string, host?: string, 'no-open'?: boolean }} opts
 */
async function cmdDashboard(opts) {
  const root = repoRoot();
  if (!paths.isInstalled(root)) die('sgb-orchestrator isn\'t installed here. Run sgb init first.');
  const port = opts.port === undefined ? undefined : Number(opts.port);
  if (port !== undefined && !(Number.isInteger(port) && port >= 0 && port < 65536)) die('--port takes a number from 0 to 65535');
  const { startServer } = await import('../dashboard/server.js');
  const host = opts.host ?? process.env.SGB_HOST ?? '127.0.0.1';
  if (!['127.0.0.1', 'localhost', '::1'].includes(host) && process.env.SGB_IN_CONTAINER !== '1') {
    console.error(`sgb: warning: binding to ${host} exposes the dashboard beyond this machine`);
  }
  const d = await startServer({
    root, port, host, user: userSlug(),
    token: process.env.SGB_DASHBOARD_TOKEN,
    watch: process.env.SGB_WATCH === 'poll' ? 'poll' : 'auto',
  }).catch((e) => die(e.message));
  console.log(`sgb dashboard for ${path.basename(root)} (user ${d.user})\n\n  ${d.url}\n\nThe link carries a sign-in token for this session; keep it private. Ctrl-C stops the dashboard.`);
  if (!opts['no-open']) openBrowser(d.url);
}

/** @param {string} url */
function openBrowser(url) {
  const [cmd, ...args] = process.platform === 'darwin' ? ['open', url]
    : process.platform === 'win32' ? ['cmd', '/c', 'start', '', url]
    : ['xdg-open', url];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {
    /* no browser opener: the URL is printed above */
  }
}

function cmdDoctor() {
  const root = repoRoot();
  let ok = true;
  /** @param {boolean} pass @param {string} msg */
  const check = (pass, msg) => {
    console.log(`${pass ? '✓' : '✗'} ${msg}`);
    if (!pass) ok = false;
  };
  if (process.env.SGB_IN_CONTAINER === '1') {
    console.log('(host tools are checked by the launcher: claude, jq, git and bash run on your machine)');
  } else {
    for (const cmd of ['claude', 'jq', 'git']) check(hasCommand(cmd), `${cmd} on PATH`);
    const bashMajor = Number(spawnSync('bash', ['-c', 'echo ${BASH_VERSINFO[0]}'], { encoding: 'utf8' }).stdout.trim());
    check(bashMajor >= 4, `bash 4+ (found ${bashMajor || 'none'})`);
    if (!hasCommand('timeout') && !hasCommand('gtimeout')) {
      console.log('! no timeout command: a step\'s timeout stops the step but not what it started in the background (on macOS: brew install coreutils)');
    }
  }

  const cfgPath = path.join(root, DIR, 'config.json');
  /** @type {any} */
  let cfg = null;
  try {
    cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    check(true, `${DIR}/config.json parses`);
  } catch (e) {
    check(false, `${DIR}/config.json missing or invalid (${/** @type {Error} */ (e).message})`);
  }
  if (cfg) {
    check(!!cfg.test_command, `test command set (${cfg.test_command})`);
    check(!!git(['rev-parse', '--verify', '--quiet', cfg.main_branch], root), `main branch "${cfg.main_branch}" exists`);
  }
  // every workflow is valid and every skill its steps use exists
  const skills = listSkills(root);
  for (const name of listWorkflows(root)) {
    try {
      const { errors, warnings } = validateWorkflow(loadWorkflow(root, name).workflow, { skills, root });
      check(!errors.length && !warnings.some((w) => /skill|doesn't exist/.test(w)), `workflow ${name}${[...errors, ...warnings].map((m) => `\n    ${m}`).join('')}`);
    } catch (e) {
      check(false, `workflow ${name}: ${/** @type {Error} */ (e).message}`);
    }
  }
  const claudeMd = path.join(root, 'CLAUDE.md');
  const cm = fs.existsSync(claudeMd) ? fs.readFileSync(claudeMd, 'utf8') : '';
  check(/sgb/.test(cm), 'CLAUDE.md mentions the sgb workflow');
  const gi = fs.existsSync(path.join(root, '.gitignore')) ? fs.readFileSync(path.join(root, '.gitignore'), 'utf8') : '';
  check(gi.split('\n').includes(RAW_IGNORE), `.gitignore excludes raw run output (${RAW_IGNORE})`);
  if (fs.existsSync(path.join(root, DIR, 'compose.yaml'))) check(gi.includes(`${DIR}/local/`), '.gitignore excludes local/ (Docker launcher state)');
  console.log(ok ? '\nAll checks passed.' : '\nSome checks failed.');
  process.exit(ok ? 0 : 1);
}

// ── main ────────────────────────────────────────────────────────────────────

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    force: { type: 'boolean' }, update: { type: 'boolean' }, all: { type: 'boolean' }, run: { type: 'boolean' },
    port: { type: 'string' }, host: { type: 'string' }, 'no-open': { type: 'boolean' }, docker: { type: 'boolean' },
    workflow: { type: 'string' }, 'no-wait': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    set: { type: 'string', multiple: true },
  },
});
const [cmd, a, b, c] = positionals;

switch (cmd) {
  case 'init': cmdInit(values); break;
  case 'setup': launchSetup(repoRoot(), false); break;
  case 'import': cmdImport(a, values); break;
  case 'packs': cmdPacks(); break;
  case 'new': cmdNew(positionals.slice(1).join(' '), values); break;
  case 'archive': cmdArchive(); break;
  case 'run': cmdRun(a, values); break;
  case 'status': cmdStatus(values); break;
  case 'approve': cmdApprove(a, values); break;
  case 'changes': cmdChanges(a, b); break;
  case 'choose': cmdChoose(a, b, c); break;
  case 'qa': cmdQa(a, b); break;
  case 'workflows': cmdWorkflows(); break;
  case 'dashboard': cmdDashboard(values); break;
  case 'whoami': console.log(`${userSlug()}  (${DIR}/tasks/${userSlug()}/)`); break;
  case 'doctor': cmdDoctor(); break;
  case 'version': console.log(VERSION); break;
  default: {
    const usage = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').match(/\/\*\*\n \* sgb:[\s\S]*?\*\//)?.[0] ?? '';
    console.log(usage.replace(/^\/\*\*\n|\*\/$/g, '').replace(/^ \* ?/gm, '').trim());
    process.exit(cmd && !values.help ? 1 : 0);
  }
}
