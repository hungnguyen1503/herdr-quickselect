// Quick Select matching. Pure, dependency-free; unit-tested in tests/quickselect.test.mjs.
//
// Rules (docs/design.md):
//   * ANSI styling is stripped before matching, so hint chips stay readable on
//     coloured output (WezTerm's `quick_select_remove_styling` equivalent).
//   * Matches never span rows.
//   * Overlap: leftmost-longest wins within a row; on equal spans the earlier
//     pattern in the list wins; nested or partially overlapping candidates are
//     dropped.
//   * Identical matched texts share one label (`uniqueTargets`).

export const DEFAULT_ALPHABET = "asdfqwerzxcvjklmiuopghtybn"; // WezTerm default, 26 letters

// CSI + OSC + Fe escape sequences. Enough for SGR colours and window titles.
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

export function stripAnsi(text) {
  return text.replace(ANSI, "");
}

// [name, RegExp] pairs. Order is tie-break priority: earlier wins equal spans.
// 1–11: WezTerm built-in defaults documented in docs/design.md.
// 12–20: the engineer's `quick_select_patterns` from dotfiles/wezterm/wezterm.lua,
// translated Lua→JS verbatim (character classes identical).
// HERDR worker, run, terminal and pane ids. Listed last in STRUCTURED so the
// url/path patterns win equal spans; resume mode drops them (matchesForMode).
export const HERDR = [
  ["herdr-worker", /(?<![\w.-])[A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*\.(?:[A-Za-z0-9_]*-[A-Za-z0-9_-]*|[A-Za-z0-9_]{3,})(?![\w-]|\.[\w-])/],
  ["herdr-run", /\b[A-Za-z0-9][A-Za-z0-9_-]*-[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}-[0-9]{3}Z\b/],
  ["herdr-terminal", /(?<![\w-])t(?=[a-z0-9]*[0-9])[a-z0-9]{3,}(?![\w-])/],
  ["herdr-pane", /(?<![\w-])p[0-9a-f]{16,}(?![\w-])/],
];

export const STRUCTURED = [
  ["url", /\bhttps?:\/\/\S+[\w/#-]/],
  ["unix-path", /(?:\/[A-Za-z0-9._-]+)+/],
  ["git-sha", /\b[0-9a-fA-F]{7,40}\b/],
  ["ipv4", /\b[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\b(?::[0-9]+)?/],
  ["ipv6", /\b(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}\b/],
  ["hex", /\b0[xX][0-9a-fA-F]+\b/],
  ["number", /\b[0-9]{4,}\b/],
  ["color", /#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/],
  ["uuid", /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/],
  ["digest", /\bsha256:[0-9a-f]{64}\b/],
  ["diff-file", /(?<![\w./\\-])[ab]\/[^\s"'<>|]+/],
  ["win-path", /[A-Za-z]:[\\/][^\s"<>|]*/],
  ["unc-path", /\\\\[^\s"<>/\\]+(?:\\[^\s"<>/\\]+)*/],
  ["file-ext", /[\w.\-/\\]+\.(?:hpp|cpp|cc|md|json|toml|yaml|yml|lua|py|rs|sh|bash|zsh|ps1|csv|txt|log|ini|conf|cfg|xml|html|css|js|ts|mk|dts|dtsi|h|c)(?::[0-9]+){0,2}(?![\w-])/],
  ["mac", /(?<![0-9A-Za-z_:-])(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}(?![0-9A-Za-z_:-])/],
  ["iso-datetime", /[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.,][0-9]+)?/],
  ["clock", /(?<![0-9:])[0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.,][0-9]+)?/],
  ["kstamp", /\[\s*[0-9]+\.[0-9]+\s*\]/],
  ["semver", /(?<![0-9])[0-9]+\.[0-9]+\.[0-9]+(?:[-+][\w.]+)?(?![\w-])/],
  ["hex-ul", /0[xX][0-9a-fA-F]+[uUlL]{0,3}(?![0-9A-Za-z])/],
  ...HERDR,
];

// Token mode (`ctrl-shift-q`): the two `CTRL|SHIFT q` patterns of wezterm.lua —
// label every word/identifier/number the structured set misses.
export const TOKENS = [
  ["ident", /[A-Za-z_][A-Za-z0-9_]*(?:[.\\/-][A-Za-z0-9_]+)*/],
  ["number", /[0-9]+(?:\.[0-9]+)*/],
];

export function isHerdrId(text) {
  return HERDR.some(([, re]) => {
    const m = text.match(re);
    return m !== null && m[0] === text;
  });
}

// Matches for one mode. open: structured shapes. resume: every token, minus
// HERDR ids, since `omp --resume <worker>` would be a nonsense command.
export function matchesForMode(rows, mode, extras = []) {
  if (mode === "resume") return findMatches(rows, TOKENS.concat(extras)).filter((m) => !isHerdrId(m.text));
  return findMatches(rows, STRUCTURED.concat(extras));
}

// One row → non-overlapping, leftmost-longest matches:
// [{ pattern, row, start, len, text }] (row filled by the caller via findMatches).
export function matchRow(text, patterns) {
  const cands = [];
  for (let pi = 0; pi < patterns.length; pi++) {
    const re = patterns[pi][1];
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
    for (const m of text.matchAll(g)) {
      if (!m[0]) continue;
      cands.push({ pattern: patterns[pi][0], pi, start: m.index, end: m.index + m[0].length, text: m[0] });
    }
  }
  cands.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start) || a.pi - b.pi);
  const out = [];
  let lastEnd = 0;
  for (const c of cands) {
    if (c.start < lastEnd) continue; // overlaps (incl. nested) the accepted match
    out.push({ pattern: c.pattern, start: c.start, len: c.end - c.start, text: c.text });
    lastEnd = c.end;
  }
  return out;
}

// rows: array of ANSI-stripped strings → flat match list with row indices.
export function findMatches(rows, patterns) {
  const all = [];
  for (let r = 0; r < rows.length; r++) {
    for (const m of matchRow(rows[r], patterns)) all.push({ ...m, row: r });
  }
  return all;
}

// Unique matched texts, bottom-of-screen first (later row wins; same row: leftmost),
// each entry { text, row, start }: the position whose label ordering it establishes.
export function uniqueTargets(matches) {
  const byText = new Map();
  for (const m of matches) {
    const cur = byText.get(m.text);
    if (!cur || m.row > cur.row || (m.row === cur.row && m.start < cur.start)) {
      byText.set(m.text, { text: m.text, row: m.row, start: m.start });
    }
  }
  return [...byText.values()].sort((a, b) => b.row - a.row || a.start - b.start);
}
