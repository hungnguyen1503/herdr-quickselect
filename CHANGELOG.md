# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.1.0] - 2026-12-26

### Changed

- **Rebind the keys** to `mod.open:quickselect` and
  `mod.open:quickselect-resume`, and copy the new `mods/quickselect-resume`
  folder beside `mods/quickselect`. The `quickselect.*` commands are gone.
- No layout block is needed any more.
- The dialog has a fixed height.

### Fixed

- Keys typed right after the chord no longer reach the shell. 2.0.0 still
  leaked keys typed within a few milliseconds.
- Pressing the chord again right after a pick or a cancel reopens Quick Select
  with the keys typed since. Before, the closing dialog swallowed the chord, and
  on a slow frame a key could reach the shell.
- A copy that lost the clipboard to another program is retried. If it stays
  busy, a toast says nothing was copied and nothing is pasted. Before, the
  dialog closed without a word.

## [2.0.0] - 2026-12-26

### Changed

- **Labels moved into a picker dialog.** The focused terminal's visible rows
  open in a dialog with a label in front of each match, replacing chips drawn
  over the live terminal. It works in split tabs, zoomed panes, scrolled
  history and at any font, zoom or window size. Terminal colours are not shown.
- Needs Herdr desktop 0.1.21 (`terminalRows`).
- Token mode keeps ids that start with a digit whole (omp session ids) and
  matches non-English words.

### Fixed

- Labels no longer cover the first character of the text they name.
- A value soft-wrapped over several rows is one match and copies in full.
- Labels no longer land on the wrong text after wrapped or wide characters.
- Non-English file names and URLs are copied whole.
- Picking from a swapped-in terminal no longer raises a `pane.focus` error.
  From a peek window the text is copied, not pasted into the pane behind it.

### Removed

- `quickselect.debug`, the "zoom it first", "scroll to the bottom" and "could
  not locate the pane" refusals.
- The `insets`, `cellWidthRatio` and `cellHeightRatio` settings (ignored if
  present).

## [1.1.6] - 2026-12-01

### Fixed

- Chips drifted right by a growing amount per column after a zoom or font
  change (zoom 1.2: up to 28 device px by column 150). The cell pitch was a
  float fitted at one zoom; the terminal lays cells on integer device px. The
  pitch is now derived at open time: the one integer device-px pitch with
  `floor(span / pitch) == cols` (rows likewise) via `solvePitch`, converted to
  design px after rounding. No integer fit → Quick Select refuses instead of
  drawing at a guess.
- The viewport is re-read when the overlay opens, not taken from the mouse-move
  cache, so a zoom change between events cannot feed stale geometry.

## [1.1.5] - 2026-12-01

### Fixed

- CI was red on every push since 1.1.2. The "demo gif matches its spec" step
  compared the GIF bytes after re-rendering, but the committed GIF uses
  Consolas and CI's runner uses another font, so the bytes never match. The
  step now runs `scripts/check_demo_gif.py` on both OSes: it renders to a temp
  file and checks exit 0, pixel dimensions, frame count, and that the committed
  GIF is at most 900 KB. The committed GIF is not regenerated.
- Demo cell geometry is pinned to the font size, not the installed font's
  advance, so the render's dimensions no longer depend on the platform font.
  The Windows output is byte-identical to the committed GIF.

## [1.1.4] - 2026-12-01

### Fixed

- Terminal padding axes were swapped. Herdr's `settings().terminal_padding`
  array is `[horizontal, vertical]`, but `terminalPadding()` read it as
  `[vertical, horizontal]`. Measured on a live install: index 0 drives x,
  index 1 drives y. The vertical total is now `DEFAULT_INSETS.top` (35.4) +
  padding index 1 (12) = 47.4 design px; in 1.1.3 it was 35.4 + 14 = 49.4, so the
  row origin moves up 2 design px. `DEFAULT_INSETS` is unchanged.

## [1.1.3] - 2026-12-01

### Fixed

- Chips sat about two cells left of their words. The grid origin ignored the
  terminal's own padding (`settings().terminal_padding`, `[vertical, horizontal]`
  or a number), so every column was offset by the horizontal padding (12 design
  px, ~13 device px at zoom 1.1). `gridRect` now adds it to both axes; the
  vertical part replaces 14 px of `DEFAULT_INSETS.top` (49.4 → 35.4), so the total
  row origin is unchanged. Malformed padding fails loud (null).


