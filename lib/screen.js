/**
 * What the CLI shows a person in a terminal: the wordmark, the setup summary and the boxed next
 * step. Everything here returns strings; bin/shipwise.js prints them.
 *
 * Colour only in a terminal that wants it: never when NO_COLOR is set or output is piped, always
 * when FORCE_COLOR is set. The wordmark gets a gradient where the terminal has true colour.
 */

/**
 * How to paint text.
 *
 * @typedef {object} Style
 * @property {boolean} color - Whether to use colour at all.
 * @property {boolean} truecolor - Whether the terminal takes 24-bit colour.
 */

/**
 * One line of the setup summary.
 *
 * @typedef {object} SummaryLine
 * @property {string} label - What it is: "Skills", "Workflows" …
 * @property {string} text - What was done.
 * @property {string} [detail] - Where, shown dimmed.
 * @property {boolean} [updated] - True when it was updated rather than added.
 */

/**
 * An optional next step.
 *
 * @typedef {object} Step
 * @property {string} command - What to type.
 * @property {string} why - What it does.
 */

const ANSI = /\x1b\[[0-9;]*m/g;
const GRADIENT = [[168, 85, 247], [99, 102, 241], [6, 182, 212]];

/**
 * The style for a stream, from the environment.
 *
 * @param {{ isTTY?: boolean }} stream - Where the text goes.
 * @param {NodeJS.ProcessEnv} env - The environment.
 * @returns {Style} The style.
 */
export function styleFor(stream, env) {
  const color = env.FORCE_COLOR ? env.FORCE_COLOR !== '0' : Boolean(stream.isTTY) && !env.NO_COLOR;
  return { color, truecolor: color && /truecolor|24bit/i.test(env.COLORTERM ?? '') };
}

/**
 * Wraps text in an ANSI code when colour is on.
 *
 * @param {Style} style - The style.
 * @param {string} code - The SGR code, such as "1" for bold.
 * @param {string} text - The text.
 * @returns {string} The painted text.
 */
function paint(style, code, text) {
  return style.color ? `\x1b[${code}m${text}\x1b[0m` : text;
}

/**
 * The painters for each role, so callers say what text is rather than how it looks.
 *
 * @param {Style} style - The style.
 * @returns {Record<'bold' | 'dim' | 'ok' | 'command' | 'accent', (text: string) => string>}
 *   The painters.
 */
export function painters(style) {
  return {
    bold: (text) => paint(style, '1', text),
    dim: (text) => paint(style, '2', text),
    ok: (text) => paint(style, '32', text),
    command: (text) => paint(style, '1;36', text),
    accent: (text) => paint(style, '35', text),
  };
}

/**
 * Text as it shows on screen, without colour codes.
 *
 * @param {string} text - The text.
 * @returns {number} Its visible width.
 */
function width(text) {
  return [...text.replace(ANSI, '')].length;
}

/**
 * Pads text to a visible width.
 *
 * @param {string} text - The text.
 * @param {number} size - The width.
 * @returns {string} The padded text.
 */
function pad(text, size) {
  return text + ' '.repeat(Math.max(0, size - width(text)));
}

/**
 * The point at a fraction along the gradient.
 *
 * @param {number} at - From 0 to 1.
 * @returns {number[]} The red, green and blue.
 */
function gradientAt(at) {
  const scaled = at * (GRADIENT.length - 1);
  const index = Math.min(GRADIENT.length - 2, Math.floor(scaled));
  const mix = scaled - index;

  return GRADIENT[index].map((value, channel) => {
    return Math.round(value + (GRADIENT[index + 1][channel] - value) * mix);
  });
}

/**
 * The wordmark: "▲ shipwise", with a gradient where the terminal has true colour.
 *
 * @param {Style} style - The style.
 * @param {string} version - The version, shown dimmed after it.
 * @returns {string} The line.
 */
export function wordmark(style, version) {
  const word = '▲ shipwise';
  const { bold, accent, dim } = painters(style);
  if (!style.truecolor) return `${accent(bold(word))}  ${dim(`v${version}`)}`;

  const letters = [...word].map((letter, index) => {
    const [red, green, blue] = gradientAt(index / (word.length - 1));
    return `\x1b[1;38;2;${red};${green};${blue}m${letter}`;
  });

  return `${letters.join('')}\x1b[0m  ${dim(`v${version}`)}`;
}

/**
 * The setup summary, one line per kind of thing set up.
 *
 * @param {Style} style - The style.
 * @param {SummaryLine[]} lines - What was set up.
 * @returns {string[]} The lines to print.
 */
export function summary(style, lines) {
  const { ok, bold, dim } = painters(style);
  const labelWidth = Math.max(...lines.map((line) => line.label.length)) + 2;
  const textWidth = Math.max(...lines.map((line) => width(line.text))) + 3;

  return lines.map((line) => {
    const mark = line.updated ? ok('↻') : ok('✓');
    const text = line.detail ? `${pad(line.text, textWidth)}${dim(line.detail)}` : line.text;
    return `  ${mark} ${bold(pad(line.label, labelWidth))}${text}`;
  });
}

/**
 * A rounded box around lines of text.
 *
 * @param {Style} style - The style.
 * @param {string[]} lines - The lines, which may hold colour codes.
 * @returns {string[]} The box's lines.
 */
export function box(style, lines) {
  const { accent } = painters(style);
  const inner = Math.max(...lines.map(width)) + 4;
  const edge = '─'.repeat(inner);

  return [
    `  ${accent(`╭${edge}╮`)}`,
    ...lines.map((line) => `  ${accent('│')}  ${pad(line, inner - 2)}${accent('│')}`),
    `  ${accent(`╰${edge}╯`)}`,
  ];
}

/**
 * What to do next: the one step that matters, boxed, then the optional ones.
 *
 * @param {Style} style - The style.
 * @param {object} next - The steps.
 * @param {string} next.command - The step to take now, in Claude Code.
 * @param {string} next.why - What it does, in a line.
 * @param {Step[]} next.later - Optional steps for after.
 * @returns {string[]} The lines to print.
 */
export function nextSteps(style, { command, why, later }) {
  const { bold, dim, command: cmd } = painters(style);
  const commandWidth = Math.max(...later.map((step) => step.command.length)) + 3;

  return [
    ...box(style, [
      bold('Next, ask your coding agent:'),
      '',
      `    ${cmd(command)}`,
      '',
      dim(why),
    ]),
    '',
    `  ${bold('Optional:')}`,
    ...later.map((step) => `    ${cmd(pad(step.command, commandWidth))}${dim(step.why)}`),
  ];
}
