/**
 * `shipwise ui`: a local page for drawing the repo's workflows, and watching their runs and the
 * repo's Claude Code sessions. Node built-ins only; the page is the built app in ui/dist/
 * (`npm run build:ui`).
 *
 * It never runs a workflow. You run them in Claude Code (`/shipwise <workflow> <task>`), and the
 * page reads the run records shipwise and Claude Code keep. The only things it writes are
 * workflows: .claude/shipwise/workflows/*.json and .claude/workflows/*.js.
 *
 * Security, since it's a local server: it listens on 127.0.0.1 (0.0.0.0 inside the Docker
 * container, whose port is published on the host's 127.0.0.1 only) and refuses other Host
 * headers. The printed link carries a random token, swapped for an HttpOnly, SameSite=Strict
 * cookie that every request needs. Requests that change anything must come from the page's own
 * origin with a JSON body.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deleteFlow, listFlows, listShipwiseRuns, readFlow, readRun, saveFlow } from './engine.js';
import { errorMessage } from './errors.js';
import {
  CONTEXT_MODES, EFFORTS, MODELS, NODE_KINDS, OUTCOMES, OUTPUT_TYPES, checkFlow,
} from './flow.js';
import { listRuns } from './runs.js';
import { listSessions } from './sessions.js';
import { pickerSkills } from './skills.js';
import {
  checkScript,
  isWorkflowFile,
  listWorkflows,
  outline,
  readWorkflow,
  saveWorkflow,
} from './workflows.js';

const UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'dist');
export const DEFAULT_PORT = 4317;
const MAX_BODY = 512 * 1024;

/**
 * The content types of the files the page is made of: nothing else is served.
 *
 * @type {Record<string, string>}
 */
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "connect-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

/**
 * How to start the server.
 *
 * @typedef {object} UiOptions
 * @property {string} root - The repo root, as this process sees it.
 * @property {number} [port] - The port; 0 picks a free one.
 * @property {string} [host] - The address to listen on.
 * @property {string} [token] - The sign-in token; a random one when not given.
 * @property {string} [version] - The shipwise version, shown on the page.
 * @property {string} [projectDir] - The repo's folder in Claude Code's projects folder, where
 *   its runs are; none means no runs are shown.
 */

/**
 * The running server.
 *
 * @typedef {object} Ui
 * @property {http.Server} server - The server.
 * @property {number} port - The port it listens on.
 * @property {string} url - The sign-in link to open.
 * @property {() => Promise<void>} close - Stops it.
 */

/**
 * An error that carries the HTTP status to answer with.
 */
class HttpError extends Error {
  /**
   * Makes the error.
   *
   * @param {number} status - The HTTP status.
   * @param {string} message - What went wrong.
   */
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Starts the server.
 *
 * @param {UiOptions} opts - How to start it.
 * @returns {Promise<Ui>} The running server.
 */
export async function startUi(opts) {
  const { root } = opts;
  const host = opts.host ?? '127.0.0.1';
  const token = opts.token || crypto.randomBytes(24).toString('base64url');
  const session = crypto.randomBytes(32).toString('base64url');
  /** @type {Set<string>} */
  const allowedHosts = new Set();
  let cookie = 'shipwise_ui';

  /**
   * Answers one request.
   *
   * @param {http.IncomingMessage} req - The request.
   * @param {http.ServerResponse} res - The response.
   */
  async function handle(req, res) {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    const hostHeader = String(req.headers.host ?? '').toLowerCase();
    if (!allowedHosts.has(hostHeader)) {
      sendJson(res, 421, { error: 'unexpected Host header' });
      return;
    }

    const url = new URL(req.url ?? '/', `http://${hostHeader}`);
    const method = req.method ?? 'GET';

    // the printed link, /?token=…, signs the browser in with a cookie, then drops the token
    const offered = url.searchParams.get('token');
    if (method === 'GET' && url.pathname === '/' && offered !== null) {
      if (!safeEqual(offered, token)) {
        sendText(res, 401, 'That link is not valid. Use the one `shipwise ui` printed.');
        return;
      }
      res.writeHead(302, {
        'Set-Cookie': `${cookie}=${session}; HttpOnly; SameSite=Strict; Path=/`,
        Location: '/',
      });
      res.end();
      return;
    }

    const cookies = parseCookies(String(req.headers.cookie ?? ''));
    if (!safeEqual(cookies[cookie] ?? '', session)) {
      sendText(res, 401, 'Not signed in: open the link `shipwise ui` printed.');
      return;
    }

    if (!url.pathname.startsWith('/api/')) {
      sendStatic(res, url.pathname);
      return;
    }

    const changes = method !== 'GET';
    if (changes) {
      const origin = String(req.headers.origin ?? '').toLowerCase();
      if (!origin.startsWith('http://') || !allowedHosts.has(origin.slice('http://'.length))) {
        sendJson(res, 403, { error: 'bad or missing Origin' });
        return;
      }
      if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
        sendJson(res, 415, { error: 'send JSON' });
        return;
      }
    }

    try {
      const body = changes ? await readJsonBody(req) : undefined;
      const parts = url.pathname.slice('/api/'.length).split('/').filter(Boolean);
      sendJson(res, 200, api(method, parts.map(decodeURIComponent), body));
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 400;
      sendJson(res, status, { error: errorMessage(err) });
    }
  }

