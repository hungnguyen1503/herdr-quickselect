// Quick Select — WezTerm-style screen picking for Herdr.
//
// One mod, two copies:
//   * the sink (a zero-height layout block, place:"none") listens to
//     `quickselect.open` / `quickselect.resume` from keys.json, captures the
//     focused terminal's screen with `hc read --json`, matches, labels, and
//     opens the dialog overlay;
//   * the overlay copy renders the screen replica, takes the keyboard
//     (focus_handle + on_key_down), and on a completed label closes itself and
//     acts on the terminal that was focused at capture time.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  props,
  openOverlay,
  closeOverlay,
  focused,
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
import { STRUCTURED, TOKENS, stripAnsi, findMatches, uniqueTargets } from "./match.js";
import { assignLabels, Typing } from "./labels.js";
import { parseScreen } from "./screen.js";
import { mergeConfig, compileExtras } from "./config.js";
import { buildResume } from "./resume.js";

const HINTS = {
  open: "type a label to copy · UPPERCASE copies and pastes · Esc cancels",
  resume: 'type a label to paste "omp --resume …" · UPPERCASE also presses Enter',
};

export default class QuickSelect extends View {
  init(_props, cx) {
    this.p = props() ?? {};
    if (this.p.overlay) {
      this.typing = new Typing(this.p.labels ?? []);
      this.alphaSet = new Set(String(this.p.alphabet ?? "").toLowerCase());
      this.h = cx.focus_handle();
      this.h.focus();
      // A dialog that lost the keyboard behind another popup regains it here.
      cx.timer.after(400, () => this.h?.focus());
    } else if (!checking()) {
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

  async handle(command, _cx) {
    if (!this.claim(command)) return;
    const mode = String(command).endsWith("resume") ? "resume" : "open";
    const terminal = focused()?.terminal;
    if (!terminal) {
      notify({ title: "Quick Select", body: "No terminal has focus.", level: "warning" });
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
    const labeled = assignLabels(targets.map((t) => t.text), cfg.alphabet);
    const labelBy = new Map(labeled.map((l) => [l.text, l.label]));
    const items = matches.map((m) => ({ ...m, label: labelBy.get(m.text) }));
    const s = settings();
    const fs = Number(s.font_size) || 14;
    const charW = 0.62 * fs * (Number(s.terminal_cell_width) || 1);
    const lineH = 1.45 * fs * (Number(s.terminal_line_height) || 1);
    const cols = Math.min(200, Math.max(40, ...rows.map((r) => r.length)));
    openOverlay({
      mod: "quickselect",
      kind: "dialog",
      width: Math.ceil(cols * charW) + 28,
      height: Math.ceil(rows.length * lineH) + 72,
      props: {
        mode,
        terminal,
        rows,
        items,
        labels: labeled.map((l) => l.label.toLowerCase()),
        targets: labeled.map((l) => ({ text: l.text, label: l.label })),
        alphabet: cfg.alphabet,
        colors: cfg.colors,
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

  rowNode(index, rowText, t) {
    const p = this.p;
    const fs = Number(settings().font_size) || 14;
    const items = (p.items ?? []).filter((m) => m.row === index);
    if (!items.length) {
      return h_flex().flex_none().h(Math.ceil(1.45 * fs)).child(div().child(rowText.length ? rowText : " "));
    }
    const c = p.colors;
    const cells = [];
    let pos = 0;
    for (const m of items) {
      if (m.start > pos) cells.push(div().text_color(t.dim).child(rowText.slice(pos, m.start)));
      const lit = !this.typing.buffer || this.typing.lit(m.label);
      const labelShown = m.label.length <= m.len ? m.label : m.label.slice(0, Math.max(1, m.len));
      cells.push(
        div()
          .text_color(lit ? c.labelFg : t.dim)
          .bg(lit ? c.labelBg : t.surface)
          .child(labelShown)
      );
      const rest = m.text.slice(labelShown.length);
      if (rest) cells.push(div().text_color(c.matchFg).bg(c.matchBg).child(rest));
      pos = m.start + m.len;
    }
    if (pos < rowText.length) cells.push(div().text_color(t.dim).child(rowText.slice(pos)));
    return h_flex().flex_none().h(Math.ceil(1.45 * fs)).children(cells);
  }

  render() {
    const t = theme();
    if (!this.p.overlay) return div().id("quickselect-sink").h(0).w(0);
    const p = this.p;
    return v_flex()
      .id("quickselect")
      .track_focus(this.h)
      .on_key_down((e, cx) => this.key(e, cx))
      .w_full()
      .h_full()
      .flex_none()
      .p(12)
      .bg(t.background)
      .text_color(t.foreground)
      .font_family(settings().font_family ?? "JetBrains Mono")
      .text_size(Number(settings().font_size) || 14)
      .children((p.rows ?? []).map((r, i) => this.rowNode(i, r, t)))
      .child(
        h_flex()
          .flex_none()
          .pt(8)
          .gap(10)
          .justify_between()
          .items_center()
          .child(
            div()
              .text_color(t.accent)
              .font_semibold()
              .child("› " + (this.typing.buffer.toUpperCase() || "\u00a0"))
          )
          .child(div().text_size(11.5).text_color(t.dim).child(HINTS[p.mode] ?? HINTS.open))
      );
  }
}
