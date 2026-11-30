// Geometry unit tests — pure math plus the spike-5 calibration target.
// Run with `node --test tests/geometry.test.mjs`.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_INSETS,
  paddingOf,
  nodePx,
  findNode,
  mergeState,
  mainRect,
  gridRect,
  cellRect,
} from "../mods/quickselect/geometry.js";
import { mergeConfig, DEFAULTS } from "../mods/quickselect/config.js";

// The engineer's live "Customized" layout, reduced to what the math reads.
// Sizes as the app reports them (sidebar was dragged to 429; tabs wrap into
// two rows = 107). Viewport = the shot's 1840×1080.
const LIVE = {
  id: "root",
  type: "row",
  divider: { width: 1.0 },
  children: [
    { id: "sidebar", type: "column", size: { px: 429.0 }, min: 44.0, max: 480.0 },
    {
      id: "work",
      type: "column",
      children: [
        { id: "tabs", type: "block", size: { px: 107.0 } },
        {
          id: "work-body",
          type: "row",
          padding: 8.0,
          gap: 8.0,
          children: [
            { id: "main", type: "block", size: { weight: 1 } },
            { id: "panel", type: "column", size: { px: 368.0 }, hidden: true },
          ],
        },
        { id: "status", type: "block", size: { px: 28.0 } },
      ],
    },
  ],
};
const VP = { width: 1840, height: 1080 };

// ---------- mainRect ----------

test("mainRect: sidebar + divider + padding, tabs above, status below, hidden panel", () => {
  assert.deepEqual(mainRect(LIVE, VP), { x: 438, y: 115, w: 1394, h: 929 });
});

test("mainRect: visible panel takes its width and the gap from the right", () => {
  const withPanel = mergeState(LIVE, { panel: { hidden: false } });
  const r = mainRect(withPanel, VP);
  assert.equal(r.x, 438);
  assert.equal(r.w, 1840 - 8 - (368 + 8) - 438);
});

test("mainRect: sidebar on the right of work reserves the right edge instead", () => {
  const flipped = {
    ...LIVE,
    children: [LIVE.children[1], LIVE.children[0]],
  };
  const r = mainRect(flipped, VP);
  assert.equal(r.x, 8);
  assert.equal(r.w, 1840 - (429 + 1) - 8 - 8);
});

test("mainRect: [vertical, horizontal] padding splits the axes", () => {
  const padded = structuredClone(LIVE);
  padded.children[1].children[1].padding = [10, 20];
  const r = mainRect(padded, VP);
  assert.equal(r.x, 429 + 1 + 20);
  assert.equal(r.y, 107 + 10);
});

test("paddingOf and nodePx ignore junk", () => {
  assert.deepEqual(paddingOf({ padding: 4 }), [4, 4]);
  assert.deepEqual(paddingOf({ padding: [1, 2] }), [1, 2]);
  assert.deepEqual(paddingOf({ padding: [1, "x"] }), [0, 0]);
  assert.deepEqual(paddingOf(null), [0, 0]);
  assert.equal(nodePx({ size: { weight: 2 } }), null);
  assert.equal(nodePx({ size: { px: 12 } }), 12);
});

// ---------- mergeState ----------

test("mergeState applies persisted px sizes and hidden flags; idempotent", () => {
  const base = structuredClone(LIVE);
  // base has sidebar 429 already; state drags it to 500 and hides status
  const merged = mergeState(base, {
    sidebar: { size: { px: 500 } },
    status: { hidden: true },
  });
  assert.equal(nodePx(findNode(merged, "sidebar")), 500);
  assert.equal(findNode(merged, "status").hidden, true);
  // applying the merged tree again with the same state changes nothing
  const again = mergeState(merged, { sidebar: { size: { px: 500 } }, status: { hidden: true } });
  assert.equal(nodePx(findNode(again, "sidebar")), 500);
  // the original tree is untouched
  assert.equal(nodePx(findNode(base, "sidebar")), 429);
});

