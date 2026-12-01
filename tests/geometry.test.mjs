// geometry.js unit tests — pure math, design pixels throughout.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_INSETS,
  DEFAULT_CELL_RATIOS,
  nodePx,
  paddingOf,
  findNode,
  mergeState,
  mainRect,
  paneChrome,
  gridRect,
  cellRect,
  chipRect,
  solvePitch,
} from "../mods/quickselect/geometry.js";
import { mergeConfig } from "../mods/quickselect/config.js";

// The Customized layout on this machine, reduced to what the math reads:
// sidebar 430 | work column [work-body(pad 8)[tabs 34? -> main]... status 28].
const TREE = {
  id: "root",
  type: "row",
  divider: { width: 1 },
  children: [
    {
      id: "sidebar",
      type: "column",
      size: { px: 430 },
      children: [{ id: "spaces", type: "block" }],
    },
    {
      id: "work",
      type: "column",
      children: [
        {
          id: "work-body",
          type: "row",
          padding: 8,
          gap: 8,
          children: [
            {
              id: "main",
              type: "column",
              children: [{ id: "tabs", type: "block", size: { px: 39 } }],
            },
            { id: "panel", type: "column", size: { px: 368 }, hidden: true },
          ],
        },
        { id: "status", type: "block", size: { px: 28 } },
      ],
    },
  ],
};

// Real inputs from the live app 2026-11-30 (maximized 1840x1080, zoom 1.1,
// Caskaydia Cove Nerd Font, laptop dpi 96, 146x54 grid).
const VP_DEVICE = { width: 1840, height: 1080 };
const ZOOM = 1.1;
const VP_DESIGN = { width: VP_DEVICE.width / ZOOM, height: VP_DEVICE.height / ZOOM };
const FONT = { font_size: 13.7273, zoom: ZOOM, terminal_line_height: 1, terminal_cell_width: 1, terminal_padding: [14, 12] };
const FONT_NOPAD = { font_size: 13.7273, zoom: ZOOM, terminal_line_height: 1, terminal_cell_width: 1 };

const gridTree = () => {
  // tabs lives inside the main column: findNode walks, mainRect reads it.
  const t = JSON.parse(JSON.stringify(TREE));
  const body = t.children[1].children[0];
  body.children[0].children = [{ id: "tabs", type: "block", size: { px: 39 } }];
  return t;
};

test("nodePx reads px sizes, ignores weight", () => {
  assert.equal(nodePx({ size: { px: 240 } }), 240);
  assert.equal(nodePx({ size: { weight: 2 } }), null);
  assert.equal(nodePx(null), null);
});

test("paddingOf normalizes number / pair / missing", () => {
  assert.deepEqual(paddingOf({ padding: 8 }), [8, 8]);
  assert.deepEqual(paddingOf({ padding: [4, 12] }), [4, 12]);
  assert.deepEqual(paddingOf({}), [0, 0]);
  assert.deepEqual(paddingOf({ padding: [1, 2, 3] }), [0, 0]);
});

test("findNode walks by id, depth-capped", () => {
  assert.equal(findNode(TREE, "status").type, "block");
  assert.equal(findNode(TREE, "nope"), null);
});

test("mergeState applies click-state patches by id", () => {
  const patched = mergeState(TREE, { sidebar: { size: { px: 500 }, hidden: true } });
  assert.equal(patched.children[0].size.px, 500);
  assert.equal(patched.children[0].hidden, true);
  assert.equal(TREE.children[0].size.px, 430); // original untouched
  assert.equal(mergeState(TREE, null), TREE);
});

test("mainRect: sidebar + divider + padding on the left, tabs above, status below", () => {
  const m = mainRect(TREE, VP_DESIGN);
  assert.ok(m);
  assert.equal(m.x, 430 + 1 + 8);
  assert.equal(m.y, 39 + 8); // tabs 39 + padV = live main.y 47
  assert.ok(Math.abs(m.w - (VP_DESIGN.width - 439 - 8)) < 1e-9);
  assert.ok(Math.abs(m.h - (VP_DESIGN.height - 28 - 8 - m.y)) < 1e-9);
});

test("mainRect fails loud without a usable viewport — never defaults", () => {
  assert.equal(mainRect(TREE, null), null);
  assert.equal(mainRect(TREE, { width: 0, height: 900 }), null);
  assert.equal(mainRect(TREE, { width: NaN, height: 900 }), null);
  assert.equal(mainRect(TREE, { width: 1840 }), null);
  assert.equal(mainRect(null, VP_DESIGN), null);
});

