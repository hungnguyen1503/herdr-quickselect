// Quick Select — WezTerm-style screen picking for Herdr.
//
// One mod, two copies:
//   * the sink (a zero-height layout block, place:"none") receives
//     `quickselect.open` / `quickselect.resume`, captures the focused
//     terminal's visible rows, and opens a dialog. Nothing is awaited between
//     the command and the dialog, so the keys typed next do not reach the
//     terminal;
//   * the dialog copy draws those rows with a label in front of every match,
//     takes the keyboard, and copies or pastes the chosen text into the
//     terminal it was captured from.
// Positions come from the captured text itself, so splits, zoom, fonts, wrapped
// lines and wide characters need no pixel arithmetic.
import { View, div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import {
  props,
  openOverlay,
  closeOverlay,
  focused,
  panes,
  terminals,
  terminalRows,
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
  keys,
} from "herdr";
import { visibleRange, captureLines, rowSegments, pieces, fitFontSize, LINE_HEIGHT } from "./capture.js";
import { matchesForMode, uniqueTargets } from "./match.js";
import { assignLabels, capacity, Typing } from "./labels.js";
import { mergeConfig, compileExtras } from "./config.js";
import { buildResume } from "./resume.js";
import { resolveBindings, classifyOverlayKey, shouldClaim } from "./keys.js";

let keysBound = false;

const HINTS = {
  open: "type a label to copy · UPPERCASE copies and pastes · Esc cancels",
  resume: 'type a label to paste "omp --resume …" · UPPERCASE also presses Enter',
};
const TITLES = { open: "Copy", resume: "Resume" };
const DIALOG_WIDTH = 0.92; // share of the window
const DIALOG_HEIGHT = 0.85; // the app's dialog height limit
const PAD = 12;
const FOOTER = 30;

const warn = (body) => notify({ title: "Quick Select", body, level: "warning" });

async function loadConfig() {
  const fromShared = shared("quickselect.config");
  if (fromShared && typeof fromShared === "object") return mergeConfig(fromShared);
  const text = await readTextFile(appHome() + "/quickselect.json");
  if (text) {
    try {
      return mergeConfig(JSON.parse(text));
    } catch {
      warn("quickselect.json is not valid JSON; using defaults.");
    }
  }
  return mergeConfig(null);
}

function closeOpenDialog() {
  const id = shared("quickselect.overlayId");
  if (typeof id !== "string") return;
  setShared("quickselect.overlayId", null);
  try {
    closeOverlay(id);
  } catch {
    // already gone
  }
}

// The focused terminal's visible lines, read synchronously.
function capture() {
  const at = focused();
  const terminal = at?.shown ?? at?.terminal;
  if (!terminal) return warn("No terminal has focus.");
  const read = (from, count) => terminalRows(terminal, from, count);
  const head = read(0, 1);
  if (!head) return warn("Could not read the focused terminal.");
  const scroll = at.pane ? panes().find((p) => p.pane === at.pane)?.scroll : null;
  const screenRows = terminals().find((t) => t.address === terminal)?.rows ?? head.total;
  const { from, to } = visibleRange(scroll, head.total, screenRows);
  const captured = captureLines(read, from, to);
  if (!captured) return warn("Could not read the focused terminal.");
  return { terminal, ...captured };
}

export default class QuickSelect extends View {
  init(_props, cx) {
    this.p = props() ?? {};
    if (this.p.overlay) this.initDialog(cx);
    else if (!checking()) {
      cx.spawn(async () => {
        for (;;) {
          const command = await nextCommand();
          if (command) this.handle(String(command));
        }
      });
    }
  }

  async close() {
    if (this.p.overlay && shared("quickselect.overlayId") === this.p.overlay) setShared("quickselect.overlayId", null);
  }

  // ---------- sink ----------

  handle(command) {
    if (command === "close") {
      closeOpenDialog();
      return;
    }
    if (command.endsWith("paste")) return this.paste();
    // Several shown copies each hear one key press; only one acts on it.
    const now = Date.now();
    if (!shouldClaim(shared("quickselect.claim"), command, now)) return;
    setShared("quickselect.claim", { cmd: command, at: now });
    const captured = capture();
    if (!captured) return;
    closeOpenDialog();
    openOverlay({
      mod: "quickselect",
      kind: "dialog",
      width: DIALOG_WIDTH,
      props: { mode: command.endsWith("resume") ? "resume" : "open", ...captured },
    });
  }

  // Sent by the dialog after it closed. terminal.paste goes to whatever holds
  // the keyboard, so make sure that is where the text was captured from.
  paste() {
    const terminal = shared("quickselect.paste");
    if (typeof terminal !== "string") return; // another copy took it
    setShared("quickselect.paste", null);
    const at = focused();
    if ((at?.shown ?? at?.terminal) !== terminal) {
      // Focus moved while the dialog was open, or a peek or preview had it.
      if (!panes().some((p) => p.terminal === terminal)) return warn("Copied, not pasted: use your paste key in that view.");
      run("pane.focus", { terminal });
    }
    run("terminal.paste");
  }

  // ---------- dialog ----------

  initDialog(cx) {
    setShared("quickselect.overlayId", this.p.overlay);
    this.mode = this.p.mode === "resume" ? "resume" : "open";
    this.done = false;
    this.cfg = null;
    this.scroll = ScrollHandle.new();
    const chords = resolveBindings(checking() ? [] : keys());
    this.openChords = chords.openChords;
    this.resumeChords = chords.resumeChords;
    if (!checking() && !keysBound) {
      const context = "QuickSelect";
      try {
        cx.bind_keys([
          ...["ctrl-c", "ctrl-g"].map((keystroke) => ({ keystroke, action: "quickselect_cancel", context })),
          ...[...this.openChords].map((keystroke) => ({ keystroke, action: "quickselect_open", context })),
          ...[...this.resumeChords].map((keystroke) => ({ keystroke, action: "quickselect_resume", context })),
        ]);
        keysBound = true;
      } catch {
        // on_key_down still handles the chords
      }
    }
    this.h = cx.focus_handle();
    this.h.focus();
    this.queued = []; // label keys typed before the config is read
    cx.spawn(async (spawnCx) => {
      this.cfg = await loadConfig();
      if (this.done) return;
      this.label();
      for (const act of this.queued) this.type(act, spawnCx);
      spawnCx.notify();
    });
  }

  // Matches and labels for the current mode over the captured lines.
  label() {
    const { lines } = this.p;
    const cfg = this.cfg;
    const found = matchesForMode(lines, this.mode, compileExtras(cfg.patterns.extra));
    const unique = uniqueTargets(found);
    if (!unique.length) {
      warn("Nothing to select on this screen.");
      this.dismiss();
      return;
    }
    const limit = capacity(cfg.alphabet);
    this.dropped = Math.max(0, unique.length - limit);
    this.targets = assignLabels(unique.slice(0, limit).map((t) => t.text), cfg.alphabet);
    const labels = new Map(this.targets.map((t) => [t.text, t.label]));
    this.byLine = lines.map(() => []);
    for (const m of found) {
      const label = labels.get(m.text);
      if (label) this.byLine[m.line].push({ ...m, label });
    }
    this.typing = new Typing(this.targets.map((t) => t.label));
    // Room for the labels drawn in front of matches, on the fullest row.
    let extra = 0;
    let rows = 0;
    this.byLine.forEach((matches, i) => {
      rows += lines[i].length;
      let offset = 0;
      for (const text of lines[i]) {
        const chips = matches.filter((m) => m.start >= offset && m.start < offset + text.length);
        extra = Math.max(extra, chips.reduce((n, m) => n + m.label.length + 1, 0));
        offset += text.length;
      }
    });
    this.rows = rows;
    this.cols = this.p.cols + extra;
    this.scroll.scroll_to_item(rows - 1); // newest output first in view
  }

  // Closing gives the keyboard back to whatever had it, so cancel is just this.
  dismiss() {
    if (this.done) return false;
    this.done = true;
    closeOverlay(this.p.overlay);
    setShared("quickselect.overlayId", null);
    return true;
  }

  // The same chord closes the dialog; the other one relabels in place.
  switchMode(mode) {
    if (mode === this.mode) return this.dismiss();
    this.mode = mode;
    if (this.cfg) this.label();
  }

  // Close first, then act on the terminal the text was captured from.
  fire(target, upper, cx) {
    if (!this.dismiss()) return;
    const { terminal } = this.p;
    let text = target.text;
    if (this.mode === "resume") {
      text = buildResume(this.cfg.resume.argv, target.text);
      if (upper && this.cfg.resume.pressEnterOnUpper) {
        // `hc send` pastes and presses Enter; the clipboard is left alone.
        hc(["send", terminal, text])
          .then((r) => r.code !== 0 && warn("Could not send to the terminal."))
          .catch(() => warn("Could not send to the terminal."));
        return;
      }
    }
    cx.write_to_clipboard(text);
    if (this.mode === "resume" || upper) {
      setShared("quickselect.paste", terminal);
      run("quickselect.paste");
    }
  }

  key(e, cx) {
    const act = classifyOverlayKey(e, this.openChords, this.resumeChords);
    if (act.kind === "ignore" || act.kind === "pass") return;
    cx.stop_propagation();
    if (act.kind === "cancel") return this.dismiss();
    if (act.kind === "mode") this.switchMode(act.mode);
    else if (!this.typing) this.queued.push(act);
    else this.type(act, cx);
    cx.notify();
  }

  // One label keystroke: a letter or backspace.
  type(act, cx) {
    if (this.done) return;
    if (act.kind === "backspace") return this.typing.backspace();
    if (!this.cfg.alphabet.toLowerCase().includes(act.ch.toLowerCase())) return;
    const r = this.typing.press(act.ch);
    if (r.kind === "fire") this.fire(this.targets[r.index], r.upper, cx);
  }

  // ---------- drawing ----------

  render() {
    if (!this.p.overlay) return div().id("quickselect-sink").w_full().h(0);

    const root = v_flex()
      .id("quickselect")
      .key_context("QuickSelect")
      .track_focus(this.h)
      .on_action("quickselect_cancel", () => this.dismiss())
      .on_action("quickselect_open", (_e, cx) => {
        this.switchMode("open");
        cx.notify();
      })
      .on_action("quickselect_resume", (_e, cx) => {
        this.switchMode("resume");
        cx.notify();
      })
      .on_key_down((e, cx) => this.key(e, cx))
      // a window resize alone does not re-run render; refit the text
      .on_size_change((_size, cx) => cx.notify())
      .w_full();
    if (!this.typing) return root.p(PAD).child("Reading the screen…");

    const t = theme();
    const s = settings();
    const zoom = s.zoom > 0 ? s.zoom : 1;
    const viewport = globalThis.window?.viewport_size?.();
    const width = viewport ? (viewport.width / zoom) * DIALOG_WIDTH : 900;
    const height = viewport ? (viewport.height / zoom) * DIALOG_HEIGHT : 600;
    const size = fitFontSize(s.font_size || 14, this.cols, this.rows, width - PAD * 2 - 4, height - FOOTER - PAD * 2 - 4);
    const look = {
      ...this.cfg.colors,
      chipSize: Math.round(size * this.cfg.chipFontScale * 2) / 2,
      rowHeight: Math.round(size * LINE_HEIGHT),
    };

    const rows = [];
    this.p.lines.forEach((line, i) => {
      let offset = 0;
      for (const text of line) {
        rows.push(this.row(text, offset, this.byLine[i], look));
        offset += text.length;
      }
    });

    return root
      .bg(t.background)
      .text_color(t.foreground)
      .child(
        v_flex()
          .id("quickselect-screen")
          .flex_none()
          .max_h(Math.floor(height) - FOOTER - 2)
          .overflow_y_scroll()
          .track_scroll(this.scroll)
          .p(PAD)
          .font_family(s.font_family || "JetBrains Mono")
          .text_size(size)
          .line_height(LINE_HEIGHT)
          .children(rows)
      )
      .child(this.footer(t));
  }

  // One screen row. Text is drawn in small pieces so that, in a window too
  // narrow for the row even at the smallest font, it wraps instead of clipping.
  row(text, offset, matches, look) {
    const parts = [];
    for (const part of rowSegments(text, offset, matches)) {
      const lit = part.match && this.typing.lit(part.match.label);
      const spans = pieces(part.text).map((piece) => {
        const span = div().flex_none().child(piece);
        return lit ? span.bg(look.matchBg + "40") : span;
      });
      if (part.head) {
        const chip = div()
          .flex_none()
          .px(2)
          .mr(1)
          .rounded(3)
          .font_bold()
          .text_size(look.chipSize)
          .bg(lit ? look.labelBg : look.matchBg)
          .text_color(lit ? look.labelFg : look.matchFg)
          .child(part.match.label);
        // the label never wraps away from the start of its match
        spans[0] = h_flex().flex_none().items_center().child(chip).child(spans[0]);
      }
      parts.push(...spans);
    }
    return h_flex().flex_none().flex_wrap().min_h(look.rowHeight).items_center().whitespace_nowrap().children(parts);
  }

  footer(t) {
    const typed = this.typing.buffer;
    const c = this.cfg.colors;
    const bar = h_flex()
      .flex_none()
      .h(FOOTER)
      .px(PAD)
      .gap(10)
      .items_center()
      .border_t_1()
      .border_color(t.border)
      .text_size(12)
      .child(div().flex_none().font_semibold().child(TITLES[this.mode]));
    if (typed) bar.child(div().flex_none().px(6).rounded(3).font_bold().bg(c.matchBg).text_color(c.matchFg).child(typed.toUpperCase()));
    bar.child(div().flex_1().min_w_0().truncate().text_color(t.dim).child(HINTS[this.mode]));
    if (this.dropped) bar.child(div().flex_none().text_color(t.dim).child(`${this.dropped} more matches not labelled`));
    return bar;
  }
}
