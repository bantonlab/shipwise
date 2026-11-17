// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { startServer } from '../dashboard/server.js';
import { USER, makeRepo, sgb, signIn, snapshot, taskPath, tasksMd } from './helpers.js';

/** @type {(() => Promise<void>)[]} */
const cleanup = [];
after(async () => {
  for (const c of cleanup) await c();
});

/** @param {string} [root] @param {Partial<import('../dashboard/server.js').ServerOptions>} [opts] */
async function boot(root = makeRepo(), opts = {}) {
  const d = await startServer({ root, user: USER, port: 0, ...opts });
  cleanup.push(() => d.close());
  return { root, d, c: await signIn(d) };
}

/** @param {number} port @param {http.RequestOptions} opts */
function raw(port, opts) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, ...opts }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

const SMALL = {
  start: 'go',
  nodes: [
    { id: 'go', type: 'skill', prompt: 'do it' },
    { id: 'ok', type: 'gate', message: 'Check it' },
    { id: 'end', type: 'end' },
  ],
  edges: [{ from: 'go', to: 'ok', on: 'pass' }, { from: 'ok', to: 'end', on: 'approved' }],
};

test('auth: no cookie is rejected; the token is exchanged for an HttpOnly cookie; bad tokens fail', async () => {
  const { d } = await boot();
  assert.equal((await fetch(`${d.origin}/api/workflows`)).status, 401);
  assert.equal((await fetch(`${d.origin}/`)).status, 401);
  assert.equal((await fetch(`${d.origin}/api/workflows`, { headers: { cookie: `sgb_${d.port}=guess` } })).status, 401);
  const bad = await fetch(`${d.origin}/?token=nope`, { redirect: 'manual' });
  assert.equal(bad.status, 401);
  assert.equal(bad.headers.get('set-cookie'), null);
  const ok = await fetch(d.url, { redirect: 'manual' });
  assert.equal(ok.status, 302);
  const cookie = /** @type {string} */ (ok.headers.get('set-cookie'));
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  const r = await fetch(`${d.origin}/api/workflows`, { headers: { cookie: cookie.split(';')[0] } });
  assert.equal(r.status, 200);
  assert.match(String(r.headers.get('content-security-policy')), /default-src 'self'/);
});

test('binding and Host: 127.0.0.1 only; other Host headers are refused', async () => {
  const { d, c } = await boot();
  const addr = d.server.address();
  assert.equal(typeof addr === 'object' && addr?.address, '127.0.0.1');
  assert.equal(/** @type {any} */ (await raw(d.port, { path: '/api/meta', headers: { host: 'evil.example', cookie: c.cookie } })).status, 421);
  assert.equal(/** @type {any} */ (await raw(d.port, { path: '/api/meta', headers: { host: `localhost:${d.port}`, cookie: c.cookie } })).status, 200);
});

test('mutations need a matching Origin and a JSON body', async () => {
  const { d, c, root } = await boot();
  const url = `${d.origin}/api/workflows/quick`;
  const body = JSON.stringify({ workflow: SMALL });
  const json = { cookie: c.cookie, 'content-type': 'application/json' };
  assert.equal((await fetch(url, { method: 'POST', headers: json, body })).status, 403, 'no Origin');
  assert.equal((await fetch(url, { method: 'POST', headers: { ...json, origin: 'http://evil.example' }, body })).status, 403);
  assert.equal((await fetch(url, { method: 'POST', headers: { cookie: c.cookie, origin: d.origin, 'content-type': 'text/plain' }, body })).status, 415);
  assert.ok(!fs.existsSync(path.join(root, 'sgb-orchestrator/workflows/quick.json')), 'nothing was written');
  assert.equal((await c.post('/api/workflows/quick', { workflow: SMALL })).status, 200);
  assert.ok(fs.existsSync(path.join(root, 'sgb-orchestrator/workflows/quick.json')));
});

