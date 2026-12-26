# Quick Select — design

Why this mod is built this way. The engineer-approved concept (Bunny-authored,
QUICKSELECT-001) is reproduced below, with personal paths replaced by `~`.

## Concept

WezTerm Quick Select (https://wezterm.org/quickselect.html) for Herdr: scan the
focused terminal's screen, label matches with 1-2 letter hints, type the label
to act. Two entry points, mirroring the `~/.config/wezterm/wezterm.lua`
patterns (lines 328-425):

| Key (section `terminal` in `keys.json`) | Command | Mode |
|:--|:--|:--|
| `ctrl-shift-space` | `mod.open:quickselect` | Structured set: WezTerm built-ins + wezterm.lua extras → **copy** (UPPERCASE: copy **and paste**) |
| `ctrl-shift-q` | `mod.open:quickselect-resume` | Token mode (words/identifiers/numbers) → composes **`omp --resume <token>`** and pastes it: select once, session resumed. |

`Esc` cancels.

The concept and key table date from QUICKSELECT-001; the commands and the
contract below describe 2.1.

## Behaviour contract

0. **Keyboard**: the chord runs `mod.open`, so the dialog exists and holds the
   keyboard when the chord's dispatch ends. Every later key goes to the dialog.
1. **Capture** (in the dialog's `init`):
   `focused()` → `terminalRows(terminal, …)` for the rows the pane is showing
   (`panes()[i].scroll`; the last screenful on the alternate screen and for
   terminal blocks). Soft-wrapped rows are joined into one logical line and
   followed up to 64 rows past the view. No focused terminal, or an empty
   screen: the dialog closes at once, with a warning toast. No `hc` process
   runs on this path.
2. **Match** (pure module `mods/quickselect/match.js`, JS regex, no deps):
   - *Structured set* = WezTerm built-ins (URL, unix path, git sha 7-40 hex,
     IPv4/IPv6, `0x…` hex, number ≥4 digits, `#rrggbb`, UUID, `sha256:` docker
     digest, diff `a/` `b/` lines) + the wezterm.lua `quick_select_patterns`
     extras (Windows drive path, UNC path, `file.ext[:line[:col]]`, MAC, ISO
     date-time, clock time, kernel uptime stamp, semver, `UL` hex literal) +
     HERDR ids.
   - *Token set* = one pattern: runs of letters, digits and `_`, keeping
     `.`, `-`, `/`, `\` joined parts together. It may start with a digit,
     because omp session ids (UUIDv7) do; wezterm.lua's identifier/number pair
     cut them in two.
   - Leftmost-longest wins within a logical line; earlier pattern wins ties; no
     nesting. Matches never span logical lines.
   - **Identical text → one label**, nearest the bottom of the screen first.
   - 1-letter labels while matches ≤ alphabet length, else 2-letter labels, no
     label a prefix of another. At most alphabet² targets.
3. **UI**: the dialog draws the captured rows in the terminal's
   font, shrunk to fit (9 px floor, then rows wrap). Each label is inserted
   **before** its match, never over it. A footer shows the mode, the typed
   letters and the hint. The dialog takes the keyboard; `Esc` closes it
   natively, `ctrl-c`/`ctrl-g`/the same chord close it, the other chord relabels
   in place. A label key that arrives before the config file is read is queued.
   Herdr runs a close after the key that asked for it, so the closing dialog
   still receives what was already typed. It stops every key; an open chord
   there queues that chord's `mod.open` behind the close and hands the new
   dialog what follows.
4. **Actions** (closing the dialog returns the keyboard by itself).
   The clipboard write is read back: Windows drops it silently while another
   program holds the clipboard. The dialog then stays open and retries for
   100 ms; if it still fails, nothing is pasted and a toast says so.
   The queued close runs before the queued paste. A paste happens only when the
   captured terminal holds the keyboard, focusing its pane if focus moved. A
   terminal in a peek or preview window cannot be focused that way: the text
   stays on the clipboard and a toast says so.
   - `open`, lowercase: copy. UPPERCASE: copy and `terminal.paste`, no Enter.
   - `resume`, lowercase: copy `omp --resume <token>` and paste, no Enter.
   - `resume`, UPPERCASE: `hc send` (paste + Enter); clipboard untouched.
5. **Config** (`docs/configuration.md`; `shared("quickselect.config")` else
   `appHome()/quickselect.json`): `alphabet`, `colors.*`, `patterns.extra[]`,
   `resume.argv`, `resume.pressEnterOnUpper`, `chipFontScale`.

## Why the keys run `mod.open` (2.1)

2.0 bound the keys to a mod command. Herdr delivers that to `nextCommand()` in
the mod's JavaScript, which then asks for an overlay: two queued hops after the
key press. Keys typed within roughly 5–15 ms went to the shell. A delay or a
filter cannot close that gap, because nothing in the mod runs while the keys
are being routed.

`mod.open:<name>` is handled by the window itself: it creates and focuses the
overlay before the chord's dispatch returns, and gpui draws a dirty window
before routing the next key. There is no gap to race.

The costs: `mod.open` takes no arguments, so resume mode is a second folder
whose manifest shows the same view with `props.mode = "resume"`; and an overlay
declared as a layout has a fixed height instead of fitting its content.

## Why a picker and not in-place labels (2.0)

1.1–1.1.6 drew chips over the live terminal. Herdr's mod API has no pane or
cell geometry, so the mod rebuilt it from the layout tree, font ratios and
calibrated insets. Each app, font, zoom or layout difference moved the chips;
split tabs and scrolled views had to be refused; chips covered the first
character of what they labelled; and the screen came from `hc read`, which
joins soft-wrapped rows, so long lines shifted every chip after them. Capture
also ran two `hc` processes before the overlay took the keyboard, and keys typed
meanwhile went to the shell.

Alternatives weighed against Herdr 0.1.21:

| Option | Why not |
|:--|:--|
| In-place overlay | guessed geometry, the problems above |
| Picker program in a `terminal.show` overlay | needs a runtime and a process per use; slower to take the keyboard |
| `terminal.select` highlighting one match at a time, with a list | labels are not next to their text |

The cost of the picker: the labels are no longer in place, and terminal colours
are not shown (`terminalRows` carries none).

## Code map

- `mods/quickselect/capture.js` — cells → logical lines, visible range, row
  segments, wrap pieces, font fit.
- `mods/quickselect/match.js` — patterns, leftmost-longest overlap,
  `uniqueTargets`.
- `mods/quickselect/labels.js` — label allocation + `Typing` state machine.
- `mods/quickselect/keys.js` — opening chords and key classification.
- `mods/quickselect/resume.js` — POSIX-quoted resume command builder.
- `mods/quickselect/config.js` — defaults + type-checked merge.
- `mods/quickselect/main.js` — the dialog `View`: capture, draw, copy, paste.
- `mods/quickselect/mod.json`, `mods/quickselect-resume/mod.json` — one overlay
  layout each, showing that view in open or resume mode.
- `mods/quickselect-resume/main.js` — never loaded; a folder is a mod only when
  it has one.

## Host facts relied on (Herdr desktop 0.1.21)

- A `mod.open:<name>` binding creates and focuses the overlay synchronously;
  run again it closes it.
- An overlay `layout` may show another mod in a block, with `props`; the block's
  `props.overlay` is the dialog's id.
- `terminalRows(address, from, count ≤ 128)` returns
  `{total, rows: [{cells: [{text, wide}], wrapped}]}` for an attached terminal.
  A wide grapheme is one cell; an empty cell has no text.
- A `kind: "dialog"` overlay is focused synchronously when opened and closes on
  `Esc` itself.
- `terminal.paste` pastes into whatever terminal holds the keyboard, without
  Enter; `hc send` takes an address and submits with Enter. Nothing pastes to
  an address without Enter.
- A window resize does not re-run `render`; the dialog asks for it through
  `on_size_change`.

## Limits

- The picker is a snapshot; output that arrives while it is open is not shown.
