// Quick Select — WezTerm-style screen picking for Herdr.
//
// One mod, two copies:
//   * the sink (a zero-height layout block, place:"none") listens to
//     `quickselect.open` / `quickselect.resume` from keys.json, reads the
//     focused terminal's screen and grid, reconstructs the pane's cell geometry
//     (geometry.js, spike 5), and opens a borderless overlay window exactly on
//     the terminal grid;
//   * the overlay copy paints label chips and match highlights in place, at
//     the cells where the real glyphs are, plus a thin hint bar at the bottom
//     of the pane. It takes the keyboard (focus_handle + on_key_down) and
//     hands it back to the terminal on close. The terminal's own text stays
//     visible underneath: no dialog, no screen replica.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import {
  props,
  openOverlay,
  closeOverlay,
  focused,
  panes,
  layout,
  hc,
  notify,
  run,
  shared,
  setShared,
  nextCommand,
  checking,
  appHome,
  readTextFile,
  theme,
  settings,
} from "herdr";
import { matchesForMode, stripAnsi, uniqueTargets } from "./match.js";
import { assignLabels, Typing } from "./labels.js";
import { parseScreen } from "./screen.js";
import { mergeConfig, compileExtras } from "./config.js";
import { buildResume } from "./resume.js";
import { gridRect, cellRect, mainRect, mergeState, chipText } from "./geometry.js";

const HINTS = {
  open: "type a label to copy · UPPERCASE copies and pastes · Esc cancels",
  resume: 'type a label to paste "omp --resume …" · UPPERCASE also presses Enter',
};

// Device/window px. The supported capture points are render/event host calls
// (the hover-focus pattern), so the cache is refreshed there; the 2026-11-30
// probe showed the same ambient `window` also answers from tasks on this app
// build, but the code does not rely on it. Every attempt is recorded so
// `herdr-app do quickselect.debug` can show the exact state of each source.
let lastVpAttempt = { where: "", ok: false, value: null, error: null };

function readViewport(where) {
  const attempt = { where, ok: false, value: null, error: null };
  try {
    if (typeof window === "undefined") {
      attempt.error = "window is undefined";
    } else if (typeof window.viewport_size !== "function") {
      attempt.error = "typeof window=" + typeof window + " typeof window.viewport_size=" + typeof window.viewport_size;
    } else {
      attempt.value = window.viewport_size();
      const vp = attempt.value;
      if (vp && typeof vp.width === "number" && typeof vp.height === "number" && vp.width > 0 && vp.height > 0) {
        attempt.ok = true;
        lastVpAttempt = attempt;
        return vp;
      }
      attempt.error = "non-positive or odd size";
    }
  } catch (e) {
    attempt.error = "threw: " + String((e && e.message) || e);
  }
  lastVpAttempt = attempt;
  return null;
}

export default class QuickSelect extends View {
  init(_props, cx) {
    this.p = props() ?? {};
    if (this.p.overlay) {
      // openOverlay's return value is unreliable across builds; the copy
      // inside the overlay knows its own id for sure — publish it so the sink
      // (and a later instance after a reload) can always close it.
      setShared("quickselect.overlayId", String(this.p.overlay));
      this.typing = new Typing(this.p.labels ?? []);
      this.alphaSet = new Set(String(this.p.alphabet ?? "").toLowerCase());
      this.h = cx.focus_handle();
      this.h.focus();
      // An overlay window that lost the keyboard behind another popup regains it here.
      cx.timer.after(400, () => this.h?.focus());
    } else if (!checking()) {
      this.vp = null; // cached viewport px, refreshed on any mouse move
      cx.spawn(async (spawnCx) => {
        for (;;) {
          const command = await nextCommand();
          if (command) await this.handle(command, spawnCx);
          spawnCx.notify();
        }
      });
    }
  }

  async close(_cx) {
    if (this.p && this.p.overlay) setShared("quickselect.overlayId", null);
  }

  // Multiple shown copies would each hear one key press; claim it once.
  claim(command) {
    const stamp = command + ":" + Math.floor(Date.now() / 1500);
    if (shared("quickselect.claim") === stamp) return false;
    setShared("quickselect.claim", stamp);
    return true;
  }

  async loadConfig() {
    const fromShared = shared("quickselect.config");
    if (fromShared && typeof fromShared === "object") return mergeConfig(fromShared);
    const text = await readTextFile(appHome() + "/quickselect.json");
    if (text) {
      try {
        return mergeConfig(JSON.parse(text));
      } catch {
        // fall through to defaults on a broken file
      }
    }
    return mergeConfig(null);
  }

