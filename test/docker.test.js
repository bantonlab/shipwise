// @ts-check
/**
 * Docker mode, end to end: the image, `init --docker`, the bash launcher, the editor in a
 * container, and a run on the host (with the fake claude on PATH) decided through the editor.
 *
 * Needs a running Docker. Skipped unless SGB_DOCKER_TEST=1:
 *   SGB_DOCKER_TEST=1 node --test test/docker.test.js
 * Repos are created under .test-repos/ in this checkout, because Docker Desktop only mounts
 * shared folders (your home folder by default).
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { FAKE_BIN, PKG, USER, makeRepo, signIn, taskPath, until } from './helpers.js';

const enabled = process.env.SGB_DOCKER_TEST === '1';
const IMAGE = process.env.SGB_TEST_IMAGE ?? 'sgb-orchestrator:test';
const BASE = path.join(PKG, '.test-repos');

/** @type {string} */ let root;
/** @type {import('node:child_process').ChildProcess | null} */ let up = null;
let upOut = '';
const ctl = fs.mkdtempSync(path.join(os.tmpdir(), 'sgb-fake-'));

async function freePort() {
  const srv = net.createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(undefined)));
  const port = /** @type {net.AddressInfo} */ (srv.address()).port;
  await new Promise((r) => srv.close(() => r(undefined)));
  return port;
}

/** @param {Record<string, string>} [extra] */
const env = (extra = {}) => {
  /** @type {NodeJS.ProcessEnv} */
  const e = { ...process.env, PATH: `${FAKE_BIN}${path.delimiter}${process.env.PATH}`, SGB_IMAGE: IMAGE, FAKE_CLAUDE_DIR: ctl, ...extra };
  delete e.SGB_HOME;
  delete e.SGB_USER;
  return e;
};

/** Run the launcher. @param {string[]} args */
const sgb = (args) => {
  const r = spawnSync(path.join(root, 'sgb-orchestrator', 'sgb'), args, { cwd: root, encoding: 'utf8', env: env(), timeout: 120000 });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};

before(async () => {
  if (!enabled) return;
  if (!process.env.SGB_TEST_IMAGE) execFileSync('docker', ['build', '-q', '-t', IMAGE, PKG], { stdio: 'ignore' });
  root = makeRepo({ base: BASE, bare: true });
});

after(async () => {
  if (root && fs.existsSync(path.join(root, 'sgb-orchestrator', 'compose.yaml'))) sgb(['down']);
  if (root && !process.env.SGB_KEEP_REPO) fs.rmSync(root, { recursive: true, force: true });
});

test('docker mode: init, CLI and editor in containers, runs on the host', { skip: !enabled && 'set SGB_DOCKER_TEST=1 (needs Docker)', timeout: 300000 }, async () => {
  // install with nothing but Docker: the image scaffolds the repo and writes the launcher
  const uid = `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`;
  const init = spawnSync('docker', ['run', '--rm', '--user', uid, '-v', `${root}:/work`, '-e', `SGB_IMAGE_DEFAULT=${IMAGE}`, IMAGE, 'init', '--docker'], { encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  assert.match(init.stdout, /Docker mode/);
  for (const f of ['config.json', 'sgb', 'compose.yaml', `tasks/${USER}/README.md`, `tasks/${USER}/tasks.md`, `tasks/${USER}/specs/README.md`]) assert.ok(fs.existsSync(path.join(root, 'sgb-orchestrator', f)), f);
  const cfgFile = path.join(root, 'sgb-orchestrator', 'config.json');
  fs.writeFileSync(cfgFile, fs.readFileSync(cfgFile, 'utf8').replace('"npm test"', '"true"'));

  // the editor in Docker
  const port = await freePort();
  up = spawn(path.join(root, 'sgb-orchestrator', 'sgb'), ['up', '--no-open'], { cwd: root, env: env({ SGB_PORT: String(port) }) });
  up.stdout?.on('data', (d) => (upOut += d));
  up.stderr?.on('data', (d) => (upOut += d));
  const upCode = await new Promise((res) => up?.once('close', res));
  assert.equal(upCode, 0, upOut);
  const url = /** @type {string} */ (upOut.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[0-9a-f]+/)?.[0]);
  const c = await signIn({ url, origin: `http://127.0.0.1:${port}` });

  // a workflow saved through the editor API lands in the repo, owned by this user
  const wf = {
    start: 'spec',
    nodes: [
      { id: 'spec', type: 'gate', message: 'Approve {task}.' },
      { id: 'build', type: 'skill', prompt: 'Implement every unchecked item in {task}.' },
      { id: 'tests', type: 'command', run: '{test_command}' },
      { id: 'qa', type: 'gate' },
      { id: 'end', type: 'end', keep: true },
    ],
    edges: [
      { from: 'spec', to: 'build', on: 'approved' }, { from: 'build', to: 'tests', on: 'pass' },
      { from: 'tests', to: 'qa', on: 'pass' }, { from: 'qa', to: 'end', on: 'approved' },
    ],
  };
  assert.equal((await c.post('/api/workflows/short', { workflow: wf })).status, 200);
  assert.equal(fs.statSync(path.join(root, 'sgb-orchestrator/workflows/short.json')).uid, process.getuid?.());

  // CLI commands run in the container
  let r = sgb(['new', 'Widgets', '--workflow', 'short']);
  assert.equal(r.status, 0, r.stderr);
  r = sgb(['status']);
  assert.match(r.stdout, /Task 1\s+Widgets\s+short\s+not started/);

  // a run on this machine; it waits at gates while decisions come from the dashboard
  let out = '';
  const run = spawn(path.join(root, 'sgb-orchestrator', 'sgb'), ['run', '1'], { cwd: root, env: env({ SGB_GATE_POLL: '0.3' }) });
  run.stdout?.on('data', (x) => (out += x));
  run.stderr?.on('data', (x) => (out += x));
  const exited = new Promise((res) => run.once('close', res));
  const T = `/api/runs/${USER}/task-1`;
  /** @param {string} node */
  const waitAt = (node) => until(async () => {
    const x = (await c.get(T)).data;
    return x.running && x.node === node && x.waiting === 'gate' ? x : null;
  }, 120000);
  await waitAt('spec');
  assert.equal((await c.post(`${T}/approve`)).status, 200);
  await waitAt('qa');
  assert.equal((await c.post(`${T}/approve`)).status, 200);
  assert.equal(await exited, 0, out);
  const done = (await c.get(T)).data;
  assert.equal(done.done, true);
  assert.deepEqual(done.taken, ['spec->build', 'build->tests', 'tests->qa', 'qa->end']);

  // everything the containers wrote belongs to this user, and no lock is left behind
  const foreign = execFileSync('find', [path.join(root, 'sgb-orchestrator'), '!', '-user', String(process.getuid?.())], { encoding: 'utf8' }).trim();
  assert.equal(foreign, '', 'files not owned by this user');
  assert.ok(!fs.existsSync(path.join(taskPath(root, 1), 'raw', 'run.lock')));
  assert.match(fs.readFileSync(path.join(root, 'sgb-orchestrator', 'tasks', USER, 'tasks.md'), 'utf8'), /## Task 1: Widgets[\s\S]*- \[x\]/);

  // down stops the editor container
  r = sgb(['down']);
  assert.equal(r.status, 0, r.stderr);
  const left = execFileSync('docker', ['ps', '-q', '--filter', `publish=${port}`], { encoding: 'utf8' }).trim();
  assert.equal(left, '', 'dashboard container stopped');
});