test('workflows API: list, load, check, save with layout, refuse invalid, delete', async () => {
  const { c, root } = await boot();
  let r = await c.get('/api/workflows');
  assert.deepEqual(r.data.workflows.map((/** @type {any} */ w) => [w.name, w.builtin]), [['default', true]]);
  r = await c.get('/api/workflows/default');
  assert.equal(r.data.builtin, true);
  assert.deepEqual(r.data.check.errors, []);

  r = await c.post('/api/workflows/check', { workflow: { ...SMALL, start: 'nope' } });
  assert.match(r.data.errors.join(), /choose a start step/);

  r = await c.post('/api/workflows/quick', { workflow: SMALL, layout: { go: { x: 5, y: 7 } } });
  assert.equal(r.status, 200);
  assert.equal(r.data.file, 'sgb-orchestrator/workflows/quick.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'sgb-orchestrator/workflows/quick.layout.json'), 'utf8')), { go: { x: 5, y: 7 } });

  r = await c.post('/api/workflows/quick', { workflow: { ...SMALL, edges: [] } });
  assert.equal(r.status, 422);
  assert.match(r.data.error, /has no arrows out/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'sgb-orchestrator/workflows/quick.json'), 'utf8')).edges.length, 2, 'an invalid save leaves the file alone');

  // saving the built-in default creates the repo's own copy
  const d = (await c.get('/api/workflows/default')).data;
  assert.equal((await c.post('/api/workflows/default', { workflow: d.workflow, layout: d.layout })).status, 200);
  assert.equal((await c.get('/api/workflows/default')).data.builtin, false);

  assert.equal((await c.post('/api/workflows/quick/delete')).status, 200);
  assert.equal((await c.get('/api/workflows/quick')).status, 404);
  assert.equal((await c.post('/api/workflows/default/delete')).status, 409);
  const cat = (await c.get('/api/catalog')).data;
  assert.deepEqual(cat.stepTypes.gate.outcomes, ['approved', 'changes']);
});

test('path allowlist: traversal in workflow and run URLs is refused; no generic write endpoint', async () => {
  const { c, root } = await boot();
  sgb(root, ['new', 'demo']);
  fs.writeFileSync(path.join(root, 'sgb-orchestrator/tasks', USER, 'README.md'), 'mine');
  for (const p of ['/api/workflows/..%2F..%2Fconfig', '/api/workflows/..%2Fconfig', '/api/workflows/Config']) {
    const r = await c.post(p, { workflow: SMALL });
    assert.ok([400, 403, 404].includes(r.status), `${p} → ${r.status}`);
  }
  assert.deepEqual(fs.readdirSync(path.join(root, 'sgb-orchestrator')).sort(), ['config.json', 'tasks']);
  for (const p of [`/api/runs/..%2F..%2Fetc/passwd/approve`, `/api/runs/${USER}/..%2F..%2Fconfig/approve`, `/api/runs/${USER}/archive/approve`, `/api/runs/${USER}/task-9/approve`, `/api/runs/${USER}/task-1%2F..%2F..%2FREADME.md/approve`, `/api/runs/${USER}/1/approve`]) {
    const r = await c.post(p, {});
    assert.ok([400, 403, 404].includes(r.status), `${p} → ${r.status}`);
  }
  assert.equal(fs.readFileSync(path.join(root, 'sgb-orchestrator/tasks', USER, 'README.md'), 'utf8'), 'mine');
  for (const p of ['/api/write', `/api/runs/${USER}/task-1/file`, '/api/files']) {
    assert.equal((await c.post(p, { path: 'x', content: 'y' })).status, 404, p);
  }
  // a symlinked workflows folder pointing elsewhere can't be written through
  const outside = fs.mkdtempSync(path.join(path.dirname(root), 'sgb-out-'));
  fs.symlinkSync(outside, path.join(root, 'sgb-orchestrator', 'workflows'));
  assert.equal((await c.post('/api/workflows/evil', { workflow: SMALL })).status, 403);
  assert.deepEqual(fs.readdirSync(outside), []);
});

/**
 * Two identical repos at the same point; decide with the CLI on one and the API on the other;
 * compare every file.
 * @param {(root: string) => void} setup @param {string[]} cli @param {string} action @param {any} [body]
 */
