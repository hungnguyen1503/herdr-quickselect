# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
