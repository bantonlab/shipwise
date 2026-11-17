// @ts-check
/**
 * sgb dashboard server: the workflow editor and active runs. Node built-ins only.
 *
 *   Workflow Setup  read and save sgb-orchestrator/workflows/<name>.json (+ .layout.json)
 *   Active Runs     tasks and where each is in its workflow; approve or request changes at
 *                   the step a run waits on
 *
 * Files are the source of truth. The server reads them on every request, writes only through
 * the engine/ modules (workflows/ and tasks/ only), and pushes file changes to the browser over server-sent
 * events. Runs are started with `sgb run` in a terminal; they wait at gates, so a decision made
 * here lets the waiting run carry on.
 *
 * Security (local only): binds to 127.0.0.1 (or 0.0.0.0 inside the Docker container, whose port
 * is published to the host's 127.0.0.1 only); checks the Host header; a random token in the URL
 * is exchanged for an HttpOnly, SameSite=Strict cookie that every request needs; mutating
 * requests need a matching Origin and a JSON body.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { approve, choose, requestChanges, taskPosition } from '../engine/gates.js';
import { DIR, PKG, SgbError, listTaskDirs, listUsers, resolveTask, taskRelFor } from '../engine/paths.js';
import { readLock } from '../engine/runlock.js';
import { lastActivity, listTasks, readTrail, taskCost } from '../engine/state.js';
import { findTask, sectionResult } from '../engine/tasks.js';
import { STEP_TYPES, deleteWorkflow, endOutcomes, listSkills, listWorkflows, loadWorkflow, saveWorkflow, validateWorkflow } from '../engine/workflow.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PORT = 4317;
const MAX_BODY = 256 * 1024;
const MAX_NOTE = 4000;

const TYPES = /** @type {Record<string, string>} */ ({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
});

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

/**
 * @typedef {{
 *   root: string, user: string, port?: number, host?: string, distDir?: string,
 *   token?: string, watch?: 'auto' | 'poll', log?: (msg: string) => void
 * }} ServerOptions
 */

