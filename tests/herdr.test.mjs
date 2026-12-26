// HERDR id patterns and the per-mode match set. Run with `node --test tests/herdr.test.mjs`.
import { test } from "node:test";
import assert from "node:assert/strict";

import { HERDR, STRUCTURED, isHerdrId, matchLine, matchesForMode } from "../mods/quickselect/match.js";

const named = (name) => HERDR.filter(([n]) => n === name);
const texts = (name, row) => matchLine(row, named(name)).map((m) => m.text);

test("worker label <chief>.<worker> matches", () => {
  assert.deepEqual(texts("herdr-worker", "idle: bunny-chief-1.build-publish"), ["bunny-chief-1.build-publish"]);
});

test("run id <repo>-<date>T<time>-<ms>Z matches", () => {
  assert.deepEqual(texts("herdr-run", "run herdr-quickselect-2026-11-30T16-11-47-470Z ok"), [
    "herdr-quickselect-2026-11-30T16-11-47-470Z",
  ]);
});

test("terminal id t[a-z0-9]{3,} matches", () => {
  assert.deepEqual(texts("herdr-terminal", "term t1a2b3 idle"), ["t1a2b3"]);
});

test("pane id p[0-9a-f]{16,} matches", () => {
  assert.deepEqual(texts("herdr-pane", "pane p0123456789abcdef focus"), ["p0123456789abcdef"]);
});

test("near-misses file.c and 1.2.3 match no HERDR pattern", () => {
  assert.deepEqual(matchLine("file.c", HERDR), []);
  assert.deepEqual(matchLine("1.2.3", HERDR), []);
  assert.deepEqual(matchLine("1.2.3-rc1", HERDR), []);
});

test("a unix path is never split into a worker match", () => {
  const ms = matchLine("/srv/bunny-chief-1.build-publish/out", STRUCTURED);
  assert.deepEqual(
    ms.map((m) => m.pattern),
    ["unix-path"]
  );
});

test("isHerdrId is true only for a whole HERDR id", () => {
  assert.equal(isHerdrId("bunny-chief-1.build-publish"), true);
  assert.equal(isHerdrId("p0123456789abcdef"), true);
  assert.equal(isHerdrId("omp"), false);
});

const SCREEN = [
  ["worker bunny-chief-1.build-publish run herdr-quickselect-2026-11-30T16-11-47-470Z pane p0123456789abcdef"],
];

test("open mode labels worker, run and pane ids on the screen", () => {
  const found = matchesForMode(SCREEN, "open").map((m) => m.text);
  assert.ok(found.includes("bunny-chief-1.build-publish"));
  assert.ok(found.includes("herdr-quickselect-2026-11-30T16-11-47-470Z"));
  assert.ok(found.includes("p0123456789abcdef"));
});

test("resume mode offers none of the same screen's HERDR ids", () => {
  const found = matchesForMode(SCREEN, "resume").map((m) => m.text);
  assert.ok(found.includes("worker"));
  for (const id of ["bunny-chief-1.build-publish", "herdr-quickselect-2026-11-30T16-11-47-470Z", "p0123456789abcdef"]) {
    assert.ok(!found.includes(id), "resume offered " + id);
  }
});