test("sidebar hidden frees its width; sidebar on the right clips the work column", () => {
  const hidden = JSON.parse(JSON.stringify(TREE));
  hidden.children[0].hidden = true;
  assert.equal(mainRect(hidden, VP_DESIGN).x, 8);

  const flipped = JSON.parse(JSON.stringify(TREE));
  flipped.children = [flipped.children[1], flipped.children[0]];
  const m = mainRect(flipped, VP_DESIGN);
  assert.equal(m.x, 8);
  assert.ok(Math.abs(m.w - (VP_DESIGN.width - 431 - 8 - 8)) < 1e-9); // x=8, right=vw-431-8
});

test("panel shown on the right subtracts from main", () => {
  const shown = JSON.parse(JSON.stringify(TREE));
  shown.children[1].children[0].children[1].hidden = false;
  const m = mainRect(shown, VP_DESIGN);
  assert.ok(Math.abs(m.w - (VP_DESIGN.width - 439 - 8 - 368 - 8)) < 1e-9);
});

test("gridRect: pitch is the integer device px the terminal lays out", () => {
  const g = gridRect(gridTree(), VP_DESIGN, FONT, 146, 54, DEFAULT_INSETS, DEFAULT_CELL_RATIOS);
  assert.ok(g, "live inputs must produce a grid");
  // 146 cols and 54 rows across this span pin 9 and 17 device px exactly.
  assert.deepEqual(g.pitchDevice, { w: 9, h: 17 });
  assert.ok(Math.abs(g.cellW * ZOOM - 9) < 1e-9);
  assert.ok(Math.abs(g.cellH * ZOOM - 17) < 1e-9);
  // origin: sidebar 430 + divider 1 + pad 8 + left inset 0 + padding h 14 (index 0); tabs 34 + 8 + top 35.4 + padding v 12 (index 1)
  assert.ok(Math.abs(g.x - 453) < 0.5);
  assert.ok(Math.abs(g.y - 94.4) < 0.3, "y0 design must be 94.4 (35.4 + padding index 1 = 12), got " + g.y);
});

test("gridRect: half-cell accuracy at the far column (v1.1 gutter regression)", () => {
  const g = gridRect(gridTree(), VP_DESIGN, FONT, 146, 54, DEFAULT_INSETS, DEFAULT_CELL_RATIOS);
  // Chip at col 85 must land at the device grid origin (451 x 1.1) + 85 x 9.0
  // device pitch, within half a cell (4.5 device px).
  const devX = (designLocalX) => g.x * ZOOM + designLocalX * ZOOM;
  const devY = (row) => g.y * ZOOM + row * g.cellH * ZOOM;
  const col85 = devX(cellRect(g, 0, 85).left);
  assert.ok(Math.abs(col85 - (451 * ZOOM + 85 * 9.0)) <= 4.5, `col85 at ${col85}`);
  const col145 = devX(cellRect(g, 0, 145).left);
  assert.ok(Math.abs(col145 - (451 * ZOOM + 145 * 9.0)) <= 4.5, `col145 at ${col145}`);
  assert.ok(Math.abs(devY(8) - (106 + 8 * 17.0)) <= 8.5, `row8 at ${devY(8)}`);
});

test("gridRect: stale or missing viewport fails instead of drawing at the gutter", () => {
  // Viewport captured before the window was restored to 1248 device px:
  // the 146-column grid no longer fits the main block -> null, not a guess.
  const stale = { width: 1248 / ZOOM, height: 681 / ZOOM };
  assert.equal(gridRect(gridTree(), stale, FONT, 146, 54), null);
  assert.equal(gridRect(gridTree(), null, FONT, 146, 54), null);
  assert.equal(gridRect(gridTree(), VP_DESIGN, {}, 146, 54), null); // no font_size
  assert.equal(gridRect(gridTree(), VP_DESIGN, FONT, 146, 54, DEFAULT_INSETS, {}), null);
  assert.equal(gridRect(gridTree(), VP_DESIGN, FONT, 0, 54), null);
});

