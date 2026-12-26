# Quick Select — design

Why this mod is built this way. The engineer-approved concept (Bunny-authored,
QUICKSELECT-001) is reproduced below, with personal paths replaced by `~`.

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

The concept and key table date from QUICKSELECT-001; the contract below
describes 2.0.

## Behaviour contract

1. **Capture** (synchronous, so nothing typed next reaches the shell):
   `focused()` → `terminalRows(terminal, …)` for the rows the pane is showing
   (`panes()[i].scroll`; the last screenful on the alternate screen and for
   terminal blocks). Soft-wrapped rows are joined into one logical line and
   followed up to 64 rows past the view. No focused terminal: warning toast, no
   dialog. No `hc` process runs on this path.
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
3. **UI**: an `openOverlay` dialog draws the captured rows in the terminal's
   font, shrunk to fit (9 px floor, then rows wrap). Each label is inserted
   **before** its match, never over it. A footer shows the mode, the typed
   letters and the hint. The dialog takes the keyboard; `Esc` closes it
   natively, `ctrl-c`/`ctrl-g`/the same chord close it, the other chord relabels
   in place. A label key that arrives before the config file is read is queued.
4. **Actions** (dialog closed first; closing returns the keyboard by itself).
   A paste is handed to the sink (`run("quickselect.paste")`), which pastes
   only when the captured terminal holds the keyboard, focusing its pane if
   focus moved. A terminal in a peek or preview window cannot be focused that
   way: the text stays on the clipboard and a toast says so.
   - `open`, lowercase: copy. UPPERCASE: copy and `terminal.paste`, no Enter.
   - `resume`, lowercase: copy `omp --resume <token>` and paste, no Enter.
   - `resume`, UPPERCASE: `hc send` (paste + Enter); clipboard untouched.
5. **Config** (`docs/configuration.md`; `shared("quickselect.config")` else
   `appHome()/quickselect.json`): `alphabet`, `colors.*`, `patterns.extra[]`,
   `resume.argv`, `resume.pressEnterOnUpper`, `chipFontScale`.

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
- `mods/quickselect/main.js` — one `View`, two copies: layout **sink**
  (`nextCommand` loop, capture, `openOverlay`) and **dialog**.

## Host facts relied on (Herdr desktop 0.1.21)

- A `<mod>.<command>` binding in any `keys.json` section is delivered to
  `nextCommand()` of a shown copy; a `place: "none"` mod is shown only where a
  layout block names it. Several shown copies each hear one press, so the sink
  claims it through `shared()`.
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

- Keys typed within a few milliseconds of the chord, before the app has handled
  the command, still reach the terminal.
- The picker is a snapshot; output that arrives while it is open is not shown.