async function sameAsCli(setup, cli, action, body) {
  const a = makeRepo();
  const b = makeRepo();
  setup(a);
  setup(b);
  const r = sgb(a, cli);
  assert.equal(r.status, 0, r.stderr);
  const { c } = await boot(b);
  const res = await c.post(`/api/runs/${USER}/task-1/${action}`, body);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(snapshot(path.join(b, 'sgb-orchestrator')), snapshot(path.join(a, 'sgb-orchestrator')));
  const decision = (/** @type {string} */ r) => {
    const f = path.join(taskPath(r, 1), 'raw', 'decision.json');
    return fs.existsSync(f) ? (({ node, outcome, note }) => ({ node, outcome, note }))(JSON.parse(fs.readFileSync(f, 'utf8'))) : null;
  };
  assert.deepEqual(decision(b), decision(a));
  assert.ok(decision(a), 'a decision was recorded');
  assert.deepEqual(res.data.lines, r.stdout.trim().split('\n').filter((l) => !l.startsWith('Continue with:')));
}

/** @param {object} state @param {Record<string, string>} [files] */
const at = (state, files = {}) => (/** @type {string} */ root) => {
  sgb(root, ['new', 'Widgets']);
  const dir = taskPath(root, 1);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), `${JSON.stringify({ workflow: 'default', ...state })}\n`);
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text);
};