test("window grows, rewrapped terminal: pitch and origin must not drift", () => {
  // Wider window (2560 device) at the same font: 226 cols x 9 device px fill it.
  const vp2 = { width: 2560 / ZOOM, height: VP_DEVICE.height / ZOOM };
  const g146 = gridRect(gridTree(), VP_DESIGN, FONT, 146, 54);
  const g226 = gridRect(gridTree(), vp2, FONT, 226, 54);
  assert.ok(g226, "226 cols fit a 2560px window");
  assert.equal(g146.pitchDevice.w, g226.pitchDevice.w);
  assert.ok(Math.abs(g146.x - g226.x) < 1e-9);
  // col 225 device x is exactly origin + 225 x 9 device px: no accumulated error.
  const devX = g226.x * ZOOM + cellRect(g226, 0, 225).left * ZOOM;
  assert.ok(Math.abs(devX - (g226.x * ZOOM + 225 * 9)) < 1e-9, "devX " + devX);
});

test("gridRect: reported cols override the font-ratio estimate", () => {
  // terminal_cell_width 1.1 predicts a 9.9 px pitch, but 146 cols across this
  // span means 9 px: the measured bracket wins over the multiplier.
  const g = gridRect(gridTree(), VP_DESIGN, { ...FONT, terminal_cell_width: 1.1 }, 146, 54);
  assert.ok(g);
  assert.equal(g.pitchDevice.w, 9);
});


test("cellRect is overlay-local and clamps to the grid", () => {
  const g = gridRect(gridTree(), VP_DESIGN, FONT, 146, 54);
  const c = cellRect(g, 3, 10, 20);
  assert.equal(c.left, 10 * g.cellW);
  assert.equal(c.top, 3 * g.cellH);
  assert.equal(c.width, 20 * g.cellW);
  assert.equal(c.height, g.cellH);
  assert.equal(cellRect(g, 0, 140, 50).width, 6 * g.cellW);
  assert.equal(cellRect(g, 0, 146, 5).width, 0);
});

test("chipRect keeps a minimum of one cell", () => {
  const g = gridRect(gridTree(), VP_DESIGN, FONT, 146, 54);
  assert.equal(chipRect(g, 1, 5, 1).width, g.cellW);
  assert.equal(chipRect(g, 1, 5, 0).width, g.cellW);
});

test("gridRect: terminal_padding shifts the grid by its horizontal and vertical parts", () => {
  const base = gridRect(gridTree(), VP_DESIGN, FONT_NOPAD, 146, 54);
  const num = gridRect(gridTree(), VP_DESIGN, { ...FONT_NOPAD, terminal_padding: 12 }, 146, 54);
  const arr = gridRect(gridTree(), VP_DESIGN, { ...FONT_NOPAD, terminal_padding: [14, 12] }, 146, 54);
  assert.ok(base && num && arr);
  assert.ok(Math.abs(num.x - base.x - 12) < 1e-9 && Math.abs(num.y - base.y - 12) < 1e-9, "number pads both axes");
  assert.ok(Math.abs(arr.x - base.x - 14) < 1e-9, "[h,v] horizontal (index 0) shifts x");
  assert.ok(Math.abs(arr.y - base.y - 12) < 1e-9, "[h,v] vertical (index 1) shifts y");
});

test("gridRect: terminal_padding array order is [horizontal, vertical]", () => {
  const base = gridRect(gridTree(), VP_DESIGN, FONT_NOPAD, 100, 54);
  const p = gridRect(gridTree(), VP_DESIGN, { ...FONT_NOPAD, terminal_padding: [40, 8] }, 100, 54);
  assert.ok(base && p);
  assert.ok(Math.abs(p.x - base.x - 40) < 1e-9, "index 0 shifts x by 40");
  assert.ok(Math.abs(p.y - base.y - 8) < 1e-9, "index 1 shifts y by 8");
});

test("gridRect: absent terminal_padding adds nothing; malformed padding fails loud", () => {
  const absent = gridRect(gridTree(), VP_DESIGN, FONT_NOPAD, 146, 54);
  assert.ok(Math.abs(absent.x - 439) < 1e-9);
  assert.ok(Math.abs(absent.y - 82.4) < 1e-9, "main.y 47 + default top 35.4");
  assert.equal(gridRect(gridTree(), VP_DESIGN, { ...FONT_NOPAD, terminal_padding: "12" }, 146, 54), null);
  assert.equal(gridRect(gridTree(), VP_DESIGN, { ...FONT_NOPAD, terminal_padding: [1] }, 146, 54), null);
});

test("solvePitch: zoom 1.0 / 1.1 / 1.2 spans pin one integer device pitch", () => {
  // Each span is what the terminal lays out: n cells of pitch p plus a
  // remainder e < p. The solver must recover p, whatever the ratio seed says.
  assert.equal(solvePitch(1000, 125, 8.1815), 8); // zoom 1.0, pitch 8, e 0
  assert.equal(solvePitch(1317, 146, 8.9996), 9); // zoom 1.1, pitch 9, e 3
  assert.equal(solvePitch(1205, 120, 9.8161), 10); // zoom 1.2, pitch 10, e 5
  assert.equal(solvePitch(1205, 120, 9.4), 10, "a wrong seed cannot move the pinned pitch");
});

