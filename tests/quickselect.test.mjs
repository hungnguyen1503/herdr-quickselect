// Quick Select unit tests — pure helpers only (match, labels, screen, resume,
// config), run with `node --test tests/quickselect.test.mjs`. No new deps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  STRUCTURED,
  TOKENS,
  DEFAULT_ALPHABET,
  stripAnsi,
  matchRow,
  findMatches,
  uniqueTargets,
} from "../mods/quickselect/match.js";
import { assignLabels, Typing, capacity } from "../mods/quickselect/labels.js";
import { parseScreen } from "../mods/quickselect/screen.js";
import { buildResume, shellQuote } from "../mods/quickselect/resume.js";
import { DEFAULTS, mergeConfig, compileExtras } from "../mods/quickselect/config.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(here, "fixtures", "hc-read-screen.json"), "utf8"));
const DIGEST = "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const only = (name) => STRUCTURED.filter((p) => p[0] === name);

// ---------- stripAnsi ----------

test("strips SGR colour escapes before matching", () => {
  assert.equal(stripAnsi("\x1b[31mred\x1b[0m text"), "red text");
  assert.equal(stripAnsi("no escapes"), "no escapes");
});

// ---------- structured set: every default + every extra from wezterm.lua ----------

test("url pattern matches a full http(s) URL", () => {
  const m = matchRow("log https://api.example.com/v1/items#top done", only("url"));
  assert.deepEqual(m.map((x) => x.text), ["https://api.example.com/v1/items#top"]);
});

test("unix path, git sha, ipv4+port, ipv6, hex, 4+ digit number match", () => {
  assert.equal(matchRow("p /srv/app/config.yaml", only("unix-path"))[0].text, "/srv/app/config.yaml");
  assert.equal(matchRow("commit deadbeef1234567 x", only("git-sha"))[0].text, "deadbeef1234567");
  assert.equal(matchRow("on 203.0.113.7:8080 now", only("ipv4"))[0].text, "203.0.113.7:8080");
  assert.equal(matchRow("v6 fe80::1:2:3 up", only("ipv6"))[0].text, "fe80::1:2:3");
  assert.equal(matchRow("addr 0xDEADBEEF here", only("hex"))[0].text, "0xDEADBEEF");
  assert.equal(matchRow("id 12345 ok", only("number"))[0].text, "12345");
});

test("colour, uuid, docker digest and diff a/b lines match", () => {
  assert.equal(matchRow("tint #c8d3f5 on", only("color"))[0].text, "#c8d3f5");
  assert.equal(
    matchRow("u 123e4567-e89b-12d3-a456-426614174000 x", only("uuid"))[0].text,
    "123e4567-e89b-12d3-a456-426614174000"
  );
  assert.equal(matchRow("img " + DIGEST + " ok", only("digest"))[0].text, DIGEST);
  assert.equal(matchRow("+++ b/src/old/app.js tail", only("diff-file"))[0].text, "b/src/old/app.js");
  assert.equal(matchRow("moved a/foo/b.c away", only("diff-file"))[0].text, "a/foo/b.c");
});

test("Windows drive path and UNC share match (wezterm.lua extras)", () => {
  assert.equal(matchRow("diag C:\\dir\\file.c:12:3 end", only("win-path"))[0].text, "C:\\dir\\file.c:12:3");
  assert.equal(
    matchRow("see \\\\filesrv\\share\\app.log now", only("unc-path"))[0].text,
    "\\\\filesrv\\share\\app.log"
  );
});

test("file.ext with optional :line:col matches the long-extension-first rule", () => {
  assert.equal(matchRow("src/parser.cpp", only("file-ext"))[0].text, "src/parser.cpp");
  assert.equal(matchRow("read app.conf first", only("file-ext"))[0].text, "app.conf");
  // A short extension must not cut a longer token: 'x.c' inside 'x.config'
  // stays unmatched, so no half-extension label ever appears.
  assert.deepEqual(matchRow("open app.config now", only("file-ext")), []);
});

test("MAC, ISO date-time, clock, kstamp, semver, UL-hex match (wezterm.lua extras)", () => {
  assert.equal(matchRow("nic 00:1A:2B:3C:4D:5E up", only("mac"))[0].text, "00:1A:2B:3C:4D:5E");
  assert.equal(
    matchRow("at 2026-09-02 23:11:00 today", only("iso-datetime"))[0].text,
    "2026-09-02 23:11:00"
  );
  assert.equal(matchRow("t 23:11:00,789 x", only("clock"))[0].text, "23:11:00,789");
  assert.equal(matchRow("[    0.123456] boot", only("kstamp"))[0].text, "[    0.123456]");
  assert.equal(matchRow("v1.2.3-rc1 out", only("semver"))[0].text, "1.2.3-rc1");
  assert.deepEqual(matchRow("2.0.0-rc1 and 3.4.5+build7", only("semver")).map((m) => m.text), [
    "2.0.0-rc1",
    "3.4.5+build7",
  ]);
  assert.equal(matchRow("flag 0x1234UL set", only("hex-ul"))[0].text, "0x1234UL");
});

