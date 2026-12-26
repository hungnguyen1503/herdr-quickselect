// Screen capture from terminalRows(): logical lines, the visible range, draw
// segments and font fit. Run with `node --test tests/capture.test.mjs`.
import { test } from "node:test";
import assert from "node:assert/strict";

import { visibleRange, captureLines, rowSegments, pieces, fitFontSize } from "../mods/quickselect/capture.js";
import { STRUCTURED, findMatches, matchesForMode } from "../mods/quickselect/match.js";

// A fake terminal shaped like Herdr's terminalRows: a string is a hard row,
// "…>" (trailing \u0001) wraps onto the next. Wide graphemes take one cell.
const WIDE = /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7a3]/u;
const cell = (ch) => ({ text: ch === " " ? "" : ch, wide: WIDE.test(ch) });
function terminal(rows) {
  const all = rows.map((r) => ({ wrapped: r.endsWith("\u0001"), cells: [...r.replace("\u0001", "")].map(cell) }));
  return (from, count) => ({ total: all.length, rows: all.slice(from, from + Math.min(count, 128)) });
}
const soft = (s) => s + "\u0001";
const texts = (lines) => lines.map((l) => l.join(""));

test("a soft-wrapped value is one match with its whole text", () => {
  const read = terminal([soft("see https://example.te"), soft("st/a/very/long/pa"), "th.html done"]);
  const { lines } = captureLines(read, 0, 3);
  assert.deepEqual(texts(lines), ["see https://example.test/a/very/long/path.html done"]);
  const [m] = findMatches(lines, STRUCTURED);
  assert.equal(m.text, "https://example.test/a/very/long/path.html");
  assert.deepEqual([m.line, m.row], [0, 0]);
});

test("hard line ends never join, even without padding", () => {
  const { lines } = captureLines(terminal(["/srv/one", "/srv/two"]), 0, 2);
  assert.deepEqual(findMatches(lines, STRUCTURED).map((m) => [m.text, m.row]), [["/srv/one", 0], ["/srv/two", 1]]);
});

test("a wrapped line cut by the view's top or bottom is captured whole", () => {
  const read = terminal(["old 1111", soft("/srv/app/"), soft("config/se"), "ttings.yaml", "below 2222"]);
  for (const [from, to] of [[2, 3], [3, 4], [1, 2]]) {
    const { lines } = captureLines(read, from, to);
    assert.deepEqual(texts(lines), ["/srv/app/config/settings.yaml"], `view ${from}..${to}`);
  }
});

test("rows outside the view are not offered", () => {
  const read = terminal(["above 1111", "shown 2222", "below 3333"]);
  assert.deepEqual(texts(captureLines(read, 1, 2).lines), ["shown 2222"]);
});

test("long history is read in pages of at most 128 rows", () => {
  const rows = Array.from({ length: 700 }, (_, i) => "row " + i);
  const read = terminal(rows);
  const seen = [];
  const { lines } = captureLines((from, count) => (seen.push(count), read(from, count)), 300, 600);
  assert.equal(lines.length, 300);
  assert.equal(lines[0][0], "row 300");
  assert.equal(lines.at(-1)[0], "row 599");
  assert.ok(seen.every((n) => n <= 128));
});

test("empty cells become spaces, padding and trailing blank rows are dropped", () => {
  const read = terminal(["a   b      ", "", "    "]);
  const { lines, cols } = captureLines(read, 0, 3);
  assert.deepEqual(lines, [["a   b"]]);
  assert.equal(cols, 5);
});

test("wide characters count two columns and never shift the matched text", () => {
  const { lines, cols } = captureLines(terminal(["中文 /srv/中文/file.txt"]), 0, 1);
  assert.equal(findMatches(lines, STRUCTURED)[0].text, "/srv/中文/file.txt");
  assert.equal(cols, 4 + 1 + 18);
});

test("a detached view yields null", () => {
  assert.equal(captureLines(() => null, 0, 10), null);
});

test("visibleRange follows the pane's scroll position, else the last screen", () => {
  assert.deepEqual(visibleRange({ offset: 40, len: 30, total: 500 }, 500, 30), { from: 40, to: 70 });
  assert.deepEqual(visibleRange(null, 500, 30), { from: 470, to: 500 });
  assert.deepEqual(visibleRange(null, 20, 30), { from: 0, to: 20 });
});

test("row segments split a match across rows and label only its first row", () => {
  const match = { start: 4, end: 12, text: "abcdefgh" };
  assert.deepEqual(rowSegments("see abcd", 0, [match]), [{ text: "see " }, { text: "abcd", match, head: true }]);
  assert.deepEqual(rowSegments("efgh end", 8, [match]), [{ text: "efgh", match, head: false }, { text: " end" }]);
  assert.deepEqual(rowSegments("untouched", 20, [match]), [{ text: "untouched" }]);
});

test("wrap pieces lose nothing and never split a combining or joined cluster", () => {
  const text = "  cafe\u0301 1234567\u0301 👨\u200d👩\u200d👧 中文目录/file.txt   end";
  const out = pieces(text);
  assert.equal(out.join(""), text);
  assert.ok(out.every((p) => !/^[\p{M}\u200d]/u.test(p)));
  assert.ok(out.every((p) => !p.endsWith("\u200d")));
});

test("font shrinks to fit the dialog but not below the readable floor", () => {
  assert.equal(fitFontSize(14, 80, 24, 1000, 700), 14);
  const narrow = fitFontSize(14, 170, 24, 1000, 700);
  assert.ok(narrow < 14 && narrow * 0.6 * 170 <= 1000);
  assert.equal(fitFontSize(14, 400, 24, 600, 700), 9);
});

test("non-English file names and URLs are copied whole", () => {
  for (const value of ["café_notes.txt", "报告v2.md", "src/résumé.md:3", "https://en.wikipedia.org/wiki/Café"]) {
    assert.deepEqual(findMatches([["see " + value + " now"]], STRUCTURED).map((m) => m.text), [value]);
  }
});

test("token mode keeps digit-led session ids whole", () => {
  const id = "01a1f434-34ac-7518-8f39-a4650dd37054";
  const found = matchesForMode([["session " + id + "  short 1a2b3c4d"]], "resume").map((m) => m.text);
  assert.deepEqual(found, ["session", id, "short", "1a2b3c4d"]);
});
