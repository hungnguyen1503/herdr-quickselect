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
   (DESIGN-px origin offsets / far-edge margins, defaults from the live
   calibration), `cellWidthRatio` / `cellHeightRatio` (font advance and line
   box as a share of `font_size`), `chipFontScale` (label size as a share of
   the cell height, default 0.88).

## Code map

- `mods/quickselect/match.js` — patterns, ANSI strip, leftmost-longest overlap,
  `uniqueTargets` (dedupe + bottom-first order).
- `mods/quickselect/labels.js` — label allocation (1-char tier, then distinct
  2-char pairs, then doubles) + `Typing` state machine.
- `mods/quickselect/screen.js` — `hc read --json` parser.
- `mods/quickselect/geometry.js` — pane cell grid in DESIGN px (device px ÷
  zoom; spike 5 documents the three spaces): `mainRect` (layout-tree
  arithmetic), `gridRect` (origin = main + calibrated insets; cell pitch
  DERIVED by `solvePitch`: the one integer device-px pitch with
  `floor(span / pitch) == cols` (rows likewise), span = main block minus
  insets and terminal padding on both sides, converted to design px only
  after rounding; fail loud when no integer fits; staleness guard), `cellRect` (cell → overlay-local px,
  clamped), `mergeState` (re-apply the app's persisted click-state sizes).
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

The reconstruction (`mods/quickselect/geometry.js`). v1.1 shipped this and the
chips STILL collapsed onto the pane's left gutter on a live machine (user
report 2026-12-01) — that failure is why this section now records the actual
root cause instead of the desk-calibration that produced it:

**Root cause: THREE coordinate spaces, silently mixed.**

1. `window.viewport_size()` returns DEVICE px (live: 1840×1080 — and the
   `quickselect.debug` probe proved it answers from tasks too,
   `taskAttempt: {where:"task", ok:true}`, not only from render/event
   callbacks as first believed).
2. The layout tree, every element style, and the content drawn INSIDE an
   overlay window are DESIGN px ("write sizes as designed at zoom 1").
3. `openOverlay` `at`/`width`/`height` are window-relative DEVICE px (the
   space of TextView selection positions / event positions).

The bridge is exactly `settings().zoom` (device = design × 1.1; confirmed
twice: sink block `on_size_change` width 1367 device = (1840 − sidebar
430×1.1 − divider) within 1 px; `status` 28 design → 30.8 device). v1.1 fed
the DEVICE viewport (1840) straight into layout arithmetic written in DESIGN
px and computed `cellW = gridW / cols`. Two compounding errors:

* the origin was neither space-consistent (x happened to land ≈ right via
  the fudge inset, y was 83.5 instead of 106), and
* `gridW/cols` absorbs the terminal's fit slack: real cell width is the font
  advance (146 cols × 9.0 device pitch = 1314 px), NOT the padded block width
  (1347) / 1314 = 10.14 → every column drifted a further 1.14 px right: 15 px
  at col 13, 48 px at col 42, ~2 cells at col 145. Chip band heights were
  19.4 device (17.67 "local" × zoom) instead of 17.00 — a second gutter-like
  drift vertically. That is the "chips at the gutter, highlight rects ~one
  cell wide" the user saw; it was geometry, not delivery.

**Corrected model (v1.1.1):**

1. `mainRect` — unchanged layout arithmetic, DESIGN px, with click-state
   (`layouts/.state/<name>.json`) re-applied via `mergeState`.
2. Viewport: cached device px ÷ `zoom` → design px; `gridRect` does all math
   in design px; `at`/size are multiplied back by zoom at the `openOverlay`
   call; the overlay's own drawing stays in design px.
3. Cell size from the FONT, not from avail/cols:
   `cellW = font_size × cellWidthRatio × terminal_cell_width`,
   `cellH = font_size × cellHeightRatio × terminal_line_height`
   (ratios calibrated for the bundled Caskaydia Cove Nerd Font: advance
   0.596 × 13.727 × 1.1 = 9.00 device = the FFT pitch; line box 1.126 → 17.00
   device = measured row pitch). `cols`/`rows` from `hc get` only bound the
   grid.
4. Calibrated origin: measured grid origin (481.8, 106) device = design
   (438, 96.4) = `mainRect` (438, 47) + `insets {left: 0, top: 49.4}`.

**Proof (live, this machine, zoom 1.1, maximized 1840×1080, 146×54):**
`herdr-app shot` chip detection across the whole grid: every chip left edge
sits at `481.8 + 9.0 × col` with fractional column offset **+0.022 (≈ 0.2 px
of antialias)** from col 1 through col 145 — no per-column growth; row tops
`106 + 17.0 × row`, exact to the pixel (col-145 chip at 1786.8 predicted /
1787 measured). Start cells coincide with the real glyphs on the same screen
captured between shot and read — row 40: chip c38 = `main.js:46-60`, c70 =
`gpui-kit.d.ts`, c85 = `20553`. Worst deviation < 0.3 px ≈ 0.03 cell,
inside the half-cell gate on both axes at every column.
`tests/geometry.test.mjs` pins these numbers (incl. a far-column regression
that v1.1's `avail/cols` formula fails by >1 cell).

**Fail-loud, never-guess:** `gridRect` returns null — and the mod notifies
("Could not locate the pane's pixels…", with `herdr-app do
quickselect.debug` writing every input it saw into `shared("quickselect.debug")`)
— whenever the viewport or `zoom`/`font_size` is missing or the computed grid
does not fit the main block minus one cell of slack (the stale-viewport
case). There is NO fallback rect anywhere in the geometry code. While an
overlay is open the sink re-checks a design-px main-rect signature every
render: a window resize or layout change closes the overlay ("Layout changed
— overlay closed. Reopen to refresh.") instead of letting stale chips point
at moved cells; the next open recomputes. `quickselect.close` also closes an
overlay orphaned by a mod reload (the id lives in `shared("quickselect.overlayId")`).

Guards (accuracy or nothing): the overlay is only drawn when the focused
pane fills its tab (single pane, or zoomed) — in a split tab the app does
not expose the split sizes, so Quick Select notifies instead of drawing on
the wrong pane; and not while the pane's view is scrolled off the bottom
(`panes()[i].scroll.from_bottom > 0`), since chips would then cover history,
not the captured screen. `cols`/`rows` are the active screen; alt-screen
apps report `scroll: null` and are fine.

Known environment assumptions: default pane frame for the header/inset
split (any constant error there is corrected by `insets.left/top`); font
metrics via the ratio config — other terminal fonts tune
`cellWidthRatio`/`cellHeightRatio` (the drift they cause is exactly
proportional to the column index, easy to read off a shot).
