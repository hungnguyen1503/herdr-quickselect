// Quick Select — WezTerm-style screen picking for Herdr.
//
// The keys run Herdr's own `mod.open`, which creates this dialog inside the
// chord's key dispatch: it holds the keyboard before the next key is read, so
// nothing typed after the chord can reach the terminal. Never route the chord
// through a mod command (`nextCommand()`): that arrives later, and keys typed
// meanwhile go to the shell.
//
// The dialog reads the focused terminal's visible rows while loading, draws
// them with a label in front of every match, and copies or pastes the chosen
// text into the terminal it was captured from. Positions come from the captured
// text itself, so splits, zoom, fonts, wrapped lines and wide characters need
// no pixel arithmetic.
//
// mod.json (here and in ../quickselect-resume) opens this view with
// `props.mode` through an overlay layout; `props.overlay` is the dialog's id.
import { View, div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import {
  props,
  closeOverlay,
  focused,
  panes,
  terminals,
  terminalRows,
  hc,
  notify,
  run,
  shared,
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
import { resolveBindings, classifyOverlayKey, OPEN_ACTION, RESUME_ACTION } from "./keys.js";

let keysBound = false;
// Herdr runs a close later, so keys already typed can still land on the closing
// dialog. An open chord there queues its dialog behind the close, and everything
// typed since is that dialog's input.
let handoff = null;

const HINTS = {
  open: "type a label to copy · UPPERCASE copies and pastes · Esc cancels",
  resume: 'type a label to paste "omp --resume …" · UPPERCASE also presses Enter',
};
const TITLES = { open: "Copy", resume: "Resume" };
// The dialog's share of the window, as in mod.json's overlay.
const DIALOG_WIDTH = 0.92;
const DIALOG_HEIGHT = 0.85;
const PAD = 12;
const FOOTER = 30;
const COPY_RETRIES = 5;
const COPY_RETRY_MS = 20;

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

// Windows lets one program hold the clipboard at a time, and GPUI drops a write
// that loses, silently. Only reading it back tells.
function copied(text, cx) {
  cx.write_to_clipboard(text);
  return cx.read_from_clipboard() === text;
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
    this.mode = this.p.mode === "resume" ? "resume" : "open";
    this.done = false;
    this.copying = false;
    this.cfg = null;
    this.screen = null;
    // Only mod.open makes a dialog; `herdr-app check` and a layout block do not.
    if (!this.p.overlay) return;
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
    this.queued = handoff ?? []; // keys waiting for the labels
    handoff = null;
    this.screen = checking() ? null : capture();
    if (!this.screen) return this.dismiss();
    cx.spawn(async (spawnCx) => {
      this.cfg = await loadConfig();
      if (this.done) return;
      this.label();
      this.replay(spawnCx);
      spawnCx.notify();
    });
  }

  // Matches and labels for the current mode over the captured lines.
  label() {
    const { lines } = this.screen;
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
    this.cols = this.screen.cols + extra;
    this.scroll.scroll_to_item(rows - 1); // newest output first in view
  }

  // Closing gives the keyboard back to whatever had it, so cancel is just this.
  dismiss() {
    if (this.done) return false;
    this.done = true;
    closeOverlay(this.p.overlay);
    return true;
  }

  // The same chord closes the dialog; the other one relabels in place.
  switchMode(mode) {
    if (mode === this.mode) return this.dismiss();
    this.mode = mode;
    if (this.cfg) this.label();
  }

  // Act on the terminal the text was captured from.
  fire(target, upper, cx) {
    const { terminal } = this.screen;
    let text = target.text;
    if (this.mode === "resume") {
      text = buildResume(this.cfg.resume.argv, target.text);
      if (upper && this.cfg.resume.pressEnterOnUpper) {
        // `hc send` pastes and presses Enter; the clipboard is left alone.
        if (!this.dismiss()) return;
        hc(["send", terminal, text])
          .then((r) => r.code !== 0 && warn("Could not send to the terminal."))
          .catch(() => warn("Could not send to the terminal."));
        return;
      }
    }
    const paste = this.mode === "resume" || upper;
    // Nothing is pasted unless the clipboard really holds the text: a paste
    // would otherwise send the shell whatever was there before.
    const finish = () => {
      if (this.dismiss() && paste) this.paste(terminal);
      this.replay(cx);
    };
    if (copied(text, cx)) return finish();
    // Busy: stay open, so the keyboard stays here, and try again shortly.
    this.copying = true;
    cx.spawn(async (spawnCx) => {
      for (let i = 0; i < COPY_RETRIES; i++) {
        await spawnCx.sleep(COPY_RETRY_MS);
        if (this.done) return; // cancelled meanwhile
        if (copied(text, spawnCx)) return finish();
      }
      if (this.dismiss()) warn("Clipboard busy: nothing copied. Try again.");
      this.replay(spawnCx);
    });
  }

  // terminal.paste goes to whatever holds the keyboard, so make sure that is
  // where the text was captured from. Herdr runs these after the close above.
  paste(terminal) {
    const at = focused();
    if ((at?.shown ?? at?.terminal) !== terminal) {
      // Focus moved while the dialog was open, or a peek or preview had it.
      if (!panes().some((p) => p.terminal === terminal)) return warn("Copied, not pasted: use your paste key in that view.");
      run("pane.focus", { terminal });
    }
    run("terminal.paste");
  }

  key(e, cx) {
    const act = classifyOverlayKey(e, this.openChords, this.resumeChords);
    const ours = act.kind !== "ignore" && act.kind !== "pass";
    // A closing dialog still holds the keyboard: nothing typed there falls through.
    if (!ours && !this.done) return;
    cx.stop_propagation();
    if (ours) this.act(act, cx);
  }

  act(act, cx) {
    if (this.done) return this.late(act);
    if (act.kind === "cancel") return this.dismiss();
    // Until labels exist, and while a copy is retried, keys wait their turn.
    // A chord with nothing ahead of it closes or switches the loading dialog.
    if (this.copying || (!this.typing && (act.kind !== "mode" || this.queued.length))) return this.queued.push(act);
    if (act.kind === "mode") this.switchMode(act.mode);
    else this.type(act, cx);
    cx.notify();
  }

  replay(cx) {
    for (const act of this.queued.splice(0)) this.act(act, cx);
  }

  // A key for a dialog that is already closing. Without a chord before it, it
  // was typed after a pick or a cancel and is dropped.
  late(act) {
    if (handoff) return handoff.push(act);
    if (act.kind !== "mode") return;
    handoff = [];
    const [command, name] = (act.mode === "resume" ? RESUME_ACTION : OPEN_ACTION).split(":");
    run(command, { name });
  }

  // One label keystroke: a letter or backspace.
  type(act, cx) {
    if (act.kind === "backspace") return this.typing.backspace();
    if (!this.cfg.alphabet.toLowerCase().includes(act.ch.toLowerCase())) return;
    const r = this.typing.press(act.ch);
    if (r.kind === "fire") this.fire(this.targets[r.index], r.upper, cx);
  }

  // ---------- drawing ----------

  render() {
    if (!this.screen) return div();

    const root = v_flex()
      .id("quickselect")
      .key_context("QuickSelect")
      .track_focus(this.h)
      .on_action("quickselect_cancel", (_e, cx) => this.act({ kind: "cancel" }, cx))
      .on_action("quickselect_open", (_e, cx) => this.act({ kind: "mode", mode: "open" }, cx))
      .on_action("quickselect_resume", (_e, cx) => this.act({ kind: "mode", mode: "resume" }, cx))
      .on_key_down((e, cx) => this.key(e, cx))
      // a window resize alone does not re-run render; refit the text
      .on_size_change((_size, cx) => cx.notify())
      .size_full();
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
    this.screen.lines.forEach((line, i) => {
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
          .flex_1()
          .min_h_0()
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