test("mergeState: no state → same tree", () => {
  assert.equal(mergeState(LIVE, null), LIVE);
  assert.equal(mergeState(LIVE, {}), LIVE);
});

// ---------- gridRect + the spike-5 calibration ----------

test("gridRect on the live layout matches the screenshot calibration", () => {
  const g = gridRect(LIVE, VP, 146, 52);
  // Calibrated against .tmp/live2.png (see docs/design.md "Spike 5"):
  // text grid x 482.5→1830.5, row0 top 151.5, cellH 17.041, cellW ~9.23.
  assert.ok(Math.abs(g.x - 482.5) < 1, "originX " + g.x);
  assert.ok(Math.abs(g.y - 151.5) < 1, "originY " + g.y);
  assert.ok(Math.abs(g.cellW - 9.23) < 0.05, "cellW " + g.cellW);
  assert.ok(Math.abs(g.cellH - 17.041) < 0.05, "cellH " + g.cellH);
  assert.equal(g.cols, 146);
  assert.equal(g.rows, 52);
  assert.equal(g.x + g.w, 1832 - DEFAULT_INSETS.right);
});

test("gridRect: insets override replaces single sides only", () => {
  const g = gridRect(LIVE, VP, 146, 52, { left: 10 });
  assert.equal(g.x, 438 + 10);
  assert.equal(g.cellH, (929 - DEFAULT_INSETS.top - DEFAULT_INSETS.bottom) / 52);
});

test("gridRect: refuses to guess without viewport or grid size", () => {
  assert.equal(gridRect(LIVE, null, 146, 52), null);
  assert.equal(gridRect(LIVE, VP, 0, 52), null);
  assert.equal(gridRect(null, VP, 80, 24), null);
  // a viewport smaller than the chrome leaves no grid
  assert.equal(gridRect(LIVE, { width: 200, height: 300 }, 80, 24), null);
});

test("gridRect: 1×1 grid", () => {
  const g = gridRect(LIVE, VP, 1, 1);
  assert.equal(g.cellW, g.w);
  assert.equal(g.cellH, g.h);
});

// ---------- cellRect ----------

test("cellRect maps cells to overlay-local pixels", () => {
  const g = gridRect(LIVE, VP, 146, 52);
  const c0 = cellRect(g, 0, 0, 1);
  assert.deepEqual(c0, { left: 0, top: 0, width: Math.round(g.cellW), height: Math.round(g.cellH) });
  const mid = cellRect(g, 10, 20, 5);
  assert.equal(mid.left, Math.round(20 * g.cellW));
  assert.equal(mid.top, Math.round(10 * g.cellH));
  assert.equal(mid.width, Math.round(5 * g.cellW));
});

test("cellRect clamps into the grid: negative, far right, last row, wide spans", () => {
  const g = gridRect(LIVE, VP, 10, 5);
  assert.equal(cellRect(g, 0, -3).left, 0);
  assert.equal(cellRect(g, 99, 0).top, Math.round(4 * g.cellH));
  const edge = cellRect(g, 4, 9, 7); // one cell left at the right edge
  assert.equal(edge.left, Math.round(9 * g.cellW));
  assert.equal(edge.width, Math.round(1 * g.cellW));
  assert.ok(edge.left + edge.width <= Math.round(g.w) + 1);
});

// ---------- config: the new keys ----------

test("mergeConfig validates insets and chipFontScale, keeping defaults for junk", () => {
  const c = mergeConfig({ insets: { left: -4, top: 20, bottom: 9999 }, chipFontScale: "big" });
  assert.equal(c.insets.left, DEFAULT_INSETS.left);
  assert.equal(c.insets.top, 20);
  assert.equal(c.insets.bottom, DEFAULT_INSETS.bottom); // clamped by range
  assert.equal(c.chipFontScale, DEFAULTS.chipFontScale);
  const ok = mergeConfig({ insets: { left: 30, right: 4, top: 40, bottom: 8 }, chipFontScale: 1 });
  assert.deepEqual(ok.insets, { left: 30, right: 4, top: 40, bottom: 8 });
  assert.equal(ok.chipFontScale, 1);
});
