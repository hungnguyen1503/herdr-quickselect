// What the focused terminal shows, from terminalRows(): cells to text, soft
// wraps joined back into logical lines, and the pieces the picker draws.
// Pure; unit-tested in tests/capture.test.mjs.

const PAGE = 128; // terminalRows' per-call limit
const CONTEXT = 64; // rows a wrapped line is followed beyond the view

// The history rows a pane is showing. `scroll` is panes()[i].scroll; it is null
// on the alternate screen and for terminal blocks, where the view is the last
// screenful.
export function visibleRange(scroll, total, screenRows) {
  if (scroll) return { from: scroll.offset, to: Math.min(total, scroll.offset + scroll.len) };
  return { from: Math.max(0, total - screenRows), to: total };
}

// One row of cells to its text and display width. Empty cells are spaces; a
// wide grapheme is one cell (no spacer) two columns wide.
function readRow(row) {
  let text = "";
  let width = 0;
  let cols = 0;
  for (const cell of row.cells) {
    const ch = cell.text || " ";
    text += ch;
    width += cell.wide ? 2 : 1;
    if (ch !== " ") cols = width;
  }
  return { text, cols, wrapped: row.wrapped };
}

// Logical lines touching rows [from, to): soft-wrapped rows stay together and
// are followed past the view's edges, so a selected value is never cut there.
// `read(from, count)` is terminalRows for one terminal. Returns
// { lines: [[rowText, ...], ...], cols } or null without an attached view.
export function captureLines(read, from, to) {
  const start = Math.max(0, from - CONTEXT);
  const end = to + CONTEXT;
  const rows = [];
  while (start + rows.length < end) {
    const at = start + rows.length;
    const page = read(at, Math.min(PAGE, end - at));
    if (!page) return null;
    if (!page.rows.length) break;
    for (const row of page.rows) rows.push(readRow(row));
  }

  const lines = [];
  let cols = 0;
  let first = 0;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].wrapped && i + 1 < rows.length) continue;
    if (start + i >= from && start + first < to) {
      const line = rows.slice(first, i + 1);
      const texts = line.map((r) => r.text);
      texts[texts.length - 1] = texts[texts.length - 1].trimEnd();
      lines.push(texts);
      for (const r of line) cols = Math.max(cols, r.cols);
    }
    first = i + 1;
  }
  while (lines.length && lines[lines.length - 1].every((t) => !t.trim())) lines.pop();
  return { lines, cols };
}

// Splits row text into short runs a flex row can wrap between, keeping
// combining marks and joined emoji with their base character.
export function pieces(text) {
  return text.match(/(?:\P{M}(?:\p{M}|\u200d\P{M})*){1,8}/gu) ?? [text];
}

// The pieces of one visual row: plain text and match spans. `offset` is where
// the row starts in its logical line; `matches` are that line's, in order and
// not overlapping. `head` marks the row a match begins on (it gets the label).
export function rowSegments(text, offset, matches) {
  const out = [];
  let at = 0;
  for (const match of matches) {
    const a = Math.max(match.start - offset, 0);
    const b = Math.min(match.end - offset, text.length);
    if (a >= b) continue;
    if (a > at) out.push({ text: text.slice(at, a) });
    out.push({ text: text.slice(a, b), match, head: match.start >= offset });
    at = b;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

export const LINE_HEIGHT = 1.35; // row height per font px
const ADVANCE = 0.6; // monospace glyph width per font px
const MIN_FONT = 9; // smaller is unreadable: scroll instead

// The terminal's font size, shrunk until `cols` x `rows` fit width x height.
export function fitFontSize(base, cols, rows, width, height) {
  const fit = Math.min(base, width / (Math.max(1, cols) * ADVANCE), height / (Math.max(1, rows) * LINE_HEIGHT));
  return Math.max(Math.min(MIN_FONT, base), Math.floor(fit * 2) / 2);
}
