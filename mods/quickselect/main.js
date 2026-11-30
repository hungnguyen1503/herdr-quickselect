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
} from "herdr";
import { STRUCTURED, TOKENS, stripAnsi, findMatches, uniqueTargets } from "./match.js";
import { assignLabels, Typing } from "./labels.js";
import { parseScreen } from "./screen.js";
import { mergeConfig, compileExtras } from "./config.js";
import { buildResume } from "./resume.js";
import { gridRect, cellRect, mergeState } from "./geometry.js";

const HINTS = {
  open: "type a label to copy · UPPERCASE copies and pastes · Esc cancels",
  resume: 'type a label to paste "omp --resume …" · UPPERCASE also presses Enter',
};

// Window px; `window.viewport_size()` is only valid inside render/event host
// calls (the pattern hover-focus uses), so the sink caches it on mouse moves.
function readViewport() {
  try {
    if (typeof window !== "undefined" && typeof window.viewport_size === "function") {
      const vp = window.viewport_size();
      if (vp && typeof vp.width === "number" && typeof vp.height === "number" && vp.width > 0 && vp.height > 0) {
        return vp;
      }
    }
  } catch {
    // not inside a host call
  }
  return null;
}

export default class QuickSelect extends View {
  init(_props, cx) {
    this.p = props() ?? {};
    if (this.p.overlay) {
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

  async close(_cx) {}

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
    const patterns = (mode === "resume" ? TOKENS : STRUCTURED).concat(compileExtras(cfg.patterns.extra));
    const matches = findMatches(rows, patterns);
    const targets = uniqueTargets(matches);
    if (!targets.length) {
      notify({ title: "Quick Select", body: "Nothing to select on this screen.", level: "warning" });
      return;
    }
    const viewport = readViewport() ?? this.vp;
    const layoutTree = await this.effectiveLayout();
    const g = gridRect(layoutTree, viewport, gridInfo.cols, gridInfo.rows, cfg.insets);
    if (!g) {
      notify({
        title: "Quick Select",
        body: "Could not locate the pane's pixels. Move the pointer inside the window and retry.",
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
    this.overlayId = openOverlay({
      mod: "quickselect",
      kind: "window",
      frame: "none",
      at: { x: g.x, y: g.y },
      width: Math.round(g.w),
      height: Math.round(g.h),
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
  }

  // A completed label: close first, then act on the capture-time terminal.
  fire(target, upper, cx) {
    const p = this.p;
    closeOverlay(p.overlay);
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
    const fs = Math.max(8, g.cellH * (this.p.chipFontScale ?? 0.88));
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
        .line_height(fs)
        .bg(lit ? c.labelBg : "#00000000")
        .text_color(lit ? c.labelFg : t.muted)
        .child(m.label),
    ];
  }

  render() {
    const t = theme();
    if (!this.p.overlay) {
      // The sink: zero height, but window-wide mouse moves refresh the
      // viewport cache the geometry math needs.
      this.vp = readViewport() ?? this.vp;
      return div().id("quickselect-sink").h(0).w(0).on_window_mouse_move(() => {
        this.vp = readViewport() ?? this.vp;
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
            div().text_color(t.accent).font_semibold().text_size(fs).child("› " + (this.typing.buffer.toUpperCase() || " "))
          )
          .child(div().text_size(fs * 0.8).text_color(t.dim).child(HINTS[p.mode] ?? HINTS.open))
      );
  }
}