/** @param {ServerOptions} opts */
export async function startServer(opts) {
  const { root, user } = opts;
  const host = opts.host ?? '127.0.0.1';
  const distDir = opts.distDir ?? path.join(HERE, 'dist');
  const token = opts.token || crypto.randomBytes(24).toString('base64url');
  const session = crypto.randomBytes(32).toString('base64url');
  const log = opts.log ?? (() => {});

  /** @type {Set<http.ServerResponse>} */
  const clients = new Set();
  let port = 0;
  /** @type {Set<string>} */
  const allowedHosts = new Set();
  const cookieName = () => `sgb_${port}`;

  /** @param {string} event @param {unknown} data */
  const broadcast = (event, data) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of clients) c.write(msg);
  };
  const watcher = watchFolder(path.join(root, DIR), opts.watch ?? 'auto', (keys) => broadcast('change', { paths: keys }));
  const heartbeat = setInterval(() => {
    for (const c of clients) c.write(': ping\n\n');
  }, 25000);

  // ── runs ──────────────────────────────────────────────────────────────────
  /** @param {string} u @param {string} t */
  const taskFor = (u, t) => {
    const task = resolveTask(root, taskRelFor(u, t));
    if (!fs.existsSync(task.abs) && !findTask(root, u, task.number)) throw new SgbError(`no task ${u}/${t}`, 404);
    return task;
  };

  /** @param {import('../engine/paths.js').Task} task @param {string} u */
  const runDetail = (task, u) => {
    const pos = taskPosition(task);
    const trail = readTrail(task.abs);
    const step = pos.step;
    const found = findTask(root, u, task.number);
    // a gate can show one file from the run folder (e.g. suggestions.md), checked like any task path
    let gate = null;
    if (pos.waiting === 'gate' && step?.file) {
      const f = path.join(task.abs, step.file);
      gate = { file: step.file, text: path.relative(task.abs, f).startsWith('..') || !fs.existsSync(f) ? null : fs.readFileSync(f, 'utf8') };
    }
    return {
      user: u,
      task: task.name,
      number: task.number,
      title: found?.title ?? '',
      tasksFile: found?.rel ?? null,
      section: found?.text ?? null,
      rel: task.rel,
      workflow: pos.workflowName,
      node: pos.nodeId,
      // finished runs remove their folder; the task's Result line remains
      done: step?.type === 'end' || (!pos.state && !!sectionResult(found?.text ?? '')),
      result: sectionResult(found?.text ?? ''),
      flags: pos.state?.flags ?? {},
      feedback: pos.state?.feedback ?? null,
      waiting: pos.waiting,
      reason: pos.reason ?? (pos.waiting === 'gate' ? step?.message ?? 'Check the work so far and approve it, or request changes.' : null),
      canChange: pos.canChange,
      choices: pos.waiting === 'gate' ? pos.step?.choices ?? {} : {},
      gate,
      inputs: pos.state?.inputs ?? {},
      // the Workflow steps this run is inside, outermost first
      within: (pos.state?.stack ?? []).map((/** @type {{ workflow: string, step: string }} */ f) => f),
      running: readLock(task.abs),
      visited: trail.visited,
      taken: trail.taken,
      skipped: trail.skipped,
      log: trail.log,
      // only when billed per token: on a subscription, claude's cost is just an API-price estimate
      cost: pos.state?.api_billing ? taskCost(task.abs) : null,
      lastActivity: lastActivity(task.abs),
    };
  };

  /** @param {unknown} v @param {string} what */
  const note = (v, what) => {
    if (typeof v !== 'string' || !v.trim()) throw new SgbError(`give ${what}`, 400);
    if (v.length > MAX_NOTE) throw new SgbError(`${what} is too long (max ${MAX_NOTE} characters)`, 400);
    // one markdown list item: a newline would end it and could inject a task heading
    return v.replace(/\s*\n\s*/g, ' ').trim();
  };

  // ── API ───────────────────────────────────────────────────────────────────
  /** @param {string} method @param {string[]} parts @param {URL} url @param {any} body */
  const api = (method, parts, url, body) => {
    const [a, b, c, d] = parts;
    if (method === 'GET' && a === 'meta' && !b) return { user, repo: path.basename(root), version: readVersion() };
    if (method === 'GET' && a === 'catalog' && !b) {
      return {
        stepTypes: Object.fromEntries(Object.entries(STEP_TYPES).map(([k, v]) => [k, { label: v.label, outcomes: v.outcomes }])),
        skills: listSkills(root),
        // what each workflow's End steps finish with: the outcomes of a Workflow step that runs it
        workflowEnds: Object.fromEntries(listWorkflows(root).flatMap((name) => {
          try {
            return [[name, endOutcomes(loadWorkflow(root, name).workflow)]];
          } catch {
            return [];
          }
        })),
      };
    }

    if (a === 'workflows') {
      if (method === 'GET' && !b) {
        return {
          workflows: listWorkflows(root).map((name) => {
            const w = loadWorkflow(root, name);
            return { name, builtin: w.builtin, steps: w.workflow.nodes.length, description: w.workflow.description ?? '' };
          }),
        };
      }
      if (method === 'POST' && b === 'check' && !c) return validateWorkflow(body?.workflow, { skills: listSkills(root), root });
      if (!b) throw new SgbError('not found', 404);
      if (method === 'GET' && !c) {
        const w = loadWorkflow(root, b);
        return { ...w, check: validateWorkflow(w.workflow, { skills: listSkills(root), root }) };
      }
      if (method === 'POST' && !c) {
        const r = saveWorkflow(root, b, body?.workflow, body?.layout ?? {});
        broadcast('change', { paths: [`workflows/${b}`] });
        return { ok: true, file: r.file, check: validateWorkflow(body.workflow, { skills: listSkills(root), root }) };
      }
      if (method === 'POST' && c === 'delete' && !d) {
        deleteWorkflow(root, b);
        return { ok: true };
      }
      throw new SgbError('not found', 404);
    }

    if (a === 'runs') {
      if (method === 'GET' && !b) {
        const all = url.searchParams.get('all') === '1';
        const only = url.searchParams.get('workflow');
        const tasks = listTasks(root, all ? { all: true } : { user })
          .filter((t) => !only || t.workflow === only)
          .map((t) => ({ ...t, done: t.stage === 'done' || isDone(root, t.rel) }));
        return { user, all, runs: tasks };
      }
      if (!b || !c) throw new SgbError('not found', 404);
      const task = taskFor(b, c);
      if (method === 'GET' && !d) return runDetail(task, b);
      if (method !== 'POST') throw new SgbError('method not allowed', 405);
      /** @param {{ lines: string[] }} r */
      const done = (r) => ({ ok: true, lines: r.lines, run: runDetail(task, b) });
      if (d === 'approve') return done(approve(task));
      if (d === 'changes') return done(requestChanges(task, note(body?.note, 'a note describing the change')));
      if (d === 'choose') {
        if (typeof body?.choice !== 'string') throw new SgbError('give the choice', 400);
        return done(choose(task, body.choice, body.note ? note(body.note, 'the note') : undefined));
      }
      throw new SgbError('not found', 404);
    }
    throw new SgbError('not found', 404);
  };

  // ── HTTP ──────────────────────────────────────────────────────────────────
  /** @param {http.IncomingMessage} req */
  const authenticated = (req) => safeEqual(parseCookies(req.headers.cookie ?? '')[cookieName()] ?? '', session);

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
  const handle = async (req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    const method = req.method ?? 'GET';
    if (!allowedHosts.has(String(req.headers.host ?? '').toLowerCase())) return send(res, 421, { error: 'unexpected Host header' });
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`);

    // token exchange: /?token=… (the link the CLI prints) → cookie, then a clean URL
    const offered = url.searchParams.get('token');
    if (method === 'GET' && offered !== null && (url.pathname === '/' || url.pathname === '/auth')) {
      if (!safeEqual(offered, token)) return sendHtml(res, 401, signInPage('That sign-in link is not valid for this dashboard. Use the link sgb dashboard printed.'));
      res.setHeader('Set-Cookie', `${cookieName()}=${session}; HttpOnly; SameSite=Strict; Path=/`);
      res.setHeader('Cache-Control', 'no-store');
      res.writeHead(302, { Location: '/' });
      return res.end();
    }
    if (!authenticated(req)) {
      if (url.pathname.startsWith('/api/')) return send(res, 401, { error: 'not signed in: open the link sgb dashboard printed' });
      return sendHtml(res, 401, signInPage('Open the link printed by sgb dashboard in your terminal to sign in.'));
    }

    if (url.pathname.startsWith('/api/')) {
      const mutating = method !== 'GET' && method !== 'HEAD';
      if (mutating) {
        const origin = String(req.headers.origin ?? '');
        if (!origin.startsWith('http://') || !allowedHosts.has(origin.slice('http://'.length))) return send(res, 403, { error: 'bad or missing Origin' });
        if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(res, 415, { error: 'send JSON' });
      }
      const parts = url.pathname.slice(5).split('/').filter(Boolean).map((p) => decodeURIComponent(p));
      if (method === 'GET' && parts.length === 1 && parts[0] === 'events') return openStream(req, res);
      try {
        const body = mutating ? await readBody(req) : undefined;
        return send(res, 200, api(method, parts, url, body));
      } catch (e) {
        if (e instanceof SgbError) return send(res, e.status, { error: e.message });
        log(`error: ${/** @type {Error} */ (e).stack}`);
        return send(res, 500, { error: /** @type {Error} */ (e).message });
      }
    }
    if (method !== 'GET' && method !== 'HEAD') return send(res, 405, { error: 'method not allowed' });
    return serveStatic(res, distDir, url.pathname);
  };

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
  const openStream = (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`retry: 2000\nevent: hello\ndata: ${JSON.stringify({ user })}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
  };

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      log(`error: ${e.stack}`);
      if (!res.headersSent) send(res, 500, { error: 'internal error' });
    });
  });

  port = await listen(server, host, opts.port);
  for (const h of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]) allowedHosts.add(h);

  return {
    url: `http://127.0.0.1:${port}/?token=${token}`,
    origin: `http://127.0.0.1:${port}`,
    port,
    token,
    user,
    server,
    async close() {
      clearInterval(heartbeat);
      watcher.close();
      for (const c of clients) c.end();
      clients.clear();
      await new Promise((r) => server.close(() => r(undefined)));
      server.closeAllConnections?.();
    },
  };
}

