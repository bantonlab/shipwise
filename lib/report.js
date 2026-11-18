// Renders the shipwise report: runs in progress, how accurate the self-scores and reviews are, and
// how quality moves over time. One self-contained HTML file with no external requests.
import { WINDOW, accuracy, dimensionStats, lastRubricEdit, overall, skillStats } from './runs.js';

/** @typedef {import('./runs.js').Run} Run @typedef {import('./runs.js').Score} Score @typedef {import('./runs.js').Dimension} Dimension @typedef {import('./skills.js').Skill} Skill */

const STATUS = /** @type {Record<string, { label: string, you: boolean }>} */ ({
  running: { label: 'Running', you: false },
  waiting: { label: 'Needs your answer', you: true },
  review: { label: 'Ready for you to test', you: true },
});

const SERIES = [
  { key: 'user', label: 'You', color: 'var(--series-1)' },
  { key: 'ai', label: 'Self-score', color: 'var(--series-2)' },
];

/** @param {{ repo: string, runs: Run[], scores: Score[], rubric: Dimension[], skills?: Skill[], generated: Date }} data */
export function renderReport({ repo, runs, scores, rubric, skills = [], generated }) {
  const recent = [...scores].reverse().slice(0, 20);
  const chartable = scores.filter((s) => overall(s, 'user') !== null || overall(s, 'ai') !== null);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>shipwise report</title>
<style>${CSS}</style>
</head>
<body>
<main>
<header>
  <h1>shipwise report</h1>
  <p class="muted">${esc(repo)} · generated ${esc(generated.toISOString().slice(0, 16).replace('T', ' '))} UTC · rerun <code>shipwise report</code> to refresh</p>
</header>

<section>
  <h2>In progress</h2>
  ${runs.length ? runsTable(runs) : '<p class="muted">No runs in progress. Start one with <code>/shipwise</code> in Claude Code.</p>'}
</section>

<section>
  <h2>Accuracy</h2>
  ${scores.length ? tiles(scores) : '<p class="muted">No retros yet. Each <code>/shipwise-retro</code> records your scores next to the self-score, and which defects the reviews caught or missed.</p>'}
</section>

<section>
  <h2>Quality over time</h2>
  ${chartable.length >= 2 ? chart(chartable) : `<p class="muted">${chartable.length ? 'One scored retro so far. The chart appears after the second.' : 'Appears after two scored retros.'}</p>`}
</section>

<section>
  <h2>Rubric</h2>
  <p class="muted">Each dimension of <code>shipwise/rubric.md</code> over its last ${WINDOW} scored retros. "Gap" is how far the self-score is from yours on average; /shipwise-retro sharpens a dimension's anchors when the gap is 2 or more, or when it leans the same way three times running.${lastRubricEdit(scores) ? ` Last rubric edit: ${esc(lastRubricEdit(scores))}.` : ''}</p>
  ${rubric.length ? rubricTable(scores, rubric) : '<p class="muted">No rubric found. <code>shipwise init</code> adds one.</p>'}
</section>

<section>
  <h2>Review skills</h2>
  <p class="muted">Totals across all retros. Precision is the share of findings that held up; recall is the share of real defects the skill caught, counting the ones you or the scorer found later as missed. The skills at the top are the ones to improve. Skills from gstack, pstack or any pack are scored the same way as the repo's own, whether used as they are or overridden here, so you can compare them on your code.</p>
  ${scores.length ? skillsTable(scores, skills) : '<p class="muted">Appears after the first retro.</p>'}
</section>

<section>
  <h2>Recent retros</h2>
  ${recent.length ? retrosTable(recent, rubric) : '<p class="muted">None yet.</p>'}
</section>
</main>
${chartable.length >= 2 ? `<script type="application/json" id="data">${json({ rows: chartData(chartable), series: SERIES.map(({ key, label }, i) => ({ key, label, color: `--series-${i + 1}` })) })}</script><script>${HOVER_JS}</script>` : ''}
</body>
</html>
`;
}

/** @param {Run[]} runs */
function runsTable(runs) {
  const rows = runs.map((r) => {
    const s = STATUS[r.status ?? ''] ?? { label: r.status ?? 'unknown', you: false };
    return `<tr${s.you ? ' class="you"' : ''}>
      <td>Task ${esc(r.task)}<div class="muted">${esc(r.title ?? '')}</div></td>
      <td>${esc(r.user)}</td>
      <td>${s.you ? '<strong>' : ''}${esc(s.label)}${s.you ? '</strong>' : ''}</td>
      <td>${esc(r.stage ?? '')}</td>
      <td>${esc(r.note ?? '')}</td>
      <td class="nowrap">${esc(ago(r.updated))}</td>
    </tr>`;
  }).join('');
  return `<div class="scroll"><table>
    <thead><tr><th>Task</th><th>Who</th><th>Status</th><th>Stage</th><th>Note</th><th>Updated</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

/** @param {Score[]} scores */
function tiles(scores) {
  const a = accuracy(scores);
  const pct = (/** @type {number | null} */ v) => (v === null ? '–' : `${Math.round(v * 100)}%`);
  const tile = (/** @type {string} */ label, /** @type {string} */ value, /** @type {string} */ sub) => `<div class="tile"><div class="tile-label">${label}</div><div class="tile-value">${value}</div><div class="muted">${sub}</div></div>`;
  return `<div class="tiles">
    ${tile('Self-score gap', a.gap === null ? '–' : `${fmt(a.gap)} pts`, 'mean distance from your score, per dimension. Lower is better.')}
    ${tile('Review precision', pct(a.precision), 'of review findings held up (weren’t rejected)')}
    ${tile('Review recall', pct(a.recall), 'of real defects the reviews caught before you or the scorer did')}
    ${tile('First-pass yield', pct(a.yield), 'of tasks where you found no defect')}
    ${tile('Escapes per task', a.escapes === null ? '–' : fmt(a.escapes), 'defects that reached you. Lower is better.')}
  </div>
  <p class="muted">Over the last ${a.retros} retro${a.retros === 1 ? '' : 's'}.</p>`;
}

/** @param {Score[]} scores */
function chartData(scores) {
  return scores.map((s) => ({ date: s.date, task: s.task ?? null, title: s.title ?? '', user: round(overall(s, 'user')), ai: round(overall(s, 'ai')) }));
}

// chart geometry, in viewBox units
const W = 640;
const H = 220;
const PAD = { top: 12, right: 84, bottom: 28, left: 28 };

/** Overall score per retro, yours and the self-score, on one 1–5 axis. @param {Score[]} scores */
function chart(scores) {
  const rows = chartData(scores);
  const n = rows.length;
  const x = (/** @type {number} */ i) => PAD.left + (i * (W - PAD.left - PAD.right)) / (n - 1);
  const y = (/** @type {number} */ v) => PAD.top + ((5 - v) * (H - PAD.top - PAD.bottom)) / 4;
  const grid = [1, 2, 3, 4, 5].map((v) => `<line class="grid" x1="${PAD.left}" x2="${W - PAD.right}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${PAD.left - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('');
  // a date label at the first and last points, plus the middle one from three points up
  const ticks = [...new Set(n > 2 ? [0, Math.floor((n - 1) / 2), n - 1] : [0, n - 1])];
  const xLabels = ticks.map((i) => `<text class="axis" x="${x(i)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${esc(rows[i].date)}</text>`).join('');

  const marks = [];
  const labels = [];
  for (const s of SERIES) {
    const pts = rows.map((r, i) => ({ i, v: /** @type {number | null} */ (r[/** @type {'user' | 'ai'} */ (s.key)]) })).filter((p) => p.v !== null);
    if (!pts.length) continue;
    // a gap where a retro has no score on this side
    let d = '';
    pts.forEach((p, k) => {
      d += `${k && pts[k - 1].i === p.i - 1 ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(/** @type {number} */ (p.v)).toFixed(1)}`;
    });
    marks.push(`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`);
    marks.push(pts.map((p) => `<circle cx="${x(p.i).toFixed(1)}" cy="${y(/** @type {number} */ (p.v)).toFixed(1)}" r="4" fill="${s.color}" stroke="var(--surface)" stroke-width="2"/>`).join(''));
    labels.push({ y: y(/** @type {number} */ (pts[pts.length - 1].v)), text: s.label });
  }
  // direct labels at the right edge, nudged apart so equal scores don't overlap
  labels.sort((a, b) => a.y - b.y);
  for (let k = 1; k < labels.length; k++) if (labels[k].y - labels[k - 1].y < 14) labels[k].y = labels[k - 1].y + 14;
  const direct = labels.map((l) => `<text class="label" x="${W - PAD.right + 8}" y="${(l.y + 4).toFixed(1)}">${esc(l.text)}</text>`).join('');

  const legend = SERIES.map((s) => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join('');
  return `<figure class="chart">
    <div class="legend">${legend}</div>
    <div class="scroll"><div class="plot">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Your overall score and the self-score, 1 to 5, for each retro, oldest to newest">
        ${grid}${xLabels}${marks.join('')}${direct}
        <line id="cross" class="cross" x1="0" x2="0" y1="${PAD.top}" y2="${H - PAD.bottom}" visibility="hidden"/>
        <rect id="hit" x="${PAD.left - 10}" y="0" width="${W - PAD.left - PAD.right + 20}" height="${H}" fill="transparent"
          data-left="${PAD.left}" data-right="${W - PAD.right}" data-w="${W}" data-n="${n}"/>
      </svg>
      <div id="tip" class="tip" hidden></div>
    </div></div>
    <figcaption class="muted">The mean across the rubric's dimensions, per retro, oldest to newest. Where the lines meet, the self-score agrees with you. "Recent retros" has the numbers.</figcaption>
  </figure>`;
}

/** @param {Score[]} scores @param {Dimension[]} rubric */
function rubricTable(scores, rubric) {
  const rows = dimensionStats(scores, rubric).map((d) => {
    let lean = '–';
    if (d.bias !== null && d.pairs) lean = Math.abs(d.bias) < 0.5 ? 'calibrated' : d.bias > 0 ? `self-score ${fmt(d.bias)} high` : `self-score ${fmt(-d.bias)} low`;
    const flag = d.gap !== null && (d.gap >= 1 || (d.bias !== null && Math.abs(d.bias) >= 1));
    return `<tr>
      <td>${esc(d.title)}<div class="muted"><code>${esc(d.id)}</code></div></td>
      <td class="num">${d.user === null ? '–' : fmt(d.user)}</td>
      <td class="num">${d.ai === null ? '–' : fmt(d.ai)}</td>
      <td class="num">${d.gap === null ? '–' : flag ? `<strong>${fmt(d.gap)}</strong>` : fmt(d.gap)}</td>
      <td>${esc(lean)}</td>
      <td class="num">${d.n}</td>
    </tr>`;
  }).join('');
  return `<div class="scroll"><table>
    <thead><tr><th>Dimension</th><th class="num">You</th><th class="num">Self-score</th><th class="num">Gap</th><th>Lean</th><th class="num">Retros</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

/** @param {Score[]} scores @param {Skill[]} skills */
function skillsTable(scores, skills) {
  const stats = skillStats(scores);
  if (!stats.length) return '<p class="muted">No skill counts recorded yet.</p>';
  const pct = (/** @type {number | null} */ v) => (v === null ? '–' : `${Math.round(v * 100)}%`);
  const rows = stats.map((r) => `<tr>
    <td><code>${esc(r.skill)}</code></td>
    <td>${esc(source(r.skill, skills))}</td>
    <td class="num">${r.runs}</td><td class="num">${r.found}</td><td class="num">${pct(r.precision)}</td>
    <td class="num">${r.missed ? `<strong>${r.missed}</strong>` : 0}</td><td class="num">${pct(r.recall)}</td>
    <td class="nowrap">${esc(r.lastEdit || '–')}</td></tr>`).join('');
  return `<div class="scroll"><table>
    <thead><tr><th>Skill</th><th>Source</th><th class="num">Runs</th><th class="num">Found</th><th class="num">Precision</th><th class="num">Missed</th><th class="num">Recall</th><th>Last edited</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

/** Where a skill is read from: the repo's own, the repo's override of a pack's skill, or a pack's original. @param {string} id @param {Skill[]} skills */
function source(id, skills) {
  if (id === 'shipwise-scorer') return 'shipwise';
  const s = skills.find((x) => x.id === id);
  if (!s) return id.includes(':') ? `${id.split(':')[0]} (not available here)` : 'not available here';
  if (s.kind === 'repo') return 'repo';
  if (s.kind === 'override') return `${s.pack}, overridden here${s.upstream === 'changed' ? ' (original changed since)' : ''}`;
  return `${s.pack} original`;
}

/** @param {Score[]} recent @param {Dimension[]} rubric */
function retrosTable(recent, rubric) {
  const rows = recent.map((s) => {
    const dims = rubric
      .map((d) => ({ id: d.id, ...s.rubric?.[d.id] }))
      .filter((d) => d.user != null || d.ai != null)
      .map((d) => {
        const off = d.user != null && d.ai != null && d.user !== d.ai;
        return `<span class="dim${off ? ' off' : ''}">${esc(d.id)} ${d.user ?? '–'}${off ? ` <span class="muted">(self ${d.ai})</span>` : ''}</span>`;
      }).join('');
    const you = overall(s, 'user');
    const self = overall(s, 'ai');
    return `<tr>
      <td class="nowrap">${esc(s.date)}</td>
      <td>Task ${esc(s.task ?? '?')}<div class="muted">${esc(s.title ?? '')}</div></td>
      <td>${dims || '<span class="muted">–</span>'}</td>
      <td class="num">${you === null ? '–' : fmt(you)}</td>
      <td class="num">${self === null ? '–' : fmt(self)}</td>
      <td>${esc(s.note ?? '')}${(s.edits ?? []).length ? `<ul>${(s.edits ?? []).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}</td>
    </tr>`;
  }).join('');
  return `<div class="scroll"><table>
    <thead><tr><th>Date</th><th>Task</th><th>Your scores</th><th class="num">You</th><th class="num">Self</th><th>Lesson and edits</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

/** One decimal place, dropping ".0". @param {number} v */
function fmt(v) {
  return String(Math.round(v * 10) / 10);
}

/** @param {number | null} v */
function round(v) {
  return v === null ? null : Math.round(v * 10) / 10;
}

/** "5 min ago" style; the raw value if it isn't a date. @param {string | undefined} iso */
function ago(iso) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return iso ?? '';
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} days ago`;
}

/** @param {unknown} v */
function esc(v) {
  return String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** JSON safe to embed in a script element. @param {unknown} v */
function json(v) {
  return JSON.stringify(v).replace(/</g, '\\u003c');
}

const CSS = `
:root {
  color-scheme: light;
  --surface: #fcfcfb; --surface-2: #f3f2ef; --border: #e2e1dc;
  --text: #0b0b0b; --text-2: #52514e; --grid: #e8e7e3;
  --series-1: #2a78d6; --series-2: #eb6834;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
    --surface: #1a1a19; --surface-2: #242423; --border: #383835;
    --text: #f0efec; --text-2: #c3c2b7; --grid: #2e2e2c;
    --series-1: #3987e5; --series-2: #d95926;
  }
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --surface: #1a1a19; --surface-2: #242423; --border: #383835;
  --text: #f0efec; --text-2: #c3c2b7; --grid: #2e2e2c;
  --series-1: #3987e5; --series-2: #d95926;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--surface); color: var(--text); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 960px; margin: 0 auto; padding: 24px 16px 48px; }
h1 { font-size: 22px; margin: 0 0 4px; }
h2 { font-size: 16px; margin: 32px 0 8px; }
p { margin: 0 0 8px; }
.muted { color: var(--text-2); font-size: 13px; }
code { font: 13px ui-monospace, SFMono-Regular, Menlo, monospace; }
.scroll { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
th { color: var(--text-2); font-weight: 600; font-size: 13px; }
td ul { margin: 4px 0 0; padding-left: 18px; color: var(--text-2); font-size: 13px; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.nowrap { white-space: nowrap; }
tr.you td { background: var(--surface-2); }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin-bottom: 8px; }
.tile { border: 1px solid var(--border); border-radius: 8px; padding: 12px 14px; }
.tile-label { font-size: 13px; font-weight: 600; color: var(--text-2); }
.tile-value { font-size: 28px; font-weight: 600; font-variant-numeric: tabular-nums; margin: 2px 0; }
.dim { display: inline-block; margin: 0 10px 2px 0; white-space: nowrap; font-variant-numeric: tabular-nums; }
.dim.off { font-weight: 600; }
.chart { margin: 0; }
.legend { display: flex; gap: 16px; font-size: 13px; color: var(--text-2); margin-bottom: 4px; }
.legend i { display: inline-block; width: 12px; height: 3px; border-radius: 2px; margin-right: 6px; vertical-align: middle; }
/* the chart keeps its text near 11–12px: capped on wide screens, scrolling sideways on phones */
.plot { position: relative; min-width: 520px; max-width: 640px; }
svg { width: 100%; height: auto; display: block; }
.grid { stroke: var(--grid); stroke-width: 1; }
.axis { fill: var(--text-2); font-size: 11px; }
.label { fill: var(--text); font-size: 12px; }
.cross { stroke: var(--text-2); stroke-width: 1; stroke-dasharray: 3 3; }
.tip { position: absolute; top: 0; pointer-events: none; background: var(--surface); border: 1px solid var(--border); border-radius: 6px; padding: 6px 10px; font-size: 13px; box-shadow: 0 2px 8px rgb(0 0 0 / 0.12); white-space: nowrap; }
.tip i { display: inline-block; width: 10px; height: 3px; border-radius: 2px; margin-right: 6px; vertical-align: middle; }
figcaption { margin-top: 4px; }
`;

const HOVER_JS = `
(() => {
  const { rows, series } = JSON.parse(document.getElementById('data').textContent);
  const hit = document.getElementById('hit'), cross = document.getElementById('cross'), tip = document.getElementById('tip');
  const svg = hit.ownerSVGElement;
  const left = +hit.dataset.left, right = +hit.dataset.right, W = +hit.dataset.w, n = +hit.dataset.n;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
  function show(clientX) {
    const box = svg.getBoundingClientRect(), scale = box.width / W;
    const vx = (clientX - box.left) / scale;
    const i = Math.max(0, Math.min(n - 1, Math.round(((vx - left) / (right - left)) * (n - 1))));
    const px = left + (i * (right - left)) / (n - 1);
    cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
    const d = rows[i];
    tip.innerHTML = '<strong>' + esc(d.date) + '</strong>' + (d.task != null ? ' · Task ' + esc(d.task) : '') + (d.title ? '<div>' + esc(d.title) + '</div>' : '')
      + series.map((s) => '<div><i style="background:var(' + s.color + ')"></i>' + esc(s.label) + ': ' + (d[s.key] == null ? '–' : esc(d[s.key])) + '</div>').join('');
    tip.hidden = false;
    const x = px * scale, w = tip.offsetWidth;
    tip.style.left = Math.max(0, Math.min(box.width - w, x + 12 + w > box.width ? x - w - 12 : x + 12)) + 'px';
  }
  hit.addEventListener('pointermove', (e) => show(e.clientX));
  hit.addEventListener('pointerleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
})();
`;