  // Click-state overrides (sizes/hidden) the app persists beside the layout
  // file; re-applying them onto layout()'s tree is idempotent if it already
  // merged them, and fixes the case where it reports the base file.
  async effectiveLayout() {
    const tree = layout();
    const name = typeof shared("layout") === "string" ? shared("layout") : null;
    if (!tree || !name) return tree ?? null;
    try {
      const text = await readTextFile(appHome() + "/layouts/.state/" + name + ".json");
      if (!text) return tree;
      const st = JSON.parse(text);
      return mergeState(tree, st && typeof st === "object" ? st.nodes ?? st : st);
    } catch {
      return tree;
    }
  }

  async handle(command, _cx) {
    if (command === "debug") {
      await this.debugReport();
      return;
    }
    if (command === "close") {
      for (const id of [this.overlayId, shared("quickselect.overlayId")]) {
        if (typeof id === "string") {
          try {
            closeOverlay(id);
          } catch {
            // already gone
          }
        }
      }
      setShared("quickselect.overlayId", null);
      return;
    }
    if (!this.claim(command)) return;
    const mode = String(command).endsWith("resume") ? "resume" : "open";
    const term = focused();
    const terminal = term?.terminal;
    if (!terminal) {
      notify({ title: "Quick Select", body: "No terminal has focus.", level: "warning" });
      return;
    }
    // The grid model covers the pane that fills the tab. Beside other panes
    // the main-block rect is not the focused pane's rect — refuse rather than
    // draw chips over the wrong text (v2 addendum: accuracy or nothing).
    const all = panes() ?? [];
    const pane = all.find((p) => p.terminal === terminal || p.pane === term.pane);
    if (pane) {
      const siblings = all.filter((p) => p.tab === pane.tab && p.terminal);
      if (siblings.length > 1 && !pane.zoomed) {
        notify({
          title: "Quick Select",
          body: "In-place hints need the pane alone in its tab — zoom it first.",
          level: "warning",
        });
        return;
      }
      if (pane.scroll && typeof pane.scroll.from_bottom === "number" && pane.scroll.from_bottom > 0) {
        notify({ title: "Quick Select", body: "Scroll to the bottom first.", level: "warning" });
        return;
      }
    }
    let gridInfo = null;
    try {
      const res = await hc(["get", terminal, "--json"]);
      if (res && res.code === 0) gridInfo = JSON.parse(res.stdout);
    } catch {
      gridInfo = null;
    }
    if (!gridInfo || typeof gridInfo.cols !== "number" || typeof gridInfo.rows !== "number") {
      notify({ title: "Quick Select", body: "Could not read the focused terminal's grid.", level: "warning" });
      return;
    }
    let res = null;
    try {
      res = await hc(["read", terminal, "--json", "--lines", "0"]);
    } catch {
      res = null;
    }
    const screen = res && res.code === 0 ? parseScreen(res.stdout) : null;
    if (!screen) {
      notify({ title: "Quick Select", body: "Could not read the focused screen.", level: "warning" });
      return;
    }
    const cfg = await this.loadConfig();
    const rows = screen.rows.map(stripAnsi);
    const matches = matchesForMode(rows, mode, compileExtras(cfg.patterns.extra));
    const targets = uniqueTargets(matches);
    if (!targets.length) {
      notify({ title: "Quick Select", body: "Nothing to select on this screen.", level: "warning" });
      return;
    }
    // Viewport is DEVICE px (render/event capture, see readViewport); the
    // layout tree and the overlay's own drawing space are DESIGN px; the only
    // bridge is settings().zoom. Missing/stale input -> gridRect returns null
    // and we fail loud — never draw at a guessed rectangle.
    const viewport = readViewport("open"); // fresh at open: a cached vp can predate a zoom change
    const st = settings() ?? {};
    const zoom = typeof st.zoom === "number" && st.zoom > 0 ? st.zoom : null;
    const viewportD = viewport && zoom ? { width: viewport.width / zoom, height: viewport.height / zoom } : null;
    const layoutTree = await this.effectiveLayout();
    const g = gridRect(layoutTree, viewportD, st, gridInfo.cols, gridInfo.rows, cfg.insets, cfg.cellRatios);
    if (!g) {
      notify({
        title: "Quick Select",
        body: "Could not locate the pane's pixels. Move the pointer inside the window and retry; `herdr-app do quickselect.debug` shows why.",
        level: "warning",
      });
      return;
    }
    const labeled = assignLabels(targets.map((t) => t.text), cfg.alphabet);
    const labelBy = new Map(labeled.map((l) => [l.text, l.label]));
    const items = matches.map((m) => ({ ...m, label: labelBy.get(m.text) }));
    if (this.overlayId) {
      try {
        closeOverlay(this.overlayId);
      } catch {
        // already gone
      }
    }
    // A mod reload can orphan the previous instance's overlay (its id died
    // with the instance). The id lives in shared state precisely so the next
    // instance can close it instead of stacking ghost windows.
    const stale = shared("quickselect.overlayId");
    if (typeof stale === "string") {
      try {
        closeOverlay(stale);
      } catch {
        // already gone
      }
    }
    this.overlayId = openOverlay({
      mod: "quickselect",
      kind: "window",
      frame: "none",
      // `at`/size are window px = design px x zoom; the CONTENT the overlay
      // copy draws stays in design px (its own window applies zoom).
      at: { x: g.x * zoom, y: g.y * zoom },
      width: Math.round(g.w * zoom),
      height: Math.round(g.h * zoom),
      props: {
        mode,
        terminal,
        grid: g,
        items,
        labels: labeled.map((l) => l.label.toLowerCase()),
        targets: labeled.map((l) => ({ text: l.text, label: l.label })),
        alphabet: cfg.alphabet,
        colors: cfg.colors,
        chipFontScale: cfg.chipFontScale,
        cfg,
      },
    });
    // The overlay copy publishes its authoritative id in its init; whatever
    // openOverlay returned only refines it.
    if (this.overlayId) setShared("quickselect.overlayId", String(this.overlayId));
  }

