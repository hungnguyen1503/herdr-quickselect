// Quick Select geometry — the focused pane's cell grid, in DESIGN pixels.
//
// Coordinate spaces (proven live 2026-11-30, see docs/design.md "Spike 5"):
//   * `window.viewport_size()` returns DEVICE/window px (1840x1080 maximized).
//   * the layout tree, every element style, and the content drawn inside an
//     overlay are DESIGN px ("write sizes as designed at zoom 1").
//   * the only bridge is `settings().zoom` (device = design x zoom).
// So: convert the viewport to design px once, do all math in design px, and
// multiply by zoom ONLY at the openOverlay `at`/`width`/`height` call.
//
// Cell size is NOT gridWidth/cols: the terminal pads its block, so
// gridWidth/cols absorbs up to a whole cell of slack and the chips drift
// right as the columns grow (the v1.1.0 gutter bug). Herdr fits N columns of
// a fixed font advance into the block; the advance is font_size x ratio at
// zoom 1. Ratios default to the bundled Caskaydia Cove Nerd Font measured off
// `herdr-app shot` (col pitch 9.0 device / 1.1 zoom / 13.727 font = 0.596;
// row pitch 17.0 device = 0.6 x 15.455... measured cellH 15.455 design /
// font_size 13.727 = 1.126). Other mono fonts: tune `cellWidthRatio` /
// `cellHeightRatio` in quickselect.json (docs/configuration.md).
//
// Everything is pure (plain objects in, numbers out) for unit tests; live
// reads happen in main.js. Returns null whenever an input is missing,
// stale, or inconsistent — callers must notify, NEVER draw at a guess.

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// Default pane-frame chrome offsets, DESIGN px, calibrated against
// `herdr-app shot` on this machine (Customized layout, laptop 15.6").
// left/top position the grid origin inside the main block; the terminal's own
// padding (settings().terminal_padding) is added on top of them, so `top` is
// only the pane-frame chrome above the padding. right/bottom are the slack the
// terminal leaves at the far edges — used only as sanity margins, never for
// cell math.
export const DEFAULT_INSETS = { left: 0, right: 12, top: 35.4, bottom: 0 };

// Font advance / line-box ratios of the terminal font at zoom 1 (see header).
export const DEFAULT_CELL_RATIOS = { width: 0.596, height: 1.126 };

// Terminal padding from settings().terminal_padding: a number (both axes) or
// [horizontal, vertical], DESIGN px. Absent → zero; malformed → null (fail
// loud). The terminal insets its text by this inside the pane, so chips must
// be offset by it too. Herdr's array order is measured: index 0 drives x,
// index 1 drives y.
export function terminalPadding(p) {
  if (p === undefined || p === null) return { v: 0, h: 0 };
  if (typeof p === "number") return Number.isFinite(p) && p >= 0 ? { v: p, h: p } : null;
  if (Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === "number" && Number.isFinite(x) && x >= 0)) {
    return { h: p[0], v: p[1] };
  }
  return null;
}

// Layout nodes: size may be { px } or { weight }; padding may be a number or
// [vertical, horizontal] (AGENTS.md "Properties any node can have").
export function nodePx(node) {
  return num(node && node.size && node.size.px);
}

// [vertical, horizontal] from `padding`: number → both; array; 0 when absent.
export function paddingOf(node) {
  const p = node && node.padding;
  if (typeof p === "number") return [p, p];
  if (Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === "number")) return [p[0], p[1]];
  return [0, 0];
}

export function findNode(node, id, depth = 0) {
  if (!node || typeof node !== "object" || depth > 64) return null;
  if (node.id === id) return node;
  for (const c of node.children ?? []) {
    const r = findNode(c, id, depth + 1);
    if (r) return r;
  }
  return null;
}

// Apply the click-state overrides an app keeps beside the layout file
// (layouts/.state/<name>.json → { nodes: { id: { size, hidden, ... } } }) to a
// tree. `nodes` is that id→patch map (main.js unwraps `.nodes`). Idempotent
// when the tree already has them (what layout() reports differs by app
// version; re-applying the persisted state is safe even if it already merged).
export function mergeState(tree, nodes) {
  if (!tree || !nodes || typeof nodes !== "object" || !Object.keys(nodes).length) return tree;
  const apply = (n) => {
    if (!n || typeof n !== "object") return n;
    const o = nodes[n.id];
    let out = n;
    if (o && typeof o === "object") {
      out = { ...n };
      if (o.size && typeof o.size === "object" && (num(o.size.px) !== null || num(o.size.weight) !== null)) {
        out.size = o.size;
      }
      if (typeof o.hidden === "boolean") out.hidden = o.hidden;
    }
    if (Array.isArray(out.children)) out = { ...out, children: out.children.map(apply) };
    return out;
  };
  return apply(tree);
}

