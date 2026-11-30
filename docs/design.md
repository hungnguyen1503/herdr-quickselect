# Quick Select — design

Why this mod is built this way. The engineer-approved concept (Bunny-authored,
QUICKSELECT-001) is reproduced below, with the four implementation spikes
resolved at the end and personal paths replaced by `~`.

## Concept

WezTerm Quick Select (https://wezterm.org/quickselect.html) for Herdr: scan the
focused terminal's screen, label matches with 1-2 letter hints, type the label
to act. Two entry points, mirroring the `~/.config/wezterm/wezterm.lua`
patterns (lines 328-425):

| Key (section `terminal` in `keys.json`) | Mod command | Mode |
|:--|:--|:--|
| `ctrl-shift-space` | `quickselect.open` | Structured set: WezTerm built-ins + wezterm.lua extras → **copy** (UPPERCASE: copy **and paste**) |
| `ctrl-shift-q` | `quickselect.resume` | Token mode (words/identifiers/numbers) → composes **`omp --resume <token>`** and pastes it: select once, session resumed. |

`Esc` cancels.

## Behaviour contract

1. **Capture**: `focused().terminal` → `hc(["read", t, "--json", "--lines", "0"])`
   (visible screen). Strip ANSI. Rows kept with their index. If no focused
   terminal: `notify({level:"warning"})`, no overlay.
2. **Match** (pure module `mods/quickselect/match.js`, JS regex, no deps):
   - *Structured set* = WezTerm built-ins (URL, unix path fragment, git sha
     7-40 hex, IPv4/IPv6, `0x…` hex, number ≥4 digits, `#rrggbb`, UUID,
     `sha256:` docker digest, diff `a/` `b/` lines) + the wezterm.lua
     `quick_select_patterns` extras (Windows drive path, UNC path,
     `file.ext[:line[:col]]` with the extension list, MAC, ISO date-time,
     clock time, kernel `[ 0.123]` uptime stamp, semver, hex literal with
     `UL` suffix).
   - *Token set* = the two patterns of wezterm.lua `CTRL|SHIFT q`: identifier
     `[A-Za-z_][A-Za-z0-9_]*(?:[.\-\/][A-Za-z0-9_]+)*` and number
     `[0-9]+(?:\.[0-9]+)*`.
   - Overlap rule (WezTerm): leftmost-longest wins within a row; earlier
     pattern wins ties; no nested matches. Matches never span rows.
   - **Identical text → one label** (WezTerm behaviour); label order nearest
     the bottom of the screen first.
   - Alphabet default `asdfqwerzxcvjklmiuopghtybn` (WezTerm default, 26
     letters), configurable. 1-char labels while matches ≤ alphabet length,
     else 2-char with no label a prefix of another.
3. **UI (v1.1: in-place hints, no dialog)**: the sink reconstructs the focused
   pane's terminal cell grid in window pixels (see "Spike 5" below) and opens
   `openOverlay({mod:"quickselect", kind:"window", frame:"none", at:{x,y},
   width, height})` — a transparent, borderless, undimmed overlay sitting
   exactly on the terminal grid. The overlay copy paints, per match, a
   translucent highlight rectangle over the match's cells (`bg #2d3f76` at
   ~44% alpha; the terminal's real glyphs show through underneath) and the
   label as an amber chip `fg #222436 / bg #ffc777` at the match's start cell
   (colors configurable). A thin bar inside the bottom of the pane shows the
   typed input and a hint (`type a label to copy · UPPERCASE copies and
   pastes · Esc cancels`, resume mode: `type a label to paste "omp --resume …"
   · UPPERCASE also presses Enter`). Typed letters narrow: wrong prefix =
   no-op, chips dim; Backspace edits; unambiguous full label fires
   immediately. Labels render at `cellH × chipFontScale` (default 0.88 — on
   the calibrated machine that equals the terminal's own rendered text size,
   so a label cell shows its label at the size of the glyph it replaces).
   UPPERCASE = every letter of the label typed Shift/Caps (WezTerm uses the
   last letter's case; whole-label is unambiguous to read back in the bottom
   bar). The overlay takes the keyboard on open (`this.h.focus()`) and hands
   it back on close (`pane.focus` of the capture-time terminal). When the
   geometry cannot be computed — no viewport yet, scrolled-up history, or the
   focused pane shares its tab with siblings (chip positions would land on
   the wrong text) — Quick Select notifies and does NOT open; there is no
   silent fallback to a dialog.
4. **Actions** (all after `closeOverlay`, then act on the terminal that was
   focused at capture time):
   - `open`, lowercase: `cx.write_to_clipboard(text)` (gpui-kit
     `App.write_to_clipboard`).
   - `open`, UPPERCASE: copy, then paste into the terminal **without Enter**.
   - `resume`, lowercase: command = `omp --resume <token>` (argv
     configurable); copy it and paste at the prompt, **no Enter** (so the
     engineer can review).
   - `resume`, UPPERCASE: paste and press Enter. This is the "select once"
     path.
   - Token is the matched text verbatim (an omp session id prefix such as
     `a1b2c3d4`); resume mode does not filter tokens, the engineer picks the
     id.
5. **Config** (`docs/configuration.md`; read via `shared("quickselect.config")`
   else `appHome()/quickselect.json`): `alphabet`,
   `colors.{labelFg,labelBg,matchBg}`, `patterns.extra[]` (user regex
   strings, appended), `resume.argv` (default `["omp","--resume"]`),
   `resume.pressEnterOnUpper` (default true), `insets.{left,right,top,bottom}`
   (pane-frame chrome in window px, defaults from the screenshot calibration),
   `chipFontScale` (label size as a share of the cell height, default 0.88).

## Code map

- `mods/quickselect/match.js` — patterns, ANSI strip, leftmost-longest overlap,
  `uniqueTargets` (dedupe + bottom-first order).
- `mods/quickselect/labels.js` — label allocation (1-char tier, then distinct
  2-char pairs, then doubles) + `Typing` state machine.
- `mods/quickselect/screen.js` — `hc read --json` parser.
- `mods/quickselect/geometry.js` — pane cell grid in window px: `mainRect`
  (layout-tree arithmetic), `gridRect` (calibrated insets + cell size from
  `hc get` cols/rows), `cellRect` (cell → overlay px, clamped),
  `mergeState` (re-apply the app's persisted click-state sizes).
- `mods/quickselect/resume.js` — POSIX-quoted resume command builder.
- `mods/quickselect/config.js` — defaults + type-checked merge.
- `mods/quickselect/main.js` — one `View`, two copies: layout **sink**
  (nextCommand loop, capture, geometry, openOverlay) and **overlay**
  (in-place chips/highlights, keyboard, actions).

## Spike outcomes (verified 2026-11-30 against herdr-app 0.1.x on Windows)

1. **Command delivery — works.** `AGENTS.md` (keys section): an action
   `<mod>.<command>` in **any** section including `terminal` is "delivered to
   that mod's `nextCommand()`", and "a mod command needs a shown copy
   listening". The engineer's live `layouts/Customized.json` already runs four
   zero-height sink blocks (`{"type":"block","content":{"mod":…},
   "size":{"px":0},"min":0}` for `auto-tile`, `dpi-zoom`, `customize-title`,
   `session-restore`), and `dpi-zoom` (also `place:"none"`) runs exactly the
   `for(;;) { const c = await nextCommand(); … }` loop in `init`
   (`mods/dpi-zoom/main.js:404-411`). `nextCommand()` resolves the full
   `quickselect.open` string (dpi-zoom also accepts the bare tail — this mod
   matches both). Multiple shown copies would each hear one press, so the sink
   claims the command once through `shared()/setShared()`.
2. **Paste without Enter — works via `run("terminal.paste")`.** The command
   registry (`herdr-app commands`) shows `terminal.paste` takes no arguments
   and pastes into the **focused** terminal; on Windows it pastes clipboard
   text. Lowercase/uppercase-copy therefore: `write_to_clipboard` →
   `run("pane.focus", {terminal})` (pins the capture-time terminal as the
   focused one) → `run("terminal.paste")`. No Enter: `terminal.paste` is the
   same command the engineer's `ctrl-shift-v` binding uses daily, which leaves
   the draft unsubmitted. `hc send` *does* append Enter ("Pasted, then
   submitted with Enter") and is used only for the resume-UPPERCASE path,
   where paste+submit in one call is exactly wanted.
3. **Overlay keyboard — works.** `AGENTS.md` line ~1115: a view grabs keys
   with `this.h = cx.focus_handle()` in `init`, `.track_focus(this.h)` +
   `.on_key_down((e, cx) => …)` in `render`, and `this.h.focus()`. The shipped
   `confirm`/`prompt` dialogs do precisely this (`mods/confirm/main.js:11-29`).
   A `kind:"window"` overlay does NOT auto-close on Esc (the app gives Esc
   to the mod), so `key()` handles escape explicitly: `closeOverlay` +
   `run("pane.focus", {terminal})` hands the keyboard back to the terminal
   that was captured.
4. **Screen read — `{complete, how, text}`.** A live `hc read <t> --json
   --lines 0` sample returns a JSON object with a plain-text `text` field
   holding the visible grid rows joined by `\n` (`how: "screen"`), not a
   per-cell array. `screen.js` splits it and drops the single trailing empty
   line; `tests/fixtures/hc-read-screen.json` is an anonymised fixture of that
   shape. Consequence: positions are text columns of the stripped rows — the
   cells the in-place overlay maps through `geometry.js`. `hc get <t> --json`
   carries `cols` and `rows` (verified live: 146×52), the grid size the same
   mapping needs.

## Spike 5 (v1.1, verified 2026-11-30/12-01 against a live herdr-app window on Windows)

**Resolved: the focused pane's cell grid is reconstructible to sub-pixel
accuracy — chips and highlights land on the real glyphs.**

What exists and what does not:

- `panes()` / `focused()` / `hc get` carry no pixel geometry (checked the
  full `PaneInfo`/`TerminalInfo` types and `hc schema`); there is no pane
  rect API for a layout-sink mod.
- The app's own pane-header mods (e.g. `hover-focus`) get bounds from mouse
  events on their header element. Quick Select is not a pane header (it
  must work on any layout, including layouts without framed panes), so that
  mechanism is not available to the sink.
- `openOverlay({kind:"window", frame:"none", at:{x,y}, width, height})` is
  the right overlay: positioned, transparent (the mod draws all pixels), no
  dimming, keyboard via `focus_handle`. It does not remember a position when
  opened without `key`, so every open lands on the fresh grid rect.

The reconstruction (`mods/quickselect/geometry.js`), all in the same window
px space the layout reports:

1. `mainRect` — hover-focus's layout arithmetic: sidebar node px + root
   divider + work-body padding on the left, tabs px above, status px below,
   panel px + gap when visible. Read from `layout()`, with the app's
   persisted click-state (`layouts/.state/<name>.json` `nodes` size/hidden
   overrides) re-applied via `mergeState` so dragged widths are current even
   if `layout()` returns the base file.
2. `gridRect` — main rect inset by the pane-frame chrome (gap, border,
   30 px pane header, terminal padding, the app's left grip zone) as four
   calibrated constants `{left: 44.5, right: 2.5, top: 36.5, bottom: 6.4}`
   (window px, 100% display scaling), overridable in config.
3. Cell size from the grid extent and the terminal's own size:
   `cellW = gridW / cols`, `cellH = gridH / rows`, `cols`/`rows` from
   `hc get <t> --json`. This absorbs any `zoom`, `font_size`,
   `terminal_cell_width` / `terminal_line_height` and DPI effect without
   double-counting them.
4. Viewport: `window.viewport_size()` inside an event callback; the sink
   caches it on `on_window_mouse_move` (the pattern `hover-focus` uses —
   it is only valid inside host calls).

Calibration and proof: `herdr-app shot` of the engineer's live window
(1840×1080) vs `hc read`/`hc get` of the same pane (146×52). The rendered
terminal grid measured from the screenshot: origin x 482.5, row-0 top y
151.5, cellW 9.23 ± 0.01, cellH 17.041 — all rows/cols fit those linears to
<1 px over the full grid (52 row bands and the dash-rule spans located by
pixel scan). The formula over the live layout at shot time (sidebar 429 px,
tabs 107 px, work-body padding 8, panel hidden, status 28) returns exactly
`x 482.5, y 151.5, cellW 9.2260, cellH 17.0404` — worst deviation < 0.5 px,
≈ 0.05 cell, far inside the half-cell gate. `tests/geometry.test.mjs` pins
that fixture; the `.tmp` scan/fit scripts are scratch, not shipped.

Guards (accuracy or nothing): the overlay is only drawn when the focused
pane fills its tab (single pane, or zoomed) — in a split tab the app does
not expose the split sizes, so Quick Select notifies instead of drawing on
the wrong pane; and not while the pane's view is scrolled off the bottom
(`panes()[i].scroll.from_bottom > 0`), since chips would then cover history,
not the captured screen. `cols`/`rows` are the active screen; alt-screen
apps report `scroll: null` and are fine.

Known environment assumptions: display scaling 100% (window px == shot px,
verified in the calibration shot); default pane frame (header 30 px, gap 8,
border 1); inset constants drift if a layout frames panes very differently —
`insets` in quickselect.json rebases them without a code change.