test("solvePitch: no integer fits the span -> fail loud, never a guessed pitch", () => {
  assert.equal(solvePitch(1300, 146, 9), null, "146 x 9 = 1314 does not fit 1300");
  assert.equal(solvePitch(1000, 0, 9), null);
  assert.equal(solvePitch(0, 10, 9), null);
});

// ---------- Root Cause 2: recursive mainRect, paneChrome, centering, insetsOverrides ----------

const terminalsLayout = () => ({
  id: "root",
  type: "column",
  padding: [6, 6],
  gap: 8,
  children: [
    { id: "tabs", type: "block", size: { px: 38 } },
    {
      id: "main",
      type: "block",
      content: {
        tab: "active",
        pane: {
          header: { height: 38, position: "top", reveal: "always" },
          border: { width: 1 },
          lone: true,
        },
      },
    },
  ],
});

const customizedPaneLayout = (paneOverrides = {}, tabsPx = 39) => ({
  id: "root",
  type: "row",
  divider: { width: 1 },
  children: [
    { id: "sidebar", type: "column", size: { px: 430 }, children: [{ id: "spaces", type: "block" }] },
    {
      id: "work",
      type: "column",
      children: [
        { id: "tabs", type: "block", size: { px: tabsPx } },
        {
          id: "work-body",
          type: "row",
          padding: 8,
          gap: 8,
          children: [
            {
              id: "main",
              type: "block",
              content: {
                tab: "active",
                pane: {
                  header: { height: 30, position: "top", reveal: "always" },
                  border: { width: 1 },
                  lone: true,
                  ...paneOverrides,
                },
              },
            },
            { id: "panel", type: "column", size: { px: 368 }, hidden: true },
          ],
        },
        { id: "status", type: "block", size: { px: 28 } },
        { id: "auto-tile", type: "block", size: { px: 0 } },
        { id: "dpi-zoom", type: "block", size: { px: 0 } },
      ],
    },
  ],
});

test("mainRect: terminals.json-style layout (root column, padding [6,6], gap 8, no work-body)", () => {
  const layout = terminalsLayout();
  const m = mainRect(layout, VP_DESIGN);
  assert.ok(m);
  assert.equal(m.x, 6);
  assert.equal(m.y, 6 + 38 + 8);
  assert.ok(Math.abs(m.w - (VP_DESIGN.width - 12)) < 1e-9);
  assert.ok(Math.abs(m.h - (VP_DESIGN.height - 12 - 38 - 8)) < 1e-9);
  assert.deepEqual(paneChrome(layout), { left: 1, right: 1, top: 40, bottom: 1, centerV: true });
});

test("mainRect: panel shown on the left, weight distribution, stack active, and tab:active fallback", () => {
  const leftPanel = JSON.parse(JSON.stringify(TREE));
  const body = leftPanel.children[1].children[0];
  body.children = [
    { ...body.children[1], hidden: false },
    body.children[0],
  ];
  const mp = mainRect(leftPanel, VP_DESIGN);
  assert.equal(mp.x, 430 + 1 + 8 + 368 + 8);
  assert.ok(Math.abs(mp.w - (VP_DESIGN.width - 439 - 8 - 368 - 8)) < 1e-9);

  const weighted = {
    id: "root",
    type: "row",
    gap: 10,
    children: [
      { id: "left", type: "block", size: { weight: 1 } },
      { id: "main", type: "block", size: { weight: 2 } },
    ],
  };
  const mw = mainRect(weighted, { width: 910, height: 500 });
  assert.deepEqual(mw, { x: 310, y: 0, w: 600, h: 500 });

  const stacked = {
    id: "root",
    type: "stack",
    padding: [4, 6],
    active: "pane-b",
    children: [
      { id: "pane-a", type: "block", content: { tab: "active" } },
      { id: "pane-b", type: "block", content: { tab: "active" } },
    ],
  };
  assert.deepEqual(mainRect(stacked, { width: 1000, height: 600 }), { x: 6, y: 4, w: 988, h: 592 });
});