// The `main` content rect in DESIGN px: sidebar + root divider + work-body
// padding on the left, tabs above, status below, panel beside when shown.
// `viewport` MUST already be design px. Returns null when anything needed is
// unusable — the caller must fail loud, never fall back.
export function mainRect(layoutObj, viewport) {
  const vw = num(viewport && viewport.width);
  const vh = num(viewport && viewport.height);
  if (!layoutObj || typeof layoutObj !== "object" || !Array.isArray(layoutObj.children)) return null;
  if (vw === null || vh === null || vw <= 0 || vh <= 0) return null;
  const rootChildren = layoutObj.children;
  const sidebar = findNode(layoutObj, "sidebar");
  const sidebarVisible = Boolean(sidebar && !sidebar.hidden);
  const sidebarWidth = sidebarVisible ? (nodePx(sidebar) ?? 0) : 0;
  const sidebarIdx = rootChildren.findIndex((c) => c && c.id === "sidebar");
  const workIdx = rootChildren.findIndex((c) => c && c.id === "work");
  const sidebarOnRight = sidebarIdx !== -1 && workIdx !== -1 && sidebarIdx > workIdx;
  const rootDivider = num(layoutObj && layoutObj.divider && layoutObj.divider.width) ?? 0;

  const body = findNode(layoutObj, "work-body");
  const [padV, padH] = paddingOf(body);

  const tabs = findNode(layoutObj, "tabs");
  const tabsHeight = tabs && !tabs.hidden ? (nodePx(tabs) ?? 0) : 0;
  const status = findNode(layoutObj, "status");
  const statusHeight = status && !status.hidden ? (nodePx(status) ?? 0) : 0;

  const panel = findNode(layoutObj, "panel");
  const panelVisible = Boolean(panel && !panel.hidden);
  const panelWidth = panelVisible ? (nodePx(panel) ?? 0) : 0;
  const bodyChildren = Array.isArray(body && body.children) ? body.children : [];
  const panelIdx = bodyChildren.findIndex((c) => c && c.id === "panel");
  const mainIdx = bodyChildren.findIndex((c) => c && c.id === "main");
  const panelOnLeft = panelIdx !== -1 && mainIdx !== -1 && panelIdx < mainIdx;
  const bodyGap = num(body && body.gap) ?? 0;

  const sidebarReserve = sidebarVisible ? sidebarWidth + rootDivider : 0;
  const x =
    (sidebarOnRight ? 0 : sidebarReserve) +
    padH +
    (panelVisible && panelOnLeft ? panelWidth + bodyGap : 0);
  let right = (sidebarOnRight ? vw - sidebarReserve : vw) - padH;
  if (panelVisible && !panelOnLeft) right -= panelWidth + bodyGap;
  const y = tabsHeight + padV;
  const bottom = vh - statusHeight - padV;
  const w = right - x;
  const h = bottom - y;
  if (w <= 0 || h <= 0) return null;
  return { x, y, w, h };
}

// The terminal cell grid inside the pane frame, DESIGN px, plus its cell size.
//   layoutObj  effective layout tree (design px)
//   viewportD  window viewport converted to design px (x / zoom)
//   font       settings(): { font_size, terminal_line_height, terminal_cell_width }
//   cols/rows  from `hc get <terminal> --json`
//   insets     user/config pane-frame offsets (design px)
//   ratios     { width, height } font metrics ratios (see header)
// Returns null when any input is missing/stale/inconsistent (fail loud).
export function gridRect(layoutObj, viewportD, font, cols, rows, insets = DEFAULT_INSETS, ratios = DEFAULT_CELL_RATIOS) {
  const c = Math.floor(num(cols) ?? 0);
  const r = Math.floor(num(rows) ?? 0);
  const fontSize = num(font && font.font_size);
  const lhMul = num(font && font.terminal_line_height) ?? 1;
  const cwMul = num(font && font.terminal_cell_width) ?? 1;
  const rw = num(ratios && ratios.width);
  const rh = num(ratios && ratios.height);
  const main = mainRect(layoutObj, viewportD);
  if (!main || c < 1 || r < 1) return null;
  if (fontSize === null || fontSize <= 0 || rw === null || rh === null || rw <= 0 || rh <= 0) return null;
  const cellW = fontSize * rw * cwMul;
  const cellH = fontSize * rh * lhMul;
  if (!(cellW > 0.5 && cellH > 0.5)) return null;
  const ins = insets && typeof insets === "object" ? insets : {};
  const left = num(ins.left) ?? DEFAULT_INSETS.left;
  const top = num(ins.top) ?? DEFAULT_INSETS.top;
  const right = num(ins.right) ?? DEFAULT_INSETS.right;
  const bottom = num(ins.bottom) ?? DEFAULT_INSETS.bottom;

  const pad = terminalPadding(font && font.terminal_padding);
  if (!pad) return null;
  const x = main.x + left + pad.h;
  const y = main.y + top + pad.v;
  const gw = c * cellW;
  const gh = r * cellH;

  // Staleness guard: the grid must sit inside the main block minus its
  // far-edge slack. If it does not, the viewport/layout/font no longer
  // describe this window — the classic source of gutter-collapsed chips.
  // The terminal can leave up to one cell of unused width and one of height.
  if (x + gw > main.x + main.w - right + cellW + 0.5) return null;
  if (y + gh > main.y + main.h - bottom + cellH + 0.5) return null;

  return { x, y, w: gw, h: gh, cols: c, rows: r, cellW, cellH, origin: { x: main.x, y: main.y } };
}

// Cell rectangle in overlay-local DESIGN pixels (the overlay sits exactly on
// the grid origin): match at (row, col) spanning `len` cells. Clamped to grid.
export function cellRect(g, row, col, len = 1) {
  const l = Math.max(0, Math.min(len, g.cols - col));
  return {
    left: col * g.cellW,
    top: row * g.cellH,
    width: l * g.cellW,
    height: g.cellH,
  };
}

// Chip box: `labelLen` cells wide from the match start, clamped like the
// highlight, in the same local space.
export function chipRect(g, row, col, labelLen) {
  return cellRect(g, row, col, Math.max(1, labelLen));
}

// In-place chip text. gpui reads a bare line_height number as a MULTIPLIER, so
// lineHeight 1 keeps the line box inside the chip; a px value there inflates the
// box and clips the glyph out of view. The size is clamped to the cell height.
export function chipText(cellH, scale) {
  return { fontSize: Math.max(8, Math.min(cellH * scale, cellH)), lineHeight: 1 };
}