// ── helpers ─────────────────────────────────────────────────────────────────

/** Whether a task's run has reached an End step. @param {string} root @param {string} rel */
function isDone(root, rel) {
  try {
    return taskPosition(resolveTask(root, rel)).step?.type === 'end';
  } catch {
    return false;
  }
}

/** @param {http.Server} server @param {string} host @param {number | undefined} wanted */
async function listen(server, host, wanted) {
  const tries = wanted === undefined ? Array.from({ length: 10 }, (_, i) => DEFAULT_PORT + i) : [wanted];
  for (const p of tries) {
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(p, host, () => {
          server.off('error', reject);
          resolve(undefined);
        });
      });
      const addr = server.address();
      return typeof addr === 'object' && addr ? addr.port : p;
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EADDRINUSE' || p === tries.at(-1)) {
        throw new Error(/** @type {NodeJS.ErrnoException} */ (e).code === 'EADDRINUSE' ? `port ${p} is in use; pick another with --port` : /** @type {Error} */ (e).message);
      }
    }
  }
  throw new Error('no free port');
}

/**
 * Watch sgb-orchestrator/ (tasks and workflows) and report what changed, debounced. Polls when
 * asked to (file events through Docker Desktop's shared folders can be missed), or when
 * recursive fs.watch isn't available.
 * @param {string} base @param {'auto' | 'poll'} mode @param {(keys: string[]) => void} onChange
 */
