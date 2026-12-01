import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startUi } from '../lib/ui.js';
import { tempDir, tempRepo } from './helpers.js';

/** @type {Awaited<ReturnType<typeof startUi>>} */
let ui;
let cookie = '';
let base = '';
const root = tempRepo();

const FLOW = {
  version: 2,
  name: 'one',
  description: 'One agent.',
  nodes: [
    { id: 'start', kind: 'start', title: 'Task' },
    { id: 'work', kind: 'agent', title: 'Work', context: 'fresh', skill: 'build', prompt: 'Do {{task}}' },
    { id: 'end', kind: 'end', title: 'Done' },
  ],
  edges: [
    { id: 'e1', from: 'start', to: 'work', on: 'next' },
    { id: 'e2', from: 'work', to: 'end', on: 'next' },
  ],
};

// the skills installed "on this machine", so the test doesn't read the real ones
const config = tempDir();
const configBefore = process.env.CLAUDE_CONFIG_DIR;

before(async () => {
  fs.mkdirSync(path.join(root, '.agents', 'skills', 'build'), { recursive: true });
  fs.writeFileSync(path.join(root, '.agents', 'skills', 'build', 'SKILL.md'), '---\ndescription: Build it\n---\n');
  fs.mkdirSync(path.join(config, 'skills', 'tidy'), { recursive: true });
  fs.writeFileSync(path.join(config, 'skills', 'tidy', 'SKILL.md'), '---\ndescription: Tidy it\n---\n');
  process.env.CLAUDE_CONFIG_DIR = config;
  ui = await startUi({ root, port: 0, token: 'secret-token' });
  base = `http://127.0.0.1:${ui.port}`;
  const res = await fetch(`${base}/?token=secret-token`, { redirect: 'manual' });
  cookie = String(res.headers.get('set-cookie')).split(';')[0];
});

after(() => {
  ui.close();
  if (configBefore === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = configBefore;
});

/**
 * Calls the API as the page would.
 *
 * @param {string} route - The path after /api/.
 * @param {unknown} [body] - A JSON body, which makes it a POST.
 * @param {Record<string, string>} [headers] - Headers to change.
 * @returns {Promise<{ status: number, data: any }>} The answer.
 */
async function call(route, body, headers = {}) {
  const res = await fetch(`${base}/api/${route}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { cookie, origin: base, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

/**
 * The status of an API request sent with another Host header, as a DNS-rebinding page would.
 *
 * @param {string} host - The Host header.
 * @returns {Promise<number | undefined>} The status.
 */
function statusWithHost(host) {
  return new Promise((resolve, reject) => {
    http.get({ port: ui.port, host: '127.0.0.1', path: '/api/flows', headers: { host, cookie } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject);
  });
}

test('the page needs the printed link, the right Host and, to change anything, its own Origin', async () => {
  assert.equal((await fetch(`${base}/?token=wrong`)).status, 401);
  assert.equal((await fetch(`${base}/api/flows`)).status, 401);
  assert.equal(await statusWithHost('evil.example'), 421);
  assert.equal((await call('flows/a', { flow: FLOW }, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await call('flows/a', { flow: FLOW }, { 'content-type': 'text/plain' })).status, 415);
});

test('the built page is served with a strict content security policy', async () => {
  const page = await fetch(`${base}/`, { headers: { cookie } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(String(page.headers.get('content-security-policy')), /script-src 'self'/);
  const script = html.match(/src="\/(assets\/[^"]+\.js)"/)?.[1];
  assert.ok(script, 'the page loads its script from /assets/');
  assert.doesNotMatch(html, /<script>|<style>|style="/, 'nothing inline');
  const asset = await fetch(`${base}/${script}`, { headers: { cookie } });
  assert.equal(asset.status, 200);
  assert.match(String(asset.headers.get('content-type')), /javascript/);
  assert.equal((await fetch(`${base}/assets/../package.json`, { headers: { cookie } })).status, 404);
});

test('a workflow is checked, saved as a draft even with errors, listed and deleted', async () => {
  const check = await call('check', { flow: FLOW });
  assert.deepEqual(check.data.check, { errors: [], warnings: [] });

  assert.equal((await call('flows/one', { flow: FLOW })).status, 200);
  assert.ok(fs.existsSync(path.join(root, '.shipwise', 'workflows', 'one.json')));
  assert.deepEqual((await call('flows')).data.flows.map((/** @type {any} */ f) => f.name), ['one']);
  assert.deepEqual((await call('flows/one')).data.flow.nodes.length, 3);

  const draft = { ...FLOW, edges: [] };
  const saved = await call('flows/one', { flow: draft });
  assert.equal(saved.status, 200);
  assert.ok(saved.data.check.errors.length > 0, 'saved, with its problems');

  assert.equal((await call('flows/..%2Fx', { flow: FLOW })).status, 400);
  assert.equal((await call('flows/one/delete', {})).status, 200);
  assert.ok(!fs.existsSync(path.join(root, '.shipwise', 'workflows', 'one.json')));
});

test('the catalog, runs and sessions answer even with nothing to show', async () => {
  const catalog = (await call('catalog')).data;
  assert.deepEqual(catalog.models, [], 'no models until the repo lists them');
  assert.ok(catalog.outputTypes.includes('text'));
  assert.deepEqual((await call('runs')).data, { runs: [], workflowRuns: [] });
  assert.deepEqual((await call('sessions')).data, { sessions: [] });
  assert.equal((await call('meta')).data.claudeProject, false);
});

test('the repo\'s skills, then installed ones, are listed for the skill picker', async () => {
  assert.deepEqual((await call('skills')).data.skills, [
    { name: 'build', description: 'Build it', source: 'repo', typedOnly: false },
    { name: 'tidy', description: 'Tidy it', source: 'personal', typedOnly: false },
  ]);
});