// ---------- overlap rule ----------

test("leftmost-longest wins and nothing nests: iso beats inner clock and number", () => {
  const m = matchRow("stamp 2026-09-02 23:11:00 end", STRUCTURED);
  assert.deepEqual(m.map((x) => x.text), ["2026-09-02 23:11:00"]);
});

test("UL-hex wins over the plain hex and number candidates", () => {
  const m = matchRow("flag 0x1234UL end", STRUCTURED);
  assert.deepEqual(m.map((x) => x.text), ["0x1234UL"]);
});

test("url wins over inner unix path and number; adjacent matches coexist", () => {
  const m = matchRow("x https://api.example.com/v1/12345 y 9999", STRUCTURED);
  assert.deepEqual(m.map((x) => x.text), ["https://api.example.com/v1/12345", "9999"]);
});

// ---------- identical text → one label, bottom-first ----------

test("uniqueTargets dedupes identical text and orders bottom rows first", () => {
  const rows = ["top /tmp/shared and /tmp/only-top", "plain line", "low /tmp/shared /tmp/late"];
  const matches = findMatches(rows, only("unix-path"));
  assert.equal(matches.length, 4);
  const texts = uniqueTargets(matches).map((t) => t.text);
  // Bottom row first, left-to-right within one row; the duplicate '/tmp/shared'
  // (rows 0 and 2) collapses to its lowest occurrence.
  assert.deepEqual(texts, ["/tmp/shared", "/tmp/late", "/tmp/only-top"]);
});

test("label order is nearest the bottom of the screen first", () => {
  const rows = ["top deadbeef1234567", "mid 203.0.113.7", "bot 00:1A:2B:3C:4D:5E"];
  const targets = uniqueTargets(findMatches(rows, STRUCTURED));
  assert.deepEqual(targets.map((t) => t.row), [2, 1, 0]);
});

// ---------- label allocation ----------

function texts(n) {
  return Array.from({ length: n }, (_, i) => "tok" + i);
}

for (const n of [1, 26, 27, 200]) {
  test(`allocates ${n} prefix-free distinct labels on the default alphabet`, () => {
    const labels = assignLabels(texts(n), DEFAULT_ALPHABET).map((l) => l.label);
    assert.equal(labels.length, n);
    assert.equal(new Set(labels).size, n);
    for (const a of labels) for (const b of labels) assert.ok(a === b || !b.startsWith(a));
    if (n <= DEFAULT_ALPHABET.length) assert.ok(labels.every((l) => l.length === 1));
    else assert.ok(labels.every((l) => l.length === 2));
  });
}

test("capacity covers 26 singles, 650 pairs and 26 doubles", () => {
  assert.equal(capacity(DEFAULT_ALPHABET), 26 + 26 * 25 + 26);
});

// ---------- typed-input state machine ----------

test("typing narrows, fires on full labels and flags uppercase", () => {
  const t = new Typing(["a", "bb", "cd"]);
  assert.equal(t.press("b").kind, "narrow");
  assert.equal(t.buffer, "b");
  assert.deepEqual(t.press("b"), { kind: "fire", index: 1, upper: false });
  t.backspace();
  t.backspace();
  assert.equal(t.buffer, "");
  assert.equal(t.press("C").kind, "narrow"); // one upper letter: still a partial label
  assert.deepEqual(t.press("D"), { kind: "fire", index: 2, upper: true }); // all caps → UPPERCASE
  assert.deepEqual(t.press("a"), { kind: "fire", index: 0, upper: false }); // 1-char fires at once
});

test("wrong prefix dims instead of firing; backspace recovers", () => {
  const t = new Typing(["aa", "ab"]);
  assert.equal(t.press("z").kind, "dim");
  assert.equal(t.press("a").kind, "dim"); // "za" matches nothing
  t.backspace();
  t.backspace();
  assert.equal(t.buffer, "");
  assert.equal(t.press("a").kind, "narrow");
  assert.deepEqual(t.press("b"), { kind: "fire", index: 1, upper: false });
});

