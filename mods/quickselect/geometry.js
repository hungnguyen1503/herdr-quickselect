// Quick Select geometry — focused pane cell grid in WINDOW pixels.
//
// Spike 5 outcome (docs/design.md "Spike 5"): Herdr gives no mod a pane pixel
// rectangle. The grid is reconstructed arithmetically:
//
//   main block rect   from the layout tree (sidebar px + divider + work-body
//                     padding; tabs px on top; status px at the bottom; panel
//                     px + gap when it is shown) — the same arithmetic the
//                     hover-focus mod uses for its fallback rects.
//   grid rect         = main rect inset by the pane-frame chrome constants,
//                     calibrated against a real `herdr-app shot` to sub-pixel
//                     accuracy (see DEFAULT_INSETS).
//   cell(col,row)     = grid origin + col·cellW, row·cellH with
//                     cellW = gridW / cols, cellH = gridH / rows, cols/rows from
//                     `hc get <terminal> --json` (both fields exist; verified).
//
// Layout px == shot px on the calibrated machine (display scaling 100%); the
// overlay is positioned in the same space the layout reports, so the ratio
// cancels wherever it is 1:1. `settings()` multipliers (terminal_cell_width /
// terminal_line_height) and the frame style (header height, gap, border) only
// change what the app fits into the same rect; deriving cell size from
// cols/rows over the real grid width absorbs them, so they are NOT multiplied
// in again here (doing so would double-count).
//
// Everything is pure (plain objects in, numbers out) for unit tests; the file
// reads live in main.js.

export const DEFAULT_INSETS = { left: 44.5, right: 2.5, top: 36.5, bottom: 6.4 };

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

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
// version; re-applying the persisted state is safe either way).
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

// The `main` content rect: the area the pane frames are laid out in. Mirrors
// hover-focus layoutMetrics: sidebar + root divider + work-body padding;
// tabs above, status below, panel (files/changes) beside main when visible.
export function mainRect(layoutObj, viewport) {
  const vw = num(viewport && viewport.width);
  const vh = num(viewport && viewport.height);
  if (!layoutObj || typeof layoutObj !== "object" || !Array.isArray(layoutObj.children)) return null;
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
  let right = vw === null ? null : (sidebarOnRight ? vw - sidebarReserve : vw) - padH;
  if (right !== null && panelVisible && !panelOnLeft) right -= panelWidth + bodyGap;
  const y = tabsHeight + padV;
  const bottom = vh === null ? null : vh - statusHeight - padV;
  if (right === null || bottom === null) return null; // viewport needed
  return { x, y, w: Math.max(0, right - x), h: Math.max(0, bottom - y) };
}

// The terminal cell grid inside the pane frame, plus its cell size.
// `insets` are the pane-frame chrome constants (config `insets` overrides).
// Returns null when anything is unusable, so callers must notify, not draw.
export function gridRect(layoutObj, viewport, cols, rows, insets = DEFAULT_INSETS) {
  const c = Math.floor(num(cols) ?? 0);
  const r = Math.floor(num(rows) ?? 0);
  const main = mainRect(layoutObj, viewport);
  if (!main || main.w <= 0 || main.h <= 0 || c < 1 || r < 1) return null;
  const i = { ...DEFAULT_INSETS, ...(insets && typeof insets === "object" ? insets : {}) };
  const x = main.x + Math.max(0, num(i.left) ?? DEFAULT_INSETS.left);
  const y = main.y + Math.max(0, num(i.top) ?? DEFAULT_INSETS.top);
  const w = main.w - Math.max(0, num(i.left) ?? 0) - Math.max(0, num(i.right) ?? 0);
  const h = main.h - Math.max(0, num(i.top) ?? 0) - Math.max(0, num(i.bottom) ?? 0);
  if (w <= 0 || h <= 0) return null;
  return { x, y, w, h, cols: c, rows: r, cellW: w / c, cellH: h / r };
}

// Cell rectangle in overlay-local pixels (the overlay sits exactly on the
// grid origin): match at (row, col) spanning `len` cells. Clamped to the grid.
export function cellRect(g, row, col, len = 1) {
  if (!g) return null;
  const c0 = Math.min(Math.max(0, col), g.cols - 1);
  const r0 = Math.min(Math.max(0, row), g.rows - 1);
  const span = Math.min(Math.max(1, len), g.cols - c0);
  return {
    left: Math.round(c0 * g.cellW),
    top: Math.round(r0 * g.cellH),
    width: Math.round(span * g.cellW),
    height: Math.round(g.cellH),
  };
}

// Chip box: `label.length` cells wide from the match start, clamped like the
// highlight, in the same local space.
export function chipRect(g, row, col, labelLen) {
  if (!g) return null;
  return cellRect(g, row, col, Math.max(1, Math.min(num(labelLen) ?? 1, g.cols - col)));
}
