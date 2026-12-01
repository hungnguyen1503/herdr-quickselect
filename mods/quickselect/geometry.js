// Quick Select geometry — the focused pane's cell grid, in DESIGN pixels.
//
// Coordinate spaces (proven live 2026-11-30, see docs/design.md "Spike 5"):
//   * `window.viewport_size()` returns DEVICE/window px (1840x1080 maximized).
//   * the layout tree, every element style, and the content drawn inside an
//     overlay are DESIGN px ("write sizes as designed at zoom 1").
//   * the only bridge is `settings().zoom` (device = design x zoom).
// So: convert the viewport to design px once, do all math in design px, and
// multiply by zoom ONLY at the openOverlay `at` call (`width`/`height` and
// the overlay's own content stay in design px).
//
// Cell pitch is DERIVED, not fitted. The terminal lays cells out on integer
// device px: it fits `cols` cells of pitch p into the content span, so
// floor(span / p) == cols pins p (solvePitch). The font ratios
// (`cellWidthRatio` / `cellHeightRatio`, default Caskaydia Cove Nerd Font
// 0.596 / 1.126) only seed the solver; a fitted float pitch drifted with the
// column index at every zoom other than the one it was fitted at.
// Other mono fonts: the solver still pins the pitch from cols; the ratio is
// used only when the bracket is empty (docs/configuration.md).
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

const isActiveTabBlock = (n) => Boolean(n && typeof n === "object" && n.type === "block" && n.content && n.content.tab === "active");

const visibleChildren = (node) => (Array.isArray(node.children) ? node.children.filter((c) => c && typeof c === "object" && !c.hidden) : []);

function stackCandidates(node, visible) {
  const activeId = typeof node.active === "string" ? node.active : null;
  return activeId ? visible.filter((c) => c.id === activeId) : visible;
}

// Compute child rects inside `inner` for a row/column container.
// Skipped (`hidden: true`) children are excluded from `visible` before calling.
function layoutChildren(container, inner, visible) {
  const isRow = container.type === "row";
  const totalMain = isRow ? inner.w : inner.h;
  const gap = Math.max(0, num(container.gap) ?? 0);
  const divW = Math.max(0, num(container.divider && container.divider.width) ?? 0);
  const sep = gap + divW;
  const sepTotal = visible.length > 1 ? sep * (visible.length - 1) : 0;

  let fixedTotal = 0;
  let weightTotal = 0;
  const specs = visible.map((child) => {
    const px = nodePx(child);
    if (px !== null) {
      const clamped = Math.max(0, px);
      fixedTotal += clamped;
      return { child, fixed: true, px: clamped };
    }
    const w = Math.max(0, num(child.size && child.size.weight) ?? 1);
    weightTotal += w;
    return { child, fixed: false, weight: w };
  });

  const rem = Math.max(0, totalMain - fixedTotal - sepTotal);
  let cursor = isRow ? inner.x : inner.y;
  return specs.map((s) => {
    const span = s.fixed ? s.px : weightTotal > 0 ? rem * (s.weight / weightTotal) : 0;
    const rect = isRow
      ? { x: cursor, y: inner.y, w: span, h: inner.h }
      : { x: inner.x, y: cursor, w: inner.w, h: span };
    cursor += span + sep;
    return { child: s.child, rect };
  });
}

