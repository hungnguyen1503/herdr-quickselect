// Quick Select unit tests — pure helpers only (match, labels, resume, config), run with `node --test tests/quickselect.test.mjs`. No new deps.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  STRUCTURED,
  TOKENS,
  DEFAULT_ALPHABET,
  matchLine,
  findMatches,
  uniqueTargets,
} from "../mods/quickselect/match.js";
import { assignLabels, Typing, capacity } from "../mods/quickselect/labels.js";
import { buildResume, shellQuote } from "../mods/quickselect/resume.js";
import { DEFAULTS, mergeConfig, compileExtras } from "../mods/quickselect/config.js";

const DIGEST = "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const only = (name) => STRUCTURED.filter((p) => p[0] === name);

// ---------- structured set: every default + every extra from wezterm.lua ----------

test("url pattern matches a full http(s) URL", () => {
  const m = matchLine("log https://api.example.com/v1/items#top done", only("url"));
  assert.deepEqual(m.map((x) => x.text), ["https://api.example.com/v1/items#top"]);
});

test("unix path, git sha, ipv4+port, ipv6, hex, 4+ digit number match", () => {
  assert.equal(matchLine("p /srv/app/config.yaml", only("unix-path"))[0].text, "/srv/app/config.yaml");
  assert.equal(matchLine("commit deadbeef1234567 x", only("git-sha"))[0].text, "deadbeef1234567");
  assert.equal(matchLine("on 203.0.113.7:8080 now", only("ipv4"))[0].text, "203.0.113.7:8080");
  assert.equal(matchLine("v6 fe80::1:2:3 up", only("ipv6"))[0].text, "fe80::1:2:3");
  assert.equal(matchLine("addr 0xDEADBEEF here", only("hex"))[0].text, "0xDEADBEEF");
  assert.equal(matchLine("id 12345 ok", only("number"))[0].text, "12345");
});

test("colour, uuid, docker digest and diff a/b lines match", () => {
  assert.equal(matchLine("tint #c8d3f5 on", only("color"))[0].text, "#c8d3f5");
  assert.equal(
    matchLine("u 123e4567-e89b-12d3-a456-426614174000 x", only("uuid"))[0].text,
    "123e4567-e89b-12d3-a456-426614174000"
  );
  assert.equal(matchLine("img " + DIGEST + " ok", only("digest"))[0].text, DIGEST);
  assert.equal(matchLine("+++ b/src/old/app.js tail", only("diff-file"))[0].text, "b/src/old/app.js");
  assert.equal(matchLine("moved a/foo/b.c away", only("diff-file"))[0].text, "a/foo/b.c");
});

test("Windows drive path and UNC share match (wezterm.lua extras)", () => {
  assert.equal(matchLine("diag C:\\dir\\file.c:12:3 end", only("win-path"))[0].text, "C:\\dir\\file.c:12:3");
  assert.equal(
    matchLine("see \\\\filesrv\\share\\app.log now", only("unc-path"))[0].text,
    "\\\\filesrv\\share\\app.log"
  );
});

test("file.ext with optional :line:col matches the long-extension-first rule", () => {
  assert.equal(matchLine("src/parser.cpp", only("file-ext"))[0].text, "src/parser.cpp");
  assert.equal(matchLine("read app.conf first", only("file-ext"))[0].text, "app.conf");
  // A short extension must not cut a longer token: 'x.c' inside 'x.config'
  // stays unmatched, so no half-extension label ever appears.
  assert.deepEqual(matchLine("open app.config now", only("file-ext")), []);
});

