/**
 * Renders the shipwise report: runs in progress, how accurate the self-scores and reviews are,
 * and how quality moves over time.
 *
 * The report is one self-contained HTML file with no external requests: styles, data and the
 * chart's hover script are inline and it uses system fonts, so it opens from disk, offline,
 * exactly as generated.
 */
import { WINDOW, accuracy, dimensionStats, lastRubricEdit, overall, skillStats } from './runs.js';

/**
 * A run in progress.
 *
 * @typedef {import('./runs.js').Run} Run
 */

/**
 * One retro from scores.jsonl.
 *
 * @typedef {import('./runs.js').Score} Score
 */

/**
 * A rubric dimension.
 *
 * @typedef {import('./runs.js').Dimension} Dimension
 */

/**
 * One rubric dimension's figures.
 *
 * @typedef {import('./runs.js').DimensionStats} DimensionStats
 */

/**
 * A skill /shipwise can use.
 *
 * @typedef {import('./skills.js').Skill} Skill
 */

/**
 * How the report shows a run's status.
 *
 * @typedef {object} Status
 * @property {string} label - The status in words.
 * @property {boolean} you - Whether the run is waiting on the user.
 */

/**
 * One line on the chart.
 *
 * @typedef {object} Series
 * @property {'user' | 'ai'} key - Whose overall score it plots.
 * @property {string} label - The line's name in the legend and tooltip.
 * @property {string} variable - The CSS custom property holding its colour.
 */

/**
 * One retro's point on the chart, also the data the hover script reads.
 *
 * @typedef {object} ChartRow
 * @property {string} date - The retro's date.
 * @property {number | null} task - The task number.
 * @property {string} title - The task's title.
 * @property {number | null} user - The user's overall score, to one decimal place.
 * @property {number | null} ai - The self-score's overall score, to one decimal place.
 */

/**
 * What one series draws, and the label to put at the end of its line.
 *
 * @typedef {object} SeriesDrawing
 * @property {string} marks - The line and its points, as SVG.
 * @property {{ y: number, text: string }} label - The direct label, at the last point's height.
 */

// ---------------------------------------------------------------------------------------------
// Page

/** The chart needs two scored retros to draw a line. */
const MIN_CHART_RETROS = 2;

/** How many retros "Recent retros" lists, newest first. */
const RECENT_RETROS = 20;

/**
 * The whole report.
 *
 * @param {object} data - What to show.
 * @param {string} data.repo - The repo's name.
 * @param {Run[]} data.runs - The runs in progress.
 * @param {Score[]} data.scores - Every retro, oldest first.
 * @param {Dimension[]} data.rubric - The rubric's dimensions.
 * @param {Skill[]} [data.skills] - The skills /shipwise can use, to say where each comes from.
 * @param {Date} data.generated - When the report was made.
 * @returns {string} The HTML document.
 */