## [1.1.2] - 2026-12-01

### Fixed

- Hint chips drew as solid amber blocks with no letter. The chip set
  `line_height` to a bare number, which gpui reads as a multiplier, so the
  line box grew to ~13x the font size and clipped the glyph out of the chip.
  The line height is now 1; `chipText()` keeps the glyph line box inside the
  chip box and is unit-tested at every `chipFontScale`.

### Added

- `colors.matchFg` (default `#c8d3f5`): text colour of unlit chips and of the
  typed label in the hint bar. Lit chips keep `labelFg` / `labelBg`.
- HERDR id patterns in the structured set (`ctrl-shift-space`): worker labels
  `<chief>.<worker>`, run ids `<repo>-<YYYY>-<MM>-<DD>T<HH>-<MM>-<SS>-<ms>Z`,
  terminal ids `t…` (must contain a digit), and pane ids `p` + 16+ hex digits.
  Listed after the path patterns so paths never split into a worker match.

### Changed

- Resume (`quickselect.resume`, token labels) drops HERDR ids before labelling,
  so it never pastes `omp --resume <worker>`.


## [1.1.1] - 2026-12-01

### Fixed

- In-place chips landed on the wrong cells on live machines (collapsed onto
  the pane's left gutter, drifting ~2 cells right by the window edge). The v1.1
  geometry mixed three pixel spaces: `viewport_size()` reports device px, the
  layout tree and the overlay's drawing space are design px (bridge:
  `settings().zoom`), and `cellW = gridW / cols` absorbed the terminal's
  fit-slack instead of using the font advance. Geometry now works in design
  px with device conversion only at the overlay call, sizes cells from
  `font_size` x calibrated ratios, and re-verifies half-a-cell accuracy
  against `herdr-app shot` (docs/design.md, spike 5).

### Added

- Fail-loud everywhere geometry is unusable: no fallback rect remains — the
  mod notifies and `herdr-app do quickselect.debug` dumps every pixel source
  (viewport cache, zoom, font, layout main rect, computed grid) to
  `shared("quickselect.debug")`.
- An open overlay closes itself when the window resizes or the layout moves
  the grid mid-session, instead of leaving stale chips pointing at the wrong
  cells; the next open recomputes.
- `quickselect.close` command; an overlay orphaned by a mod reload is closed
  by the next open (id tracked in shared state).
- Config `cellWidthRatio` / `cellHeightRatio` for non-default terminal fonts.

## [1.1.0] - 2026-12-01

### Changed

- In-place hints replace the dialog: label chips and translucent match
  highlights are drawn over the focused pane's own text at its real cell
  positions (transparent, borderless overlay window pinned to the
  reconstructed terminal grid); no screen replica, no dimmed window.
- The hint bar moved into the bottom of the pane; Esc closes the overlay and
  hands the keyboard back to the terminal.
- Matching, labels, resume composition, actions and keys are unchanged.

### Added

- `mods/quickselect/geometry.js`: focused-pane cell grid in window pixels
  from `layout()` + click state + `hc get` cols/rows, with screenshot-
  calibrated pane-frame insets; unit-tested against the live calibration.
- Config `insets.{left,right,top,bottom}` and `chipFontScale`
  (docs/configuration.md).
- Guards with toasts instead of wrong drawing: split tab that is not zoomed,
  view scrolled off the bottom, viewport not yet measured.

### Removed

- The centered dialog replica and its sizing code; `colors.matchFg` (the
  terminal draws its own glyphs now — nothing recolors them).

## [1.0.0] - 2026-11-30

### Added

- `ctrl-shift-space` structured Quick Select: label matches on the focused
  terminal screen, copy on the hint, copy-and-paste on an uppercase hint.
- `ctrl-shift-q` token mode: one pick composes and pastes
  `omp --resume <session-id>`; uppercase also presses Enter.
- WezTerm default and `quick_select_patterns` match sets, leftmost-longest
  overlap, one hint per identical text, bottom-first ordering.
- Screen-replica dialog with typed-label narrowing, Backspace and Esc.
- `~/.config/herdr-app/quickselect.json`: alphabet, colours, extra patterns,
  resume argv, press-Enter switch.

[Unreleased]: https://github.com/hungnguyen1503/herdr-quickselect/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/hungnguyen1503/herdr-quickselect/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/hungnguyen1503/herdr-quickselect/releases/tag/v1.0.0