test('run decisions write exactly what the CLI writes', async (t) => {
  const review = { node: 'human_review', waiting_on: 'review', waiting_kind: 'gate' };
  await t.test('approve your review', () => sameAsCli(at(review), ['approve', '1'], 'approve'));
  await t.test('changes at your review', () => sameAsCli(at(review), ['changes', '1', 'Save stays enabled'], 'changes', { note: 'Save stays enabled' }));
  await t.test('qa issue', () => sameAsCli(at(review), ['qa', 'task-1', 'Broken'], 'changes', { note: '[qa] Broken' }));
  await t.test('approve the spec gate', () => sameAsCli(at({ node: 'spec_review', waiting_on: 'input', waiting_kind: 'gate' }), ['approve', '1'], 'approve'));
  await t.test('a gate\'s own choice', () => sameAsCli((root) => {
    const wf = {
      start: 'ask',
      nodes: [{ id: 'ask', type: 'gate', title: 'Ship it?', choices: { ship: 'Ship it' } }, { id: 'end', type: 'end' }],
      edges: [{ from: 'ask', to: 'end', on: 'ship' }, { from: 'ask', to: 'end', on: 'approved' }],
    };
    fs.mkdirSync(path.join(root, 'sgb-orchestrator', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(root, 'sgb-orchestrator', 'workflows', 'choosy.json'), JSON.stringify(wf));
    at({ workflow: 'choosy', node: 'ask', waiting_on: 'Ship it?', waiting_kind: 'gate' })(root);
  }, ['choose', '1', 'ship', 'all good'], 'choose', { choice: 'ship', note: 'all good' }));
  await t.test('continue a stuck step', () => sameAsCli(at({ node: 'build', waiting_on: 'blocked', waiting_kind: 'stuck', waiting_outcome: 'fail' }), ['approve', '1'], 'approve'));
  await t.test('run a stuck step again', () => sameAsCli(at({ node: 'build', waiting_on: 'blocked', waiting_kind: 'stuck', waiting_outcome: 'fail' }), ['changes', '1', 'use the v2 API'], 'changes', { note: 'use the v2 API' }));
});

test('run decisions: errors carry the CLI message; notes stay one list item', async () => {
  const root = makeRepo();
  at({ node: 'build', waiting_on: null })(root);
  const { c } = await boot(root);
  const r = await c.post(`/api/runs/${USER}/task-1/approve`);
  assert.equal(r.status, 409);
  assert.equal(`sgb: ${r.data.error}\n`, sgb(root, ['approve', '1']).stderr);

  const root2 = makeRepo();
  at({ node: 'human_review', waiting_on: 'review', waiting_kind: 'gate' })(root2);
  const { c: c2 } = await boot(root2);
  await c2.post(`/api/runs/${USER}/task-1/changes`, { note: 'Line one\n## Task 99: injected\n- [ ] x' });
  const tasks = fs.readFileSync(tasksMd(root2), 'utf8');
  assert.match(tasks, /- \[ \] Line one ## Task 99: injected - \[ \] x\n$/);
  assert.doesNotMatch(tasks, /^## Task 99/m);
});

test('runs API: list with title, workflow and step, filter by workflow, detail with the task', async () => {
  const { c, root } = await boot();
  sgb(root, ['new', 'One']);
  await c.post('/api/workflows/quick', { workflow: SMALL });
  sgb(root, ['new', 'Two', '--workflow', 'quick']);
  let r = await c.get('/api/runs');
  assert.deepEqual(r.data.runs.map((/** @type {any} */ x) => [x.task, x.title, x.workflow, x.node]), [['task-2', 'Two', 'quick', null], ['task-1', 'One', 'default', null]]);
  r = await c.get('/api/runs?workflow=quick');
  assert.deepEqual(r.data.runs.map((/** @type {any} */ x) => x.task), ['task-2']);
  r = await c.get(`/api/runs/${USER}/task-1`);
  assert.equal(r.data.node, 'triage');
  assert.equal(r.data.waiting, null);
  assert.equal(r.data.title, 'One');
  assert.match(r.data.section, /^## Task 1: One\n/);
  assert.equal(r.data.tasksFile, `sgb-orchestrator/tasks/${USER}/tasks.md`);

  // a quick-workflow run waiting at its gate, which has no changes arrow
  fs.mkdirSync(taskPath(root, 2), { recursive: true });
  fs.writeFileSync(path.join(taskPath(root, 2), 'state.json'), JSON.stringify({ workflow: 'quick', node: 'ok', waiting_on: 'Check it', waiting_kind: 'gate' }));
  r = await c.get(`/api/runs/${USER}/task-2`);
  assert.deepEqual([r.data.waiting, r.data.canChange, r.data.reason], ['gate', false, 'Check it']);
  assert.equal((await c.get(`/api/runs/${USER}/task-3`)).status, 404);
});

test('live updates: task and workflow file changes reach the event stream', async () => {
  for (const watch of /** @type {const} */ (['auto', 'poll'])) {
    const { d, c, root } = await boot(makeRepo(), { watch });
    sgb(root, ['new', 'Live']);
    fs.mkdirSync(taskPath(root, 1), { recursive: true });
    fs.writeFileSync(path.join(taskPath(root, 1), 'state.json'), JSON.stringify({ workflow: 'default', node: 'human_review', waiting_kind: 'gate' }));
    const res = await fetch(`${d.origin}/api/events`, { headers: { cookie: c.cookie } });
    const reader = /** @type {ReadableStreamDefaultReader<Uint8Array>} */ (res.body?.getReader());
    const dec = new TextDecoder();
    let buf = '';
    while (!buf.includes('event: hello')) buf += dec.decode((await reader.read()).value);
    if (watch === 'poll') await new Promise((r) => setTimeout(r, 1200)); // first snapshot
    sgb(root, ['approve', '1']);
    fs.appendFileSync(tasksMd(root), '- [ ] typed by hand\n');
    fs.mkdirSync(path.join(root, 'sgb-orchestrator/workflows'), { recursive: true });
    fs.writeFileSync(path.join(root, 'sgb-orchestrator/workflows/hand.json'), JSON.stringify(SMALL));
    const end = Date.now() + 6000;
    const seen = () => /tasks\/test-user\/runs\/task-1/.test(buf) && /tasks\/test-user\/tasks\.md/.test(buf) && /"workflows/.test(buf);
    while (Date.now() < end && !seen()) {
      buf += dec.decode((await reader.read()).value);
    }
    assert.match(buf, /event: change\ndata: .*tasks\/test-user\/runs\/task-1/, `${watch}: run change`);
    assert.match(buf, /event: change\ndata: .*tasks\/test-user\/tasks\.md/, `${watch}: tasks.md change`);
    assert.match(buf, /event: change\ndata: .*"workflows/, `${watch}: workflow change`);
    await reader.cancel();
  }
});

test('static files: the app is served; unknown assets 404', async () => {
  const { d, c } = await boot();
  const index = await fetch(`${d.origin}/`, { headers: { cookie: c.cookie } });
  assert.equal(index.status, 200);
  assert.match(await index.text(), /<div id="root">/);
  assert.equal((await fetch(`${d.origin}/assets/nope.js`, { headers: { cookie: c.cookie } })).status, 404);
  assert.equal((await fetch(`${d.origin}/..%2F..%2Fpackage.json`, { headers: { cookie: c.cookie } })).status, 404);
});