test("mixed case label is not UPPERCASE", () => {
  const t = new Typing(["ab"]);
  t.press("A");
  assert.equal(t.press("b").upper, false);
});

test("lit() marks chips for the typed prefix", () => {
  const t = new Typing(["ax", "by"]);
  t.press("a");
  assert.equal(t.lit("ax"), true);
  assert.equal(t.lit("by"), false);
});

// ---------- resume command builder ----------

test("builds omp --resume <token> unquoted and Enter-free", () => {
  const cmd = buildResume(["omp", "--resume"], "a1b2c3d4");
  assert.equal(cmd, "omp --resume a1b2c3d4");
  assert.ok(!cmd.includes("\n") && !cmd.includes("\r")); // Enter is the caller's flag, never here
});

test("token characters from the ident/number patterns never need quoting", () => {
  for (const tok of ["a1b2c3d4", "src/main.c", "ver-1.2", "3.14159"]) {
    assert.equal(shellQuote(tok), tok);
    assert.equal(buildResume(["omp", "--resume"], tok), "omp --resume " + tok);
  }
});

test("shell metacharacters in argv or token are single-quoted", () => {
  assert.equal(buildResume(["my tool", "--flag x"], "a b;rm"), "'my tool' '--flag x' 'a b;rm'");
  assert.equal(shellQuote("it's"), "'it'\\''s'");
});

// ---------- config ----------

test("mergeConfig keeps defaults for missing or malformed entries", () => {
  const c = mergeConfig({
    alphabet: 5,
    colors: { labelFg: "#fff" },
    resume: { argv: [], pressEnterOnUpper: "yes" },
  });
  assert.equal(c.alphabet, DEFAULTS.alphabet);
  assert.equal(c.colors.labelFg, "#fff");
  assert.equal(c.colors.labelBg, DEFAULTS.colors.labelBg);
  assert.deepEqual(c.resume.argv, DEFAULTS.resume.argv);
  assert.equal(c.resume.pressEnterOnUpper, true);
});

test("compileExtras skips invalid regexes and appends the rest", () => {
  const ex = compileExtras(["(", "\\d{3}x"]);
  assert.equal(ex.length, 1);
  assert.equal(matchRow("a 123x", ex)[0].text, "123x");
});

// ---------- screen parsing + fixture integration ----------

test("parses hc read --json output into screen rows", () => {
  const s = parseScreen(JSON.stringify({ complete: true, how: "screen", text: "a\nb\n" }));
  assert.deepEqual(s.rows, ["a", "b"]);
  assert.equal(s.how, "screen");
  assert.equal(s.complete, true);
  assert.equal(parseScreen("not json"), null);
  assert.equal(parseScreen({ text: 5 }), null);
});

test("fixture screen parses to 11 rows of the visible grid", () => {
  const s = parseScreen(fixture);
  assert.equal(s.rows.length, 11);
  assert.equal(s.rows[0], "$ kubectl get pods -n demo");
});

test("fixture: structured set labels every real-world shape on the screen", () => {
  const rows = parseScreen(fixture).rows.map(stripAnsi);
  const found = new Set(findMatches(rows, STRUCTURED).map((m) => m.text));
  for (const want of [
    "https://ci.example.com/builds/12345",
    "#c8d3f5",
    "/srv/app/settings.yaml",
    "2026-09-02 23:11:00",
    "C:\\dir\\file.c:12:3",
    "\\\\filesrv\\app\\demo.log",
    "1a2b3c4d5e6f7a8b9c0d",
    DIGEST,
    "203.0.113.7:8080",
    "0x1234UL",
    "1.2.3-rc1",
    "00:1A:2B:3C:4D:5E",
    "[    0.123456]",
    "123e4567-e89b-12d3-a456-426614174000",
    "b/src/old/app.js",
    "a/foo/b.c",
  ]) {
    assert.ok(found.has(want), "missing match: " + want);
  }
});

test("fixture: token mode finds the omp session id and labels it", () => {
  const rows = [parseScreen(fixture).rows[10]];
  const found = findMatches(rows, TOKENS);
  const texts = found.map((m) => m.text);
  assert.ok(texts.includes("a1b2c3d4"));
  assert.ok(texts.includes("3.14159"));
  const labeled = assignLabels(uniqueTargets(found).map((t) => t.text), DEFAULT_ALPHABET);
  assert.equal(new Set(labeled.map((l) => l.label)).size, labeled.length);
  const hit = labeled.find((l) => l.text === "a1b2c3d4");
  assert.ok(hit);
  assert.equal(buildResume(["omp", "--resume"], hit.text), "omp --resume a1b2c3d4");
});