  // Diagnostics for inset tuning and geometry bugs: every pixel source the
  // mod can see, written to shared("quickselect.debug"). Reads only, apart
  // from that key. Trigger: `herdr-app do quickselect.debug`.
  async debugReport() {
    const term = focused();
    const probeInTask = readViewport("task");
    const taskAttempt = { ...lastVpAttempt };
    if (probeInTask) this.vp = probeInTask;
    let windowJson = null;
    try {
      const text = await readTextFile(appHome() + "/window.json");
      windowJson = text ? JSON.parse(text) : null;
    } catch (e) {
      windowJson = { error: String((e && e.message) || e) };
    }
    let grid = null;
    let gridInput = null;
    try {
      const res = term && term.terminal ? await hc(["get", term.terminal, "--json"]) : null;
      const info = res && res.code === 0 ? JSON.parse(res.stdout) : null;
      if (info) {
        const cfg = await this.loadConfig();
        const tree = await this.effectiveLayout();
        const st0 = settings() ?? {};
        const z0 = typeof st0.zoom === "number" && st0.zoom > 0 ? st0.zoom : null;
        const vpD = this.vp && z0 ? { width: this.vp.width / z0, height: this.vp.height / z0 } : null;
        gridInput = { vp: this.vp ?? null, viewportD: vpD, zoom: z0, font: st0.font_size ?? null, cols: info.cols, rows: info.rows, insets: cfg.insets, ratios: cfg.cellRatios };
        grid = gridRect(tree, vpD, st0, info.cols, info.rows, cfg.insets, cfg.cellRatios);
      }
    } catch (e) {
      grid = { error: String((e && e.message) || e) };
    }
    const s = settings() ?? {};
    const pick = {};
    for (const k of ["zoom", "font_size", "ui_font_size", "terminal_padding", "padding", "terminal_line_height", "terminal_cell_width", "terminal_font_size"]) {
      if (k in s) pick[k] = s[k];
    }
    const snap = {
      at: new Date().toISOString(),
      layout: shared("layout") ?? null,
      overlayOpen: this.overlayId ?? null,
      vpCache: this.vp ?? null,
      lastVpAttempt,
      taskAttempt,
      sinkSize: this.size ?? null,
      windowJson,
      settings: pick,
      focused: term ? { pane: term.pane ?? null, terminal: term.terminal ?? null, shown: term.shown ?? null } : null,
      gridInput,
      grid,
    };
    setShared("quickselect.debug", JSON.parse(JSON.stringify(snap)));
    notify({ title: "Quick Select", body: "Diagnostics written to shared state.", level: "info", timeout: 2500 });
  }

  // A completed label: close first, then act on the capture-time terminal.
  fire(target, upper, cx) {
    const p = this.p;
    closeOverlay(p.overlay);
    setShared("quickselect.overlayId", null);
    if (p.mode === "resume") {
      const text = buildResume(p.cfg.resume.argv, target.text);
      if (upper && p.cfg.resume.pressEnterOnUpper) {
        // `hc send` pastes the text and submits it with Enter — the
        // "select once" path; no clipboard round-trip needed.
        hc(["send", p.terminal, text]).catch(() =>
          notify({ title: "Quick Select", body: "Could not send to the terminal.", level: "warning" })
        );
        return;
      }
      cx.write_to_clipboard(text);
    } else {
      cx.write_to_clipboard(target.text);
      if (!upper) return;
    }
    run("pane.focus", { terminal: p.terminal });
    run("terminal.paste");
  }

