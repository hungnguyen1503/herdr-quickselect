// Chip text metrics and colour config. Run with `node --test tests/ui.test.mjs`.
import { test } from "node:test";
import assert from "node:assert/strict";

import { chipText } from "../mods/quickselect/geometry.js";
import { DEFAULTS, mergeConfig } from "../mods/quickselect/config.js";

// The chip's text line box (fontSize x lineHeight multiplier) must fit inside
// the chip box (one cell high), or the glyph is clipped out of view.
test("chip glyph line box fits inside the chip box at every chipFontScale", () => {
  const cellH = 15.5;
  for (const scale of [0.4, 0.88, 1, 2]) {
    const { fontSize, lineHeight } = chipText(cellH, scale);
    assert.ok(fontSize >= 8, "font too small at scale " + scale);
    assert.ok(fontSize * lineHeight <= cellH, "glyph line box exceeds chip at scale " + scale);
  }
});

test("colors.matchFg defaults to #c8d3f5 and merges user overrides", () => {
  assert.equal(DEFAULTS.colors.matchFg, "#c8d3f5");
  assert.equal(mergeConfig({ colors: { matchFg: "#ffffff" } }).colors.matchFg, "#ffffff");
  assert.equal(mergeConfig({ colors: { matchFg: 5 } }).colors.matchFg, "#c8d3f5");
});
