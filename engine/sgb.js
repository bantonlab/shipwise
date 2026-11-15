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
 *   sgb new <task> [--workflow <name>]  create a task in your user folder
 *   sgb run <task> [--no-wait]   run or resume a task through its workflow; waits at gates
 *   sgb status [--all]           list tasks: workflow, current step, what each waits on
 *   sgb approve <task> [--run]   approve where the task waits (a gate, or a step to continue as passed)
 *   sgb changes <task> "<note>"  request changes where the task waits (the note becomes a task)
 *   sgb qa <task> "<issue>"      request changes with a [qa] issue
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
import { addQaIssue, approve, newTask, requestChanges } from './gates.js';
import * as paths from './paths.js';
import { DIR, PKG, SgbError, resolveTask } from './paths.js';
import { acquireLock, readLock } from './runlock.js';
import { listTasks } from './state.js';
import { listSkills, listWorkflows, loadWorkflow, validateWorkflow } from './workflow.js';

const MANIFEST = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'));
const VERSION = MANIFEST.version;
/** Where the repo's wrapper fetches the tool from: a pinned git tag, or this checkout when developing locally. */
const SOURCE = process.env.SGB_SOURCE
  ?? (fs.existsSync(path.join(PKG, '.git')) ? `local:${PKG}` : `${MANIFEST.sgb.source}#v${VERSION}`);
const STAGE_SKILLS = ['plan', 'build', 'architect', 'architecture-review', 'adjudicate', 'summary', 'test-writing', 'test-review', 'retro'];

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

/** Resolve a task name or path to its folder, checked against the write allowlist. @param {string} root @param {string} name */
function task(root, name) {
  return attempt(() => resolveTask(root, paths.taskDir(root, name), name));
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
  for (const f of fs.existsSync(userTemplate) ? fs.readdirSync(userTemplate) : []) {
    write(path.join('tasks', user, f), fs.readFileSync(path.join(userTemplate, f), 'utf8'));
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
  const ignore = ['# sgb-orchestrator', `${DIR}/local/`, `${DIR}/tasks/*/*/runs/`];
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
    ].filter(Boolean).join('\n'));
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
  launchAgent(root, 'SETUP.md', `Run the sgb-orchestrator setup for this repository (${first ? 'first install' : 'rerun: sgb-orchestrator is already installed, so re-scan for drift and refresh'}).`);
}

/** @param {string} source @param {{ update?: boolean }} opts */
function cmdImport(source, opts) {
  if (!source) die('give a pack name or repository URL, e.g. sgb import gstack');
  const root = repoRoot();
  if (!fs.existsSync(path.join(root, DIR, 'config.json'))) die('sgb-orchestrator isn\'t installed here. Run sgb init first.');
  const task = opts.update
    ? `Update the imported pack "${source}" from its upstream (see sgb-orchestrator/packs/${source}/pack.json).`
    : `Import "${source}" into this repository as an sgb-orchestrator pack.`;
  launchAgent(root, 'IMPORT.md', task);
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
  process.exit(r.status ?? 1);
}

/** @param {string} name @param {{ workflow?: string }} opts */
function cmdNew(name, opts) {
  const root = repoRoot();
  for (const l of attempt(() => newTask(root, name, undefined, opts.workflow)).lines) console.log(l);
}

function cmdWorkflows() {
  const root = repoRoot();
  const skills = listSkills(root);
  let bad = false;
  for (const name of listWorkflows(root)) {
    const w = attempt(() => loadWorkflow(root, name));
    const { errors, warnings } = validateWorkflow(w.workflow, { skills });
    bad ||= errors.length > 0;
    console.log(`${name.padEnd(20)}${String(w.workflow.nodes.length).padStart(3)} steps  ${w.builtin ? '(built in)' : w.file}`);
    for (const e of errors) console.log(`    ✗ ${e}`);
    for (const x of warnings) console.log(`    ! ${x}`);
  }
  process.exit(bad ? 1 : 0);
}

/** @param {string} name @param {{ 'no-wait'?: boolean }} [opts] */
function cmdRun(name, opts = {}) {
  if (process.env.SGB_IN_CONTAINER === '1') die(`runs happen on your machine, not in the container: ./${DIR}/sgb run ${name ?? '<task>'}`);
  const t = task(repoRoot(), name);
  const { command, args, options } = attempt(() => engineCommand(t, { wait: !opts['no-wait'] }));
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
    if (code === EXIT.WAITING) console.log(waitingMessage(t.rel));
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
    console.log(`${who}${t.task}`.padEnd(32) + t.workflow.padEnd(14) + `${running}${t.stage}`.padEnd(18) + (t.waiting_on ? `⏸ ${t.waiting_on}` : ''));
  }
  if (!tasks.length) console.log(`No tasks yet. Create one with: sgb new <task>`);
}

/** @param {string} name @param {{ run?: boolean }} opts */
function cmdApprove(name, opts) {
  const t = task(repoRoot(), name);
  for (const l of attempt(() => approve(t)).lines) console.log(l);
  if (opts.run) cmdRun(name);
  else if (!readLock(t.abs)) console.log(`Continue with: sgb run ${name}`);
}

/** @param {string} name @param {string} note */
function cmdChanges(name, note) {
  if (!note) die('give a note describing the change');
  const t = task(repoRoot(), name);
  for (const l of attempt(() => requestChanges(t, note)).lines) console.log(l);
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
    for (const b of Object.keys(cfg.bundles ?? {})) {
      const skill = cfg.bundles[b].skill ?? `review-${b}`;
      check(fs.existsSync(path.join(root, '.claude', 'skills', skill, 'SKILL.md')), `skill ${skill} (bundle "${b}")`);
      const paths = cfg.bundles[b].paths;
      if (paths) check(paths.some((/** @type {string} */ p) => p.includes('*') || fs.existsSync(path.join(root, p))), `bundle "${b}" paths look real`);
    }
  }
  for (const s of STAGE_SKILLS) check(fs.existsSync(path.join(root, '.claude', 'skills', s, 'SKILL.md')), `stage skill ${s}`);
  const claudeMd = path.join(root, 'CLAUDE.md');
  const cm = fs.existsSync(claudeMd) ? fs.readFileSync(claudeMd, 'utf8') : '';
  check(/suggest/i.test(cm), 'CLAUDE.md has suggestion rules');
  check(/sgb/.test(cm), 'CLAUDE.md mentions the sgb workflow');
  const gi = fs.existsSync(path.join(root, '.gitignore')) ? fs.readFileSync(path.join(root, '.gitignore'), 'utf8') : '';
  check(gi.includes(`${DIR}/tasks/*/*/runs/`), '.gitignore excludes run logs');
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
  },
});
const [cmd, a, b] = positionals;

switch (cmd) {
  case 'init': cmdInit(values); break;
  case 'setup': launchSetup(repoRoot(), false); break;
  case 'import': cmdImport(a, values); break;
  case 'packs': cmdPacks(); break;
  case 'new': cmdNew(a, values); break;
  case 'run': cmdRun(a, values); break;
  case 'status': cmdStatus(values); break;
  case 'approve': cmdApprove(a, values); break;
  case 'changes': cmdChanges(a, b); break;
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