function watchFolder(base, mode, onChange) {
  fs.mkdirSync(base, { recursive: true });
  /** @type {Set<string>} */
  let pending = new Set();
  /** @type {NodeJS.Timeout | null} */
  let timer = null;
  /** @param {string} rel */
  const touch = (rel) => {
    const parts = rel.split(path.sep);
    if (parts[0] === 'local') return;
    // tasks/<user>/runs/task-<N> for a run's files, tasks/<user>/<file or folder> for the rest
    pending.add(parts[0] === 'tasks' ? parts.slice(0, parts[2] === 'runs' ? 4 : 3).join('/') : parts.slice(0, 2).join('/'));
    timer ??= setTimeout(() => {
      const keys = [...pending].filter(Boolean);
      pending = new Set();
      timer = null;
      onChange(keys);
    }, 120);
  };
  try {
    if (mode === 'poll') throw new Error('polling requested');
    const w = fs.watch(base, { recursive: true }, (_ev, filename) => touch(String(filename ?? '')));
    w.on('error', () => {});
    return { close: () => { w.close(); if (timer) clearTimeout(timer); } };
  } catch {
    /** @type {Map<string, number>} */
    const seen = new Map();
    const scan = () => {
      /** @type {[string, string][]} */
      const dirs = [[path.join('workflows', 'x'), path.join(base, 'workflows')]];
      for (const t of listTaskDirs(path.dirname(base), { all: true })) dirs.push([path.relative(base, t.abs), t.abs]);
      // tasks.md, archive/ and specs/ (lastActivity walks runs/ too, which only costs a little)
      for (const u of listUsers(path.dirname(base), { all: true })) dirs.push([path.join('tasks', u, 'tasks.md'), path.join(base, 'tasks', u)]);
      for (const [key, dir] of dirs) {
        // listing the folder also refreshes Docker Desktop's cached view of it
        const m = fs.existsSync(dir) ? lastActivity(dir) : 0;
        if (seen.has(key) && seen.get(key) !== m) touch(key);
        seen.set(key, m);
      }
    };
    scan();
    const poll = setInterval(scan, 1000);
    return { close: () => { clearInterval(poll); if (timer) clearTimeout(timer); } };
  }
}

/** @param {http.ServerResponse} res @param {string} distDir @param {string} pathname */
function serveStatic(res, distDir, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const abs = path.resolve(distDir, rel);
  const inside = path.relative(distDir, abs);
  let file = abs;
  if (inside.startsWith('..') || path.isAbsolute(inside) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    if (rel.startsWith('assets/') || path.extname(rel)) return send(res, 404, { error: 'not found' });
    file = path.join(distDir, 'index.html');
  }
  if (!fs.existsSync(file)) {
    return sendHtml(res, 500, signInPage('The dashboard UI is not built. In the sgb-orchestrator checkout run: npm run build:ui'));
  }
  const immutable = file.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-store',
  });
  fs.createReadStream(file).pipe(res);
}

/** @param {http.ServerResponse} res @param {number} status @param {unknown} data */
function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

/** @param {http.ServerResponse} res @param {number} status @param {string} html */
function sendHtml(res, status, html) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
}

/** @param {string} msg */
function signInPage(msg) {
  const esc = msg.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>sgb dashboard</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 16px;color:#1d2433;background:#f6f7f9}@media(prefers-color-scheme:dark){body{color:#e6e9ef;background:#12151b}}</style>
<h1 style="font-size:20px">sgb dashboard</h1><p>${esc}</p>`;
}

/** @param {http.IncomingMessage} req @returns {Promise<any>} */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    /** @type {Buffer[]} */
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new SgbError('request body too large', 413));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new SgbError('invalid JSON', 400));
      }
    });
    req.on('error', reject);
  });
}

/** @param {string} header */
function parseCookies(header) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/** @param {string} a @param {string} b */
function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function readVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8')).version;
  } catch {
    return '';
  }
}
