# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/hungnguyen1503/herdr-quickselect/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/hungnguyen1503/herdr-quickselect/releases/tag/v1.0.0