test("MAC, ISO date-time, clock, kstamp, semver, UL-hex match (wezterm.lua extras)", () => {
  assert.equal(matchLine("nic 00:1A:2B:3C:4D:5E up", only("mac"))[0].text, "00:1A:2B:3C:4D:5E");
  assert.equal(
    matchLine("at 2026-09-02 23:11:00 today", only("iso-datetime"))[0].text,
    "2026-09-02 23:11:00"
  );
  assert.equal(matchLine("t 23:11:00,789 x", only("clock"))[0].text, "23:11:00,789");
  assert.equal(matchLine("[    0.123456] boot", only("kstamp"))[0].text, "[    0.123456]");
  assert.equal(matchLine("v1.2.3-rc1 out", only("semver"))[0].text, "1.2.3-rc1");
  assert.deepEqual(matchLine("2.0.0-rc1 and 3.4.5+build7", only("semver")).map((m) => m.text), [
    "2.0.0-rc1",
    "3.4.5+build7",
  ]);
  assert.equal(matchLine("flag 0x1234UL set", only("hex-ul"))[0].text, "0x1234UL");
});

// ---------- overlap rule ----------

test("leftmost-longest wins and nothing nests: iso beats inner clock and number", () => {
  const m = matchLine("stamp 2026-09-02 23:11:00 end", STRUCTURED);
  assert.deepEqual(m.map((x) => x.text), ["2026-09-02 23:11:00"]);
});

test("UL-hex wins over the plain hex and number candidates", () => {
  const m = matchLine("flag 0x1234UL end", STRUCTURED);
  assert.deepEqual(m.map((x) => x.text), ["0x1234UL"]);
});

test("url wins over inner unix path and number; adjacent matches coexist", () => {
  const m = matchLine("x https://api.example.com/v1/12345 y 9999", STRUCTURED);
  assert.deepEqual(m.map((x) => x.text), ["https://api.example.com/v1/12345", "9999"]);
});

// ---------- identical text → one label, bottom-first ----------

test("uniqueTargets dedupes identical text and orders bottom rows first", () => {
  const rows = [["top /tmp/shared and /tmp/only-top"], ["plain line"], ["low /tmp/shared /tmp/late"]];
  const matches = findMatches(rows, only("unix-path"));
  assert.equal(matches.length, 4);
  const texts = uniqueTargets(matches).map((t) => t.text);
  // Bottom row first, left-to-right within one row; the duplicate '/tmp/shared'
  // (rows 0 and 2) collapses to its lowest occurrence.
  assert.deepEqual(texts, ["/tmp/shared", "/tmp/late", "/tmp/only-top"]);
});

test("label order is nearest the bottom of the screen first", () => {
  const rows = [["top deadbeef1234567"], ["mid 203.0.113.7"], ["bot 00:1A:2B:3C:4D:5E"]];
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
  assert.equal(capacity(DEFAULT_ALPHABET), 26 * 26);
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
  assert.equal(matchLine("a 123x", ex)[0].text, "123x");
});

// ---------- every shape on one screen ----------

const SCREEN = [
  "url https://ci.example.com/builds/12345 tint #c8d3f5",
  "cfg /srv/app/settings.yaml at 2026-09-02 23:11:00",
  "win C:\\dir\\file.c:12:3 share \\\\filesrv\\app\\demo.log",
  "sha 1a2b3c4d5e6f7a8b9c0d " + DIGEST,
  "net 203.0.113.7:8080 flag 0x1234UL build 1.2.3-rc1",
  "nic 00:1A:2B:3C:4D:5E [    0.123456]",
  "id 123e4567-e89b-12d3-a456-426614174000 +++ b/src/old/app.js a/foo/b.c",
].map((row) => [row]);

test("structured set labels every real-world shape on a screen", () => {
  const found = new Set(findMatches(SCREEN, STRUCTURED).map((m) => m.text));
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

test("token mode offers non-English words whole", () => {
  assert.deepEqual(matchLine("café 中文目录 naïve-x", TOKENS).map((m) => m.text), ["café", "中文目录", "naïve-x"]);
});

test("more targets than the alphabet can label are dropped, not fatal", () => {
  assert.equal(assignLabels(texts(20), "abc").length, capacity("abc"));
});