  key(e, cx) {
    if (e.key === "escape") {
      closeOverlay(this.p.overlay);
      setShared("quickselect.overlayId", null);
      // Hand the keyboard back: the overlay took focus on open.
      run("pane.focus", { terminal: this.p.terminal });
      cx.stop_propagation();
      return;
    }
    if (e.key === "backspace") {
      this.typing.backspace();
      cx.notify();
      return;
    }
    const ch = e.key_char && e.key_char.length === 1 ? e.key_char : null;
    if (!ch || !this.alphaSet.has(ch.toLowerCase())) return;
    const r = this.typing.press(ch);
    if (r.kind === "fire") {
      this.fire(this.p.targets[r.index], r.upper, cx);
      return;
    }
    cx.notify();
  }

  // One match: a translucent highlight over its cells plus the label chip at
  // its start cell (WezTerm style: the chip may cover the cells it spans).
  // Overlay-local px; the overlay window itself sits exactly on the grid.
  matchNode(m, t) {
    const g = this.p.grid;
    const c = this.p.colors;
    const box = cellRect(g, m.row, m.start, m.len);
    const lit = !this.typing.buffer || this.typing.lit(m.label);
    const chip = cellRect(g, m.row, m.start, Math.max(1, m.label.length));
    const { fontSize: fs, lineHeight } = chipText(g.cellH, this.p.chipFontScale ?? 0.88);
    return [
      div()
        .id("hl" + m.row + ":" + m.start)
        .flex_none()
        .absolute()
        .top(box.top)
        .left(box.left)
        .w(box.width)
        .h(box.height)
        .bg(lit ? c.matchBg + "70" : "#00000000"),
      div()
        .id("chip" + m.row + ":" + m.start)
        .flex_none()
        .absolute()
        .top(chip.top)
        .left(chip.left)
        .w(chip.width)
        .h(chip.height)
        .items_center()
        .justify_center()
        .overflow_hidden()
        .text_size(fs)
        .line_height(lineHeight)
        .bg(lit ? c.labelBg : "#00000000")
        .text_color(lit ? c.labelFg : c.matchFg)
        .child(m.label),
    ];
  }

  render() {
    const t = theme();
    if (!this.p.overlay) {
      // The sink: zero height, but window-wide mouse moves and any size
      // change refresh the viewport cache the geometry math needs.
      const vp = readViewport("render");
      if (vp) this.vp = vp;
      // Mirror the overlay copy's close (fire/escape) — the id lives there.
      if (this.overlayId && shared("quickselect.overlayId") === null) this.overlayId = null;
      // A resize/layout change while an overlay is open moves (or invalidates)
      // the grid the chips were placed for. Recomputing mid-overlay would make
      // old chip elements land on new cells — silently wrong — so close it and
      // let the next open recompute. The signature is the design-px main rect.
      if (this.overlayId && this.vp) {
        try {
          const st = settings() ?? {};
          const z = typeof st.zoom === "number" && st.zoom > 0 ? st.zoom : null;
          const m = z && mainRect(layout(), { width: this.vp.width / z, height: this.vp.height / z });
          const sig = m ? [m.x, m.y, m.w, m.h, this.vp.width, this.vp.height, z].join(",") : null;
          if (sig && this.sig && sig !== this.sig) {
            try {
              closeOverlay(this.overlayId);
            } catch {
              // already gone
            }
            this.overlayId = null;
            notify({ title: "Quick Select", body: "Layout changed — overlay closed. Reopen to refresh.", level: "info", timeout: 2200 });
          }
          if (sig) this.sig = sig;
        } catch {
          // layout()/settings() unusable this frame; keep the overlay
        }
      }
      return div()
        .id("quickselect-sink")
        .w_full()
        .h(0)
        .on_size_change((size) => {
          this.size = size;
          const v = readViewport("on_size_change");
          if (v) this.vp = v;
        })
        .on_window_mouse_move(() => {
          const v = readViewport("on_window_mouse_move");
          if (v) this.vp = v;
        });
    }
    const p = this.p;
    const bars = [];
    for (const m of p.items ?? []) bars.push(...this.matchNode(m, t));
    const fs = Math.max(8, p.grid.cellH * (p.chipFontScale ?? 0.88));
    return div()
      .id("quickselect")
      .track_focus(this.h)
      .on_key_down((e, cx) => this.key(e, cx))
      .relative()
      .size_full()
      .children(bars)
      .child(
        h_flex()
          .flex_none()
          .absolute()
          .left(0)
          .bottom(0)
          .w_full()
          .h(Math.round(p.grid.cellH * 1.4))
          .items_center()
          .px(6)
          .gap(10)
          .bg(t.background + "e0")
          .child(
            div().text_color(this.p.colors.matchFg).font_semibold().text_size(fs).child("› " + (this.typing.buffer.toUpperCase() || " "))
          )
          .child(div().text_size(fs * 0.8).text_color(t.dim).child(HINTS[p.mode] ?? HINTS.open))
      );
  }
}