function walkForRect(node, rect, matchFn, depth = 0) {
  if (!node || typeof node !== "object" || node.hidden || depth > 64) return null;
  if (rect.w <= 0 || rect.h <= 0) return null;
  if (matchFn(node)) {
    const visible = visibleChildren(node);
    if (visible.length > 0 && (node.type === "row" || node.type === "column" || node.type === "stack")) {
      const [padV, padH] = paddingOf(node);
      const inner = { x: rect.x + padH, y: rect.y + padV, w: rect.w - 2 * padH, h: rect.h - 2 * padV };
      if (inner.w <= 0 || inner.h <= 0) return null;
      if (node.type === "stack") {
        for (const c of stackCandidates(node, visible)) {
          const sub = walkForRect(c, inner, isActiveTabBlock, depth + 1);
          if (sub) return sub;
        }
        return inner;
      }
      const laid = layoutChildren(node, inner, visible);
      for (const { child, rect: cr } of laid) {
        const sub = walkForRect(child, cr, isActiveTabBlock, depth + 1);
        if (sub) return sub;
      }
      // Support container `main` with fixed-only children (e.g. TREE where `tabs` sits inside `main`).
      if (visible.every((c) => nodePx(c) !== null)) {
        const isRow = node.type === "row";
        const gap = Math.max(0, num(node.gap) ?? 0);
        const divW = Math.max(0, num(node.divider && node.divider.width) ?? 0);
        const sep = gap + divW;
        const used = laid.reduce((acc, item) => acc + (isRow ? item.rect.w : item.rect.h), 0) + sep * visible.length;
        return isRow
          ? { x: inner.x + used, y: inner.y, w: inner.w - used, h: inner.h }
          : { x: inner.x, y: inner.y + used, w: inner.w, h: inner.h - used };
      }
    }
    return rect;
  }

  const visible = visibleChildren(node);
  if (visible.length === 0) return null;
  const [padV, padH] = paddingOf(node);
  const inner = { x: rect.x + padH, y: rect.y + padV, w: rect.w - 2 * padH, h: rect.h - 2 * padV };
  if (inner.w <= 0 || inner.h <= 0) return null;

  if (node.type === "stack") {
    for (const c of stackCandidates(node, visible)) {
      const hit = walkForRect(c, inner, matchFn, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (node.type === "row" || node.type === "column") {
    for (const { child, rect: cr } of layoutChildren(node, inner, visible)) {
      const hit = walkForRect(child, cr, matchFn, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

function findVisibleNode(node, matchFn, depth = 0) {
  if (!node || typeof node !== "object" || node.hidden || depth > 64) return null;
  if (matchFn(node)) return node;
  const visible = visibleChildren(node);
  if (visible.length === 0) return null;
  const candidates = node.type === "stack" ? stackCandidates(node, visible) : visible;
  for (const c of candidates) {
    const hit = findVisibleNode(c, matchFn, depth + 1);
    if (hit) return hit;
  }
  return null;
}

// The `main` content rect in DESIGN px, walking the layout tree recursively
// down to `"main"` (or the first visible `block` with `content.tab === "active"`).
// `viewport` MUST already be design px. Returns null when anything needed is
// unusable — the caller must fail loud, never fall back.
export function mainRect(layoutObj, viewport) {
  const vw = num(viewport && viewport.width);
  const vh = num(viewport && viewport.height);
  if (!layoutObj || typeof layoutObj !== "object" || layoutObj.hidden) return null;
  if (vw === null || vh === null || vw <= 0 || vh <= 0) return null;
  const rootRect = { x: 0, y: 0, w: vw, h: vh };
  const hit = walkForRect(layoutObj, rootRect, (n) => n.id === "main") ?? walkForRect(layoutObj, rootRect, isActiveTabBlock);
  if (!hit || hit.w <= 0 || hit.h <= 0) return null;
  return hit;
}

// Pane-frame chrome insets derived from the `main` (or active-tab) node's
// `content.pane` config, in DESIGN px. Returns null when no `content.pane` is
// present (callers fall back to legacy DEFAULT_INSETS).
export function paneChrome(layoutObj, opts = {}) {
  if (!layoutObj || typeof layoutObj !== "object") return null;
  let node = findVisibleNode(layoutObj, (n) => n.id === "main");
  if (node && !(node.content && typeof node.content.pane === "object")) {
    const activeChild = findVisibleNode(node, isActiveTabBlock);
    if (activeChild) node = activeChild;
  }
  if (!node) node = findVisibleNode(layoutObj, isActiveTabBlock);
  const pane = node && node.content && node.content.pane;
  if (!pane || typeof pane !== "object" || Array.isArray(pane)) return null;
  const framed = Boolean(pane.lone) || Boolean(opts && opts.zoomed);
  if (!framed) return { left: 0, right: 0, top: 0, bottom: 0, centerV: true };
  const bw = Math.max(0, num(pane.border && pane.border.width) ?? 0, num(pane.focus && pane.focus.width) ?? 0);
  const header = pane.header && typeof pane.header === "object" ? pane.header : null;
  const headerVisible = Boolean(header && header.reveal !== "hover");
  const hh = headerVisible ? Math.max(0, num(header.height) ?? 0) : 0;
  const hDiv = hh > 0 ? 1 : 0;
  const pos = header && header.position === "bottom" ? "bottom" : "top";
  return {
    left: bw,
    right: bw,
    top: bw + (pos === "top" ? hh + hDiv : 0),
    bottom: bw + (pos === "bottom" ? hh + hDiv : 0),
    centerV: true,
  };
}

// Integer device-pixel pitch that the terminal lays cells out on. The terminal
// fits `n` cells of pitch p into a span of S device px, so the pitch is pinned
// by floor(S / p) == n, i.e. S/(n+1) < p <= S/n. The lattice is integer, so
// the solver returns an integer; the caller converts it to design px AFTER
// rounding, which keeps cell k at exactly k x p device px (no drift with k).
// Returns null when the ratio estimate cannot be made to fit `n` cells.
export function solvePitch(spanDevice, n, ratioDevice) {
  if (!(spanDevice > 0) || !(ratioDevice > 0) || n < 1) return null;
  const lo = Math.floor(spanDevice / (n + 1)) + 1;
  const hi = Math.floor(spanDevice / n);
  if (lo <= hi) return Math.min(hi, Math.max(lo, Math.round(ratioDevice)));
  // No integer in the bracket: the span estimate is off. Use the ratio pitch
  // if it fits n cells (allowing <= 2 device px for 1px-border/subpixel
  // rounding across zoom); otherwise fail loud.
  const p = Math.round(ratioDevice);
  return p >= 1 && p * n <= spanDevice + 2 ? p : null;
}

// The terminal cell grid inside the pane frame, DESIGN px, plus its cell size.
//   layoutObj  effective layout tree (design px)
//   viewportD  window viewport converted to design px (x / zoom)
//   font       settings(): { font_size, zoom, terminal_line_height,
//              terminal_cell_width, terminal_padding }
//   cols/rows  from `hc get <terminal> --json`
//   insets     user/config pane-frame offsets (design px)
//   ratios     { width, height } font metrics ratios (see header)
// Cell pitch is solved in integer device px from the content span and
// cols/rows (solvePitch); the ratio only seeds the solver. Returns null when
// any input is missing/stale/inconsistent (fail loud).
export function gridRect(layoutObj, viewportD, font, cols, rows, insets = DEFAULT_INSETS, ratios = DEFAULT_CELL_RATIOS, opts = {}) {
  const c = Math.floor(num(cols) ?? 0);
  const r = Math.floor(num(rows) ?? 0);
  const zoom = num(font && font.zoom);
  const fontSize = num(font && font.font_size);
  const lhMul = num(font && font.terminal_line_height) ?? 1;
  const cwMul = num(font && font.terminal_cell_width) ?? 1;
  const rw = num(ratios && ratios.width);
  const rh = num(ratios && ratios.height);
  const main = mainRect(layoutObj, viewportD);
  if (!main || c < 1 || r < 1) return null;
  if (zoom === null || zoom <= 0 || fontSize === null || fontSize <= 0 || rw === null || rh === null || rw <= 0 || rh <= 0) return null;

  const pad = terminalPadding(font && font.terminal_padding);
  if (!pad) return null;

  const chrome = paneChrome(layoutObj, opts);
  const hasExplicit = insets !== undefined && insets !== null && insets !== DEFAULT_INSETS;
  const ins = insets && typeof insets === "object" ? insets : {};

  let left;
  let top;
  let rightChrome;
  let bottomChrome;
  let guardRight;
  let guardBottom;
  let centerV;

  if (chrome) {
    left = hasExplicit && num(ins.left) !== null ? num(ins.left) : chrome.left;
    top = hasExplicit && num(ins.top) !== null ? num(ins.top) : chrome.top;
    bottomChrome = hasExplicit && num(ins.bottom) !== null ? num(ins.bottom) : chrome.bottom;
    rightChrome = chrome.right;
    guardRight = hasExplicit && num(ins.right) !== null ? num(ins.right) : 12;
    guardBottom = bottomChrome;
    centerV = chrome.centerV && !(hasExplicit && num(ins.top) !== null);
  } else {
    left = num(ins.left) ?? DEFAULT_INSETS.left;
    top = num(ins.top) ?? DEFAULT_INSETS.top;
    const right = num(ins.right) ?? DEFAULT_INSETS.right;
    const bottom = num(ins.bottom) ?? DEFAULT_INSETS.bottom;
    rightChrome = 0;
    bottomChrome = bottom;
    guardRight = right;
    guardBottom = bottom;
    centerV = false;
  }

  const x = main.x + left + pad.h;
  let y = main.y + top + pad.v;
  // Content span in device px: the main block minus the frame chrome and the
  // terminal padding on both sides (the terminal insets its text by padding
  // per side). Measured: 146 cols x 9 device px fits this span at zoom 1.1.
  const spanW = (main.w - left - rightChrome - 2 * pad.h) * zoom;
  const spanH = (main.h - top - bottomChrome - 2 * pad.v) * zoom;
  const pitchW = solvePitch(spanW, c, fontSize * rw * cwMul * zoom);
  const pitchH = solvePitch(spanH, r, fontSize * rh * lhMul * zoom);
  if (pitchW === null || pitchH === null) return null;
  if (centerV) {
    const slackH = Math.max(0, spanH - r * pitchH);
    y += (slackH / 2) / zoom;
  }
  const cellW = pitchW / zoom;
  const cellH = pitchH / zoom;
  const gw = c * cellW;
  const gh = r * cellH;
  // Staleness guard: the grid must sit inside the main block minus its
  // far-edge slack, or the viewport/layout/font no longer describe this
  // window (the source of gutter-collapsed chips). Fail loud instead.
  if (x + gw > main.x + main.w - guardRight + cellW + 0.5) return null;
  if (y + gh > main.y + main.h - guardBottom + cellH + 0.5) return null;
  return { x, y, w: gw, h: gh, cols: c, rows: r, cellW, cellH, pitchDevice: { w: pitchW, h: pitchH }, origin: { x: main.x, y: main.y } };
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