export function renderReport({ repo, runs, scores, rubric, skills = [], generated }) {
  const recent = [...scores].reverse().slice(0, RECENT_RETROS);
  const chartable = scores.filter(
    (score) => overall(score, 'user') !== null || overall(score, 'ai') !== null,
  );
  const stamp = generated.toISOString().slice(0, 16).replace('T', ' ');

  const sections = [
    section('In progress', inProgressBody(runs)),
    section('Accuracy', accuracyBody(scores)),
    section('Quality over time', qualityBody(chartable)),
    section('Rubric', rubricBody(scores, rubric)),
    section('Review skills', skillsBody(scores, skills)),
    section('Recent retros', recentBody(recent, rubric)),
  ];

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
  <p class="muted">${escapeHtml(repo)} · generated ${escapeHtml(stamp)} UTC
    · rerun <code>shipwise report</code> to refresh</p>
</header>

${sections.join('\n\n')}
</main>
${chartScript(chartable)}
</body>
</html>
`;
}

/**
 * One titled section of the page.
 *
 * @param {string} title - The heading.
 * @param {string} body - The section's HTML.
 * @returns {string} The section element.
 */
function section(title, body) {
  return `<section>
  <h2>${title}</h2>
  ${body}
</section>`;
}

/**
 * A muted paragraph.
 *
 * @param {string} html - Its content, already HTML: callers pass fixed text or escaped values.
 * @returns {string} The paragraph element.
 */
function muted(html) {
  return `<p class="muted">${html}</p>`;
}

// ---------------------------------------------------------------------------------------------
// Sections

/**
 * The "In progress" section: the runs table, or how to start one.
 *
 * @param {Run[]} runs - The runs in progress.
 * @returns {string} The section's HTML.
 */
function inProgressBody(runs) {
  if (!runs.length) {
    return muted('No runs in progress. Start one with <code>/shipwise</code> in Claude Code.');
  }

  return runsTable(runs);
}

/**
 * The "Accuracy" section: a tile per headline figure.
 *
 * @param {Score[]} scores - Every retro, oldest first.
 * @returns {string} The section's HTML.
 */
function accuracyBody(scores) {
  if (!scores.length) {
    return muted(
      'No retros yet. Each retro at the close of a <code>/shipwise</code> task records your scores next to the '
      + 'self-score, and which defects the reviews caught or missed.',
    );
  }

  const figures = accuracy(scores);
  const gap = orDash(figures.gap, (value) => `${oneDecimal(value)} pts`);
  const tiles = [
    tile('Self-score gap', gap, 'mean distance from your score, per dimension. Lower is better.'),
    tile(
      'Review precision',
      pct(figures.precision),
      'of review findings held up (weren’t rejected)',
    ),
    tile(
      'Review recall',
      pct(figures.recall),
      'of real defects the reviews caught before you or the scorer did',
    ),
    tile('First-pass yield', pct(figures.yield), 'of tasks where you found no defect'),
    tile(
      'Escapes per task',
      orDash(figures.escapes, oneDecimal),
      'defects that reached you. Lower is better.',
    ),
  ];
  const plural = figures.retros === 1 ? '' : 's';

  return `<div class="tiles">
    ${tiles.join('\n    ')}
  </div>
  ${muted(`Over the last ${figures.retros} retro${plural}.`)}`;
}

/**
 * One headline figure.
 *
 * @param {string} label - What it measures.
 * @param {string} value - The figure, formatted.
 * @param {string} note - What it means, in a line.
 * @returns {string} The tile element.
 */
function tile(label, value, note) {
  return [
    '<div class="tile">',
    `<div class="tile-label">${label}</div>`,
    `<div class="tile-value">${value}</div>`,
    `<div class="muted">${note}</div>`,
    '</div>',
  ].join('');
}

/**
 * The "Quality over time" section: the chart, or when it will appear.
 *
 * @param {Score[]} chartable - The retros with an overall score on either side, oldest first.
 * @returns {string} The section's HTML.
 */
function qualityBody(chartable) {
  if (chartable.length >= MIN_CHART_RETROS) return chart(chartable);
  if (chartable.length) {
    return muted('One scored retro so far. The chart appears after the second.');
  }
  return muted('Appears after two scored retros.');
}

/**
 * The "Rubric" section: what the figures mean, then a row per dimension.
 *
 * @param {Score[]} scores - Every retro, oldest first.
 * @param {Dimension[]} rubric - The rubric's dimensions.
 * @returns {string} The section's HTML.
 */
function rubricBody(scores, rubric) {
  const lastEdit = lastRubricEdit(scores);
  const lastEditNote = lastEdit ? ` Last rubric edit: ${escapeHtml(lastEdit)}.` : '';
  const intro = muted(
    `Each dimension of <code>shipwise/rubric.md</code> over its last ${WINDOW} scored retros.
    "Gap" is how far the self-score is from yours on average; the retro sharpens a
    dimension's anchors when the gap is 2 or more, or when it leans the same way three times
    running.${lastEditNote}`,
  );

  const table = rubric.length
    ? rubricTable(scores, rubric)
    : muted('No rubric found. <code>shipwise init</code> adds one.');

  return `${intro}
  ${table}`;
}

/**
 * The "Review skills" section: what the figures mean, then a row per skill.
 *
 * @param {Score[]} scores - Every retro, oldest first.
 * @param {Skill[]} skills - The skills /shipwise can use.
 * @returns {string} The section's HTML.
 */
function skillsBody(scores, skills) {
  const intro = muted(
    `Totals across all retros. Precision is the share of findings that held up; recall is the
    share of real defects the skill caught, counting the ones you or the scorer found later as
    missed. The skills at the top are the ones to improve. Skills from gstack, pstack or any
    pack are scored the same way as the repo's own, whether used as they are or overridden
    here, so you can compare them on your code.`,
  );

  const table = scores.length
    ? skillsTable(scores, skills)
    : muted('Appears after the first retro.');

  return `${intro}
  ${table}`;
}

/**
 * The "Recent retros" section.
 *
 * @param {Score[]} recent - The retros to list, newest first.
 * @param {Dimension[]} rubric - The rubric's dimensions.
 * @returns {string} The section's HTML.
 */
function recentBody(recent, rubric) {
  return recent.length ? retrosTable(recent, rubric) : muted('None yet.');
}

// ---------------------------------------------------------------------------------------------
// Chart

/** Chart geometry, in viewBox units. */
const W = 640;
const H = 220;
const PAD = { top: 12, right: 84, bottom: 28, left: 28 };

/** The chart's accessible description. */
const CHART_DESCRIPTION =
  'Your overall score and the self-score, 1 to 5, for each retro, oldest to newest';

/** Direct labels closer than this get nudged apart, so equal scores don't overlap. */
const MIN_LABEL_GAP = 14;

/**
 * The chart's lines, in legend order. The colours are CSS custom properties so they follow
 * the theme.
 *
 * @type {Series[]}
 */
const SERIES = [
  { key: 'user', label: 'You', variable: '--series-1' },
  { key: 'ai', label: 'Self-score', variable: '--series-2' },
];

/**
 * The chart's data: each retro's overall score, yours and the self-score.
 *
 * @param {Score[]} scores - The retros to plot, oldest first.
 * @returns {ChartRow[]} A row per retro.
 */
function chartData(scores) {
  return scores.map((score) => ({
    date: score.date,
    task: score.task ?? null,
    title: score.title ?? '',
    user: round(overall(score, 'user')),
    ai: round(overall(score, 'ai')),
  }));
}

/**
 * The chart: overall score per retro, yours and the self-score, on one 1–5 axis.
 *
 * @param {Score[]} scores - The retros to plot, oldest first; at least two.
 * @returns {string} The figure element.
 */
function chart(scores) {
  const rows = chartData(scores);
  const count = rows.length;

  const drawings = SERIES.flatMap((series) => drawSeries(rows, series) ?? []);
  const marks = drawings.map((drawing) => drawing.marks).join('');
  const labels = directLabels(drawings.map((drawing) => drawing.label));

  const legend = SERIES
    .map((series) => {
      const swatch = `<i style="background:var(${series.variable})"></i>`;
      return `<span>${swatch}${series.label}</span>`;
    })
    .join('');

  return `<figure class="chart">
    <div class="legend">${legend}</div>
    <div class="scroll"><div class="plot">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${CHART_DESCRIPTION}">
        ${gridLines()}${dateLabels(rows)}${marks}${labels}
        <line id="cross" class="cross" x1="0" x2="0" y1="${PAD.top}" y2="${H - PAD.bottom}"
          visibility="hidden"/>
        <rect id="hit" x="${PAD.left - 10}" y="0" width="${W - PAD.left - PAD.right + 20}"
          height="${H}" fill="transparent"
          data-left="${PAD.left}" data-right="${W - PAD.right}" data-w="${W}" data-n="${count}"/>
      </svg>
      <div id="tip" class="tip" hidden></div>
    </div></div>
    <figcaption class="muted">The mean across the rubric's dimensions, per retro, oldest to
      newest. Where the lines meet, the self-score agrees with you. "Recent retros" has the
      numbers.</figcaption>
  </figure>`;
}

/**
 * The x position of a retro on the chart.
 *
 * @param {number} index - The retro's position, oldest first.
 * @param {number} count - How many retros the chart shows.
 * @returns {number} The x coordinate.
 */
function xAt(index, count) {
  return PAD.left + (index * (W - PAD.left - PAD.right)) / (count - 1);
}

/**
 * The y position of a score on the chart's 1–5 axis.
 *
 * @param {number} score - The score.
 * @returns {number} The y coordinate.
 */
function yAt(score) {
  return PAD.top + ((5 - score) * (H - PAD.top - PAD.bottom)) / 4;
}

/**
 * A grid line and axis label for each whole score.
 *
 * @returns {string} The SVG elements.
 */
function gridLines() {
  return [1, 2, 3, 4, 5]
    .map((score) => {
      const y = yAt(score);
      return `<line class="grid" x1="${PAD.left}" x2="${W - PAD.right}" y1="${y}" y2="${y}"/>`
        + `<text class="axis" x="${PAD.left - 8}" y="${y + 4}" text-anchor="end">${score}</text>`;
    })
    .join('');
}

/**
 * Date labels along the x axis: at the first and last points, plus the middle one from three
 * points up.
 *
 * @param {ChartRow[]} rows - The chart's rows.
 * @returns {string} The SVG text elements.
 */
function dateLabels(rows) {
  const count = rows.length;
  const middle = Math.floor((count - 1) / 2);
  const ticks = [...new Set(count > 2 ? [0, middle, count - 1] : [0, count - 1])];

  return ticks
    .map((index) => {
      const x = xAt(index, count);
      const anchor = tickAnchor(index, count);
      return `<text class="axis" x="${x}" y="${H - 8}" text-anchor="${anchor}">`
        + `${escapeHtml(rows[index].date)}</text>`;
    })
    .join('');
}

/**
 * How a date label lines up with its point, so the first and last stay inside the plot.
 *
 * @param {number} index - The point's position.
 * @param {number} count - How many points there are.
 * @returns {string} The text-anchor value.
 */
function tickAnchor(index, count) {
  if (index === 0) return 'start';
  if (index === count - 1) return 'end';
  return 'middle';
}

/**
 * One series' line and points, broken where a retro has no score on that side.
 *
 * @param {ChartRow[]} rows - The chart's rows.
 * @param {Series} series - The series to draw.
 * @returns {SeriesDrawing | null} What to draw, or null when no retro has a score on that side.
 */
function drawSeries(rows, series) {
  const count = rows.length;
  /** @type {{ index: number, score: number }[]} */
  const points = [];
  for (const [index, row] of rows.entries()) {
    const score = row[series.key];
    if (score !== null) points.push({ index, score });
  }
  if (!points.length) return null;

  const color = `var(${series.variable})`;
  // "M" starts a new segment after a gap, "L" continues from the previous point
  const path = points
    .map((point, k) => {
      const follows = k > 0 && points[k - 1].index === point.index - 1;
      const x = xAt(point.index, count).toFixed(1);
      const y = yAt(point.score).toFixed(1);
      return `${follows ? 'L' : 'M'}${x},${y}`;
    })
    .join('');
  const circles = points
    .map((point) => {
      const x = xAt(point.index, count).toFixed(1);
      const y = yAt(point.score).toFixed(1);
      return `<circle cx="${x}" cy="${y}" r="4" fill="${color}" stroke="var(--surface)"`
        + ' stroke-width="2"/>';
    })
    .join('');

  const line = `<path d="${path}" fill="none" stroke="${color}" stroke-width="2"`
    + ' stroke-linejoin="round" stroke-linecap="round"/>';
  const last = points[points.length - 1];

  return {
    marks: line + circles,
    label: { y: yAt(last.score), text: series.label },
  };
}

/**
 * Labels at the right edge naming each line, in place of a legend lookup.
 *
 * @param {{ y: number, text: string }[]} labels - Each series' label, at its last point.
 * @returns {string} The SVG text elements.
 */
function directLabels(labels) {
  const sorted = [...labels].sort((a, b) => a.y - b.y);
  for (let k = 1; k < sorted.length; k++) {
    if (sorted[k].y - sorted[k - 1].y < MIN_LABEL_GAP) {
      sorted[k].y = sorted[k - 1].y + MIN_LABEL_GAP;
    }
  }

  return sorted
    .map((label) => {
      const y = (label.y + 4).toFixed(1);
      const x = W - PAD.right + 8;
      return `<text class="label" x="${x}" y="${y}">${escapeHtml(label.text)}</text>`;
    })
    .join('');
}

/**
 * The chart's data and hover script, when there's a chart.
 *
 * @param {Score[]} chartable - The retros with an overall score, oldest first.
 * @returns {string} The script elements, or '' when there's no chart.
 */
function chartScript(chartable) {
  if (chartable.length < MIN_CHART_RETROS) return '';

  const data = {
    rows: chartData(chartable),
    series: SERIES.map(({ key, label, variable }) => ({ key, label, color: variable })),
  };

  return `<script type="application/json" id="data">${scriptJson(data)}</script>`
    + `<script>${HOVER_JS}</script>`;
}

// ---------------------------------------------------------------------------------------------
// Tables

/** @type {Record<string, Status>} */
const STATUS = {
  running: { label: 'Running', you: false },
  waiting: { label: 'Needs your answer', you: true },
  review: { label: 'Ready for you to test', you: true },
};

/**
 * A table that scrolls sideways on narrow screens.
 *
 * @param {string[]} headers - The header cells, as HTML.
 * @param {string[]} rows - The body rows, as HTML.
 * @returns {string} The table, in its scrolling wrapper.
 */
function table(headers, rows) {
  return `<div class="scroll"><table>
    <thead><tr>${headers.join('')}</tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>`;
}

/**
 * The runs in progress, a row each. Runs waiting on the user stand out.
 *
 * @param {Run[]} runs - The runs, most recently updated first.
 * @returns {string} The table.
 */
function runsTable(runs) {
  const rows = runs.map((run) => {
    const status = STATUS[run.status ?? ''] ?? { label: run.status ?? 'unknown', you: false };
    return `<tr${status.you ? ' class="you"' : ''}>
      <td>Task ${escapeHtml(run.task)}<div class="muted">${escapeHtml(run.title ?? '')}</div></td>
      <td>${escapeHtml(run.user)}</td>
      <td>${strongIf(status.you, escapeHtml(status.label))}</td>
      <td>${escapeHtml(run.stage ?? '')}</td>
      <td>${escapeHtml(run.note ?? '')}</td>
      <td class="nowrap">${escapeHtml(ago(run.updated))}</td>
    </tr>`;
  });

  const headers = [
    '<th>Task</th>', '<th>Who</th>', '<th>Status</th>',
    '<th>Stage</th>', '<th>Note</th>', '<th>Updated</th>',
  ];

  return table(headers, rows);
}

/**
 * A row per rubric dimension. A gap or lean of a point or more is in bold.
 *
 * @param {Score[]} scores - Every retro, oldest first.
 * @param {Dimension[]} rubric - The rubric's dimensions.
 * @returns {string} The table.
 */
function rubricTable(scores, rubric) {
  const rows = dimensionStats(scores, rubric).map((dim) => {
    const { gap, bias } = dim;
    const offTarget = gap !== null && (gap >= 1 || (bias !== null && Math.abs(bias) >= 1));
    const gapCell = orDash(gap, (value) => strongIf(offTarget, oneDecimal(value)));
    return `<tr>
      <td>${escapeHtml(dim.title)}<div class="muted"><code>${escapeHtml(dim.id)}</code></div></td>
      <td class="num">${orDash(dim.user, oneDecimal)}</td>
      <td class="num">${orDash(dim.ai, oneDecimal)}</td>
      <td class="num">${gapCell}</td>
      <td>${escapeHtml(lean(dim))}</td>
      <td class="num">${dim.n}</td>
    </tr>`;
  });

  const headers = [
    '<th>Dimension</th>', '<th class="num">You</th>', '<th class="num">Self-score</th>',
    '<th class="num">Gap</th>', '<th>Lean</th>', '<th class="num">Retros</th>',
  ];

  return table(headers, rows);
}

/**
 * Which way the self-score leans on a dimension, in words.
 *
 * @param {DimensionStats} dim - The dimension's figures.
 * @returns {string} "calibrated" within half a point, else how far high or low; "–" when the
 *   two sides never both scored it.
 */
function lean({ bias, pairs }) {
  if (bias === null || !pairs) return '–';
  if (Math.abs(bias) < 0.5) return 'calibrated';
  if (bias > 0) return `self-score ${oneDecimal(bias)} high`;
  return `self-score ${oneDecimal(-bias)} low`;
}

/**
 * A row per review skill, weakest first, saying where each is read from.
 *
 * @param {Score[]} scores - Every retro, oldest first.
 * @param {Skill[]} skills - The skills /shipwise can use.
 * @returns {string} The table, or a note when no retro counted any skill.
 */
function skillsTable(scores, skills) {
  const stats = skillStats(scores);
  if (!stats.length) return muted('No skill counts recorded yet.');

  const rows = stats.map((row) => `<tr>
    <td><code>${escapeHtml(row.skill)}</code></td>
    <td>${escapeHtml(source(row.skill, skills))}</td>
    <td class="num">${row.runs}</td><td class="num">${row.found}</td>
    <td class="num">${pct(row.precision)}</td>
    <td class="num">${strongIf(row.missed !== 0, String(row.missed))}</td>
    <td class="num">${pct(row.recall)}</td>
    <td class="nowrap">${escapeHtml(row.lastEdit || '–')}</td></tr>`);

  const headers = [
    '<th>Skill</th>', '<th>Source</th>', '<th class="num">Runs</th>',
    '<th class="num">Found</th>', '<th class="num">Precision</th>', '<th class="num">Missed</th>',
    '<th class="num">Recall</th>', '<th>Last edited</th>',
  ];

  return table(headers, rows);
}

/**
 * Where a skill is read from: the repo's own, the repo's override of a pack's skill, or a
 * pack's original.
 *
 * @param {string} id - The skill id, as scores.jsonl records it.
 * @param {Skill[]} skills - The skills /shipwise can use.
 * @returns {string} The source, in words.
 */
function source(id, skills) {
  if (id === 'shipwise-scorer') return 'shipwise';

  const skill = skills.find((entry) => entry.id === id);
  if (!skill) {
    return id.includes(':') ? `${id.split(':')[0]} (not available here)` : 'not available here';
  }
  if (skill.kind === 'repo') return 'repo';
  if (skill.kind === 'override') {
    const changed = skill.upstream === 'changed' ? ' (original changed since)' : '';
    return `${skill.pack}, overridden here${changed}`;
  }

  return `${skill.pack} original`;
}

/**
 * A row per recent retro: your scores per dimension, the overall scores, and the lesson.
 *
 * @param {Score[]} recent - The retros, newest first.
 * @param {Dimension[]} rubric - The rubric's dimensions.
 * @returns {string} The table.
 */
function retrosTable(recent, rubric) {
  const rows = recent.map((score) => {
    const you = overall(score, 'user');
    const self = overall(score, 'ai');
    const title = `<div class="muted">${escapeHtml(score.title ?? '')}</div>`;
    return `<tr>
      <td class="nowrap">${escapeHtml(score.date)}</td>
      <td>Task ${escapeHtml(score.task ?? '?')}${title}</td>
      <td>${dimensionChips(score, rubric) || '<span class="muted">–</span>'}</td>
      <td class="num">${orDash(you, oneDecimal)}</td>
      <td class="num">${orDash(self, oneDecimal)}</td>
      <td>${escapeHtml(score.note ?? '')}${editList(score.edits ?? [])}</td>
    </tr>`;
  });

  const headers = [
    '<th>Date</th>', '<th>Task</th>', '<th>Your scores</th>', '<th class="num">You</th>',
    '<th class="num">Self</th>', '<th>Lesson and edits</th>',
  ];

  return table(headers, rows);
}

/**
 * A retro's score per dimension, in rubric order. Where the self-score differs from yours it
 * is shown alongside, in bold.
 *
 * @param {Score} score - The retro.
 * @param {Dimension[]} rubric - The rubric's dimensions.
 * @returns {string} A span per scored dimension, or '' when it scored none.
 */
function dimensionChips(score, rubric) {
  return rubric
    .map((dim) => ({ id: dim.id, ...score.rubric?.[dim.id] }))
    .filter((entry) => entry.user != null || entry.ai != null)
    .map(({ id, user, ai }) => {
      const off = user != null && ai != null && user !== ai;
      const selfNote = off ? ` <span class="muted">(self ${ai})</span>` : '';
      const className = off ? 'dim off' : 'dim';
      return `<span class="${className}">${escapeHtml(id)} ${user ?? '–'}${selfNote}</span>`;
    })
    .join('');
}

/**
 * The edits a retro made, as a list.
 *
 * @param {string[]} edits - The retro's edits.
 * @returns {string} The list element, or '' when there are none.
 */
function editList(edits) {
  if (!edits.length) return '';
  return `<ul>${edits.map((edit) => `<li>${escapeHtml(edit)}</li>`).join('')}</ul>`;
}

// ---------------------------------------------------------------------------------------------
// Formatting

/**
 * A figure formatted, or a dash when there isn't one.
 *
 * @param {number | null} value - The figure.
 * @param {(value: number) => string} format - How to format it.
 * @returns {string} The formatted figure, or "–".
 */
function orDash(value, format) {
  return value === null ? '–' : format(value);
}

/**
 * A share as a whole percentage.
 *
 * @param {number | null} value - The share, 0 to 1.
 * @returns {string} Like "71%", or "–" when there's no share.
 */
function pct(value) {
  return orDash(value, (share) => `${Math.round(share * 100)}%`);
}

/**
 * A number to one decimal place, dropping ".0".
 *
 * @param {number} value - The number.
 * @returns {string} Like "4.7" or "3".
 */
function oneDecimal(value) {
  return String(Math.round(value * 10) / 10);
}

/**
 * A number rounded to one decimal place, keeping null.
 *
 * @param {number | null} value - The number.
 * @returns {number | null} The rounded number, or null.
 */
function round(value) {
  return value === null ? null : Math.round(value * 10) / 10;
}

/**
 * Some HTML, in bold when a condition holds.
 *
 * @param {boolean} condition - Whether to make it bold.
 * @param {string} html - The HTML.
 * @returns {string} The HTML, wrapped in strong when the condition holds.
 */
function strongIf(condition, html) {
  return condition ? `<strong>${html}</strong>` : html;
}

/**
 * How long ago a time was, like "5 min ago".
 *
 * @param {string | undefined} iso - An ISO date.
 * @returns {string} The age, or the raw value when it isn't a date.
 */
function ago(iso) {
  const time = Date.parse(iso ?? '');
  if (!Number.isFinite(time)) return iso ?? '';

  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} days ago`;
}