test("paneChrome: header reveal hover, bottom position, lone false vs zoomed true", () => {
  assert.equal(paneChrome(TREE), null);

  const hoverHdr = customizedPaneLayout({
    header: { height: 30, position: "top", reveal: "hover" },
  });
  assert.deepEqual(paneChrome(hoverHdr), { left: 1, right: 1, top: 1, bottom: 1, centerV: true });

  const bottomHdr = customizedPaneLayout({
    header: { height: 30, position: "bottom", reveal: "always" },
    focus: { width: 2 },
  });
  assert.deepEqual(paneChrome(bottomHdr), { left: 2, right: 2, top: 2, bottom: 33, centerV: true });

  const unframed = customizedPaneLayout({ lone: false });
  assert.deepEqual(paneChrome(unframed, { zoomed: false }), { left: 0, right: 0, top: 0, bottom: 0, centerV: true });
  assert.deepEqual(paneChrome(unframed, { zoomed: true }), { left: 1, right: 1, top: 32, bottom: 1, centerV: true });
});

test("gridRect: Customized.json-style content.pane 54 rows at 1840x1080 zoom 1.1 lands within 1px of 104 dev px", () => {
  const layout = customizedPaneLayout({}, 39);
  const g = gridRect(layout, VP_DESIGN, FONT, 146, 54);
  assert.ok(g);
  assert.deepEqual(g.pitchDevice, { w: 9, h: 17 });
  const devY = g.y * ZOOM;
  assert.ok(Math.abs(devY - 104) < 1.0, `expected y*zoom within 1px of 104, got ${devY}`);
});

test("gridRect: 59 rows at 1840x1200 zoom 1.1 tight vertical fit centers slack cleanly", () => {
  const layout = customizedPaneLayout({}, 42);
  const vp1200 = { width: 1840 / ZOOM, height: 1200 / ZOOM };
  const g = gridRect(layout, vp1200, FONT, 146, 59);
  assert.ok(g, "59 rows at 1840x1200 must succeed with paneChrome");
  assert.equal(g.pitchDevice.h, 17);
  const m = mainRect(layout, vp1200);
  const chrome = paneChrome(layout);
  const spanH = (m.h - chrome.top - chrome.bottom - 2 * FONT.terminal_padding[1]) * ZOOM;
  const slackH = spanH - 59 * 17;
  const expectedY = m.y + chrome.top + FONT.terminal_padding[1] + (slackH / 2) / ZOOM;
  assert.ok(Math.abs(g.y - expectedY) < 1e-9, `expected centered y=${expectedY}, got ${g.y}`);
});

test("gridRect + config.insetsOverrides: explicit { top: 40 } overrides paneChrome.top without double-centering", () => {
  const layout = customizedPaneLayout({}, 39);
  const cfgDefault = mergeConfig(null);
  assert.deepEqual(cfgDefault.insetsOverrides, {});
  const gDefault = gridRect(layout, VP_DESIGN, FONT, 146, 54, cfgDefault.insetsOverrides);
  assert.ok(gDefault);
  const m = mainRect(layout, VP_DESIGN);
  assert.ok(gDefault.y > m.y + 32 + FONT.terminal_padding[1], "empty insetsOverrides still centers slack");

  const cfgOverride = mergeConfig({ insets: { top: 40, left: -1, bad: 10 } });
  assert.deepEqual(cfgOverride.insetsOverrides, { top: 40 });
  assert.equal(cfgOverride.insets.top, 40);
  assert.equal(cfgOverride.insets.right, DEFAULT_INSETS.right);

  const gOverride = gridRect(layout, VP_DESIGN, FONT, 146, 53, cfgOverride.insetsOverrides);
  assert.ok(gOverride);
  assert.ok(Math.abs(gOverride.y - (m.y + 40 + FONT.terminal_padding[1])) < 1e-9, "explicit top disables vertical centering");
  assert.ok(Math.abs(gOverride.x - (m.x + 1 + FONT.terminal_padding[0])) < 1e-9, "unspecified left still comes from paneChrome");
});

test("solvePitch & gridRect: allows <=2px border/subpixel rounding (1280x820 Bunny 39 rows) while still failing large deficits", () => {
  assert.equal(solvePitch(662.7, 39, 17.0026), 17);
  assert.equal(solvePitch(660, 39, 17.0026), null);
  const layout = customizedPaneLayout({}, 42);
  const vp820 = { width: 1280 / ZOOM, height: 820 / ZOOM };
  const g = gridRect(layout, vp820, FONT, 83, 39);
  assert.ok(g, "39 rows at 1280x820 zoom 1.1 must resolve pitch 17 within subpixel chrome tolerance");
  assert.deepEqual(g.pitchDevice, { w: 9, h: 17 });
});