  /**
   * The API: what the page reads, and the only things it can change.
   *
   * @param {string} method - The HTTP method.
   * @param {string[]} parts - The path after /api/, split on "/".
   * @param {any} body - The parsed JSON body, for requests that change something.
   * @returns {unknown} The answer, as JSON.
   */
  function api(method, parts, body) {
    const [what, name, action] = parts;
    if (parts.length > 3) throw new HttpError(404, 'not found');
    const shape = [what, name && ':name', action].filter(Boolean).join('/');
    const route = `${method} ${shape}`;

    switch (route) {
      case 'GET meta':
        return {
          repo: path.basename(root),
          root,
          version: opts.version ?? '',
          claudeProject: Boolean(opts.projectDir && fs.existsSync(opts.projectDir)),
        };
      case 'GET catalog':
        return {
          kinds: NODE_KINDS,
          outcomes: OUTCOMES,
          contexts: CONTEXT_MODES,
          outputTypes: Object.keys(OUTPUT_TYPES),
          efforts: EFFORTS,
          models: MODELS,
        };
      case 'GET skills':
        return { skills: pickerSkills(root) };
      case 'GET flows':
        return { flows: listFlows(root), scripts: listWorkflows(root) };
      case 'GET flows/:name': {
        const flow = readFlow(root, String(name));
        return { flow, check: checkFlow(flow) };
      }
      case 'POST flows/:name':
        return { check: saveFlow(root, String(name), body?.flow) };
      case 'POST flows/:name/delete':
        deleteFlow(root, String(name));
        return { ok: true };
      case 'POST check':
        return { check: checkFlow(body?.flow) };
      case 'GET scripts/:name':
        return readWorkflow(root, workflowFile(name));
      case 'POST scripts/:name':
        return saveWorkflow(root, workflowFile(name), String(body?.code ?? ''));
      case 'POST check-script': {
        const code = String(body?.code ?? '');
        return { check: checkScript(code), outline: outline(code) };
      }
      case 'GET runs':
        return {
          runs: listShipwiseRuns(root).map(runSummary),
          workflowRuns: opts.projectDir ? listRuns(opts.projectDir) : [],
        };
      case 'GET runs/:name':
        return { run: readRun(root, String(name)) };
      case 'GET sessions':
        return { sessions: opts.projectDir ? listSessions(opts.projectDir) : [] };
      default:
        throw new HttpError(404, 'not found');
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => sendJson(res, 500, { error: errorMessage(err) }));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? DEFAULT_PORT, host, () => resolve(undefined));
  });

  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  allowedHosts.add(`127.0.0.1:${port}`);
  allowedHosts.add(`localhost:${port}`);
  // a cookie per port, so two repos' pages on one machine don't sign each other out
  cookie = `shipwise_ui_${port}`;

  return {
    server,
    port,
    url: `http://127.0.0.1:${port}/?token=${token}`,
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

/**
 * A run, without the parts only its own page needs.
 *
 * @param {import('./engine.js').Run} run - The run.
 * @returns {object} Its id, workflow, task, status, where it is, its session and times.
 */
function runSummary(run) {
  return {
    id: run.id,
    flow: run.flow,
    task: run.task,
    status: run.status,
    current: run.current,
    currentTitle: run.snapshot.nodes.find((node) => node.id === run.current)?.title ?? '',
    message: run.message,
    session: run.session,
    started: run.started,
    updated: run.updated,
    steps: run.steps.length,
  };
}

/**
 * A workflow file name from the URL, or a 400 when it isn't one.
 *
 * @param {string | undefined} name - The name in the URL.
 * @returns {string} The file name.
 */
function workflowFile(name) {
  if (!isWorkflowFile(name)) {
    throw new HttpError(400, 'a workflow file is lowercase letters, digits, "-" and "_", ending .js');
  }
  return name;
}

// ---------------------------------------------------------------------------------------------
// HTTP helpers

/**
 * Sends one of the page's files: the app's index.html for /, else a built asset, or a 404.
 *
 * @param {http.ServerResponse} res - The response.
 * @param {string} pathname - The URL path.
 */
function sendStatic(res, pathname) {
  const file = pathname === '/' ? 'index.html' : pathname.match(/^\/assets\/([\w.-]+)$/)?.[0]?.slice(1);
  const type = file ? CONTENT_TYPES[path.extname(file)] : undefined;
  const full = file ? path.join(UI_DIR, file) : '';
  if (!file || !type || !fs.existsSync(full)) {
    sendText(res, 404, file === 'index.html' ? 'The page isn\'t built: run npm run build:ui.' : 'not found');
    return;
  }

  // built assets carry a content hash in their names, so they can be cached for good
  const cache = file.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-store';
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache });
  res.end(fs.readFileSync(full));
}

/**
 * Sends JSON.
 *
 * @param {http.ServerResponse} res - The response.
 * @param {number} status - The HTTP status.
 * @param {unknown} value - What to send.
 */
function sendJson(res, status, value) {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

/**
 * Sends plain text.
 *
 * @param {http.ServerResponse} res - The response.
 * @param {number} status - The HTTP status.
 * @param {string} text - What to send.
 */
function sendText(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

/**
 * Reads a request's JSON body, up to MAX_BODY bytes.
 *
 * @param {http.IncomingMessage} req - The request.
 * @returns {Promise<any>} The parsed body.
 */
async function readJsonBody(req) {
  /** @type {Buffer[]} */
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'the request is too large');
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
  } catch {
    throw new HttpError(400, 'the body isn\'t valid JSON');
  }
}

/**
 * The cookies in a Cookie header.
 *
 * @param {string} header - The header.
 * @returns {Record<string, string>} Each cookie's value by name.
 */
function parseCookies(header) {
  /** @type {Record<string, string>} */
  const cookies = {};
  for (const pair of header.split(';')) {
    const at = pair.indexOf('=');
    if (at > 0) cookies[pair.slice(0, at).trim()] = pair.slice(at + 1).trim();
  }

  return cookies;
}

/**
 * Compares two secrets in constant time.
 *
 * @param {string} given - What the request offered.
 * @param {string} expected - The secret.
 * @returns {boolean} True when they match.
 */
function safeEqual(given, expected) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);

  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