/**
 * Text made safe to put in HTML, including attribute values.
 *
 * @param {unknown} value - The value to show.
 * @returns {string} Its string form, with & < > " ' as character references.
 */
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/**
 * JSON safe to embed in a script element.
 *
 * A "</script>" inside a string would end the element early. Escaping every "<" as <
 * prevents that, and JSON.parse still reads back the same value.
 *
 * @param {unknown} value - The value to embed.
 * @returns {string} The JSON.
 */
function scriptJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

// ---------------------------------------------------------------------------------------------
// Styles and the hover script

/** The page's styles: light and dark themes, system fonts only so nothing is fetched. */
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
body {
  margin: 0; background: var(--surface); color: var(--text);
  font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
}
main { max-width: 960px; margin: 0 auto; padding: 24px 16px 48px; }
h1 { font-size: 22px; margin: 0 0 4px; }
h2 { font-size: 16px; margin: 32px 0 8px; }
p { margin: 0 0 8px; }
.muted { color: var(--text-2); font-size: 13px; }
code { font: 13px ui-monospace, SFMono-Regular, Menlo, monospace; }
.scroll { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th, td {
  text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border);
  vertical-align: top;
}
th { color: var(--text-2); font-weight: 600; font-size: 13px; }
td ul { margin: 4px 0 0; padding-left: 18px; color: var(--text-2); font-size: 13px; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.nowrap { white-space: nowrap; }
tr.you td { background: var(--surface-2); }
.tiles {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px;
  margin-bottom: 8px;
}
.tile { border: 1px solid var(--border); border-radius: 8px; padding: 12px 14px; }
.tile-label { font-size: 13px; font-weight: 600; color: var(--text-2); }
.tile-value {
  font-size: 28px; font-weight: 600; font-variant-numeric: tabular-nums; margin: 2px 0;
}
.dim {
  display: inline-block; margin: 0 10px 2px 0; white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.dim.off { font-weight: 600; }
.chart { margin: 0; }
.legend { display: flex; gap: 16px; font-size: 13px; color: var(--text-2); margin-bottom: 4px; }
.legend i {
  display: inline-block; width: 12px; height: 3px; border-radius: 2px; margin-right: 6px;
  vertical-align: middle;
}
/* the chart keeps its text near 11–12px: capped on wide screens, scrolling sideways on phones */
.plot { position: relative; min-width: 520px; max-width: 640px; }
svg { width: 100%; height: auto; display: block; }
.grid { stroke: var(--grid); stroke-width: 1; }
.axis { fill: var(--text-2); font-size: 11px; }
.label { fill: var(--text); font-size: 12px; }
.cross { stroke: var(--text-2); stroke-width: 1; stroke-dasharray: 3 3; }
.tip {
  position: absolute; top: 0; pointer-events: none; background: var(--surface);
  border: 1px solid var(--border); border-radius: 6px; padding: 6px 10px; font-size: 13px;
  box-shadow: 0 2px 8px rgb(0 0 0 / 0.12); white-space: nowrap;
}
.tip i {
  display: inline-block; width: 10px; height: 3px; border-radius: 2px; margin-right: 6px;
  vertical-align: middle;
}
figcaption { margin-top: 4px; }
`;

/**
 * Moves a crosshair and tooltip to the retro nearest the pointer. It reads the chart's geometry
 * from the hit area's data attributes and the rows from the JSON script element.
 */
const HOVER_JS = `
(() => {
  const { rows, series } = JSON.parse(document.getElementById('data').textContent);
  const hit = document.getElementById('hit');
  const cross = document.getElementById('cross');
  const tip = document.getElementById('tip');
  const svg = hit.ownerSVGElement;

  // the plot's geometry, in viewBox units
  const left = Number(hit.dataset.left);
  const right = Number(hit.dataset.right);
  const viewWidth = Number(hit.dataset.w);
  const count = Number(hit.dataset.n);

  const escapeHtml = (text) => String(text)
    .replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  function tooltipHtml(row) {
    let html = '<strong>' + escapeHtml(row.date) + '</strong>';
    if (row.task != null) html += ' · Task ' + escapeHtml(row.task);
    if (row.title) html += '<div>' + escapeHtml(row.title) + '</div>';
    for (const line of series) {
      const value = row[line.key] == null ? '–' : escapeHtml(row[line.key]);
      html += '<div><i style="background:var(' + line.color + ')"></i>'
        + escapeHtml(line.label) + ': ' + value + '</div>';
    }
    return html;
  }

  function show(clientX) {
    const box = svg.getBoundingClientRect();
    const scale = box.width / viewWidth;

    // snap to the nearest retro
    const viewX = (clientX - box.left) / scale;
    const index = clamp(Math.round(((viewX - left) / (right - left)) * (count - 1)), 0, count - 1);
    const pointX = left + (index * (right - left)) / (count - 1);

    cross.setAttribute('x1', pointX);
    cross.setAttribute('x2', pointX);
    cross.setAttribute('visibility', 'visible');
    tip.innerHTML = tooltipHtml(rows[index]);
    tip.hidden = false;

    // right of the point, or left of it when it would run off the edge
    const x = pointX * scale;
    const width = tip.offsetWidth;
    const fitsRight = x + 12 + width <= box.width;
    tip.style.left = clamp(fitsRight ? x + 12 : x - width - 12, 0, box.width - width) + 'px';
  }

  function hide() {
    tip.hidden = true;
    cross.setAttribute('visibility', 'hidden');
  }

  hit.addEventListener('pointermove', (event) => show(event.clientX));
  hit.addEventListener('pointerleave', hide);
})();
`;
