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
3. **UI**: `openOverlay({mod:"quickselect", kind:"dialog"})` takes the
   keyboard. It renders the captured screen as a monospace replica (rows =
   screen rows; theme font from `settings()`), unmatched text dimmed, matches
   highlighted `fg #c8d3f5 / bg #2d3f76`, the label drawn as an amber chip
   `fg #222436 / bg #ffc777` over the match's first cells (colors
   configurable). Bottom bar shows the typed input and a hint (`type a label
   to copy · UPPERCASE copies and pastes · Esc cancels`, resume mode: `type a
   label to paste "omp --resume …" · UPPERCASE also presses Enter`). Typed
   letters narrow: wrong prefix = no-op, highlight dims non-matching chips;
   Backspace edits; unambiguous full label fires immediately. It is a
   **replica, not pixel-aligned over the live terminal** — Herdr exposes no
   cell→pixel map, so the overlay reproduces the rows instead of floating
   chips on exact cells. UPPERCASE = every letter of the label typed
   Shift/Caps (WezTerm uses the last letter's case; whole-label is
   unambiguous to read back in the bottom bar).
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
   `colors.{labelFg,labelBg,matchFg,matchBg}`, `patterns.extra[]` (user regex
   strings, appended), `resume.argv` (default `["omp","--resume"]`),
   `resume.pressEnterOnUpper` (default true).

## Code map

- `mods/quickselect/match.js` — patterns, ANSI strip, leftmost-longest overlap,
  `uniqueTargets` (dedupe + bottom-first order).
- `mods/quickselect/labels.js` — label allocation (1-char tier, then distinct
  2-char pairs, then doubles) + `Typing` state machine.
- `mods/quickselect/screen.js` — `hc read --json` parser.
- `mods/quickselect/resume.js` — POSIX-quoted resume command builder.
- `mods/quickselect/config.js` — defaults + type-checked merge.
- `mods/quickselect/main.js` — one `View`, two copies: layout **sink**
  (nextCommand loop, capture, openOverlay) and **dialog** (replica render,
  keyboard, actions).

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
   Esc both closes the top dialog natively and is handled here; on
   `closeOverlay` the keyboard returns to the terminal (the platform the
   engineer's existing dialogs rely on).
4. **Screen read — `{complete, how, text}`.** A live `hc read <t> --json
   --lines 0` sample returns a JSON object with a plain-text `text` field
   holding the visible grid rows joined by `\n` (`how: "screen"`), not a
   per-cell array. `screen.js` splits it and drops the single trailing empty
   line; `tests/fixtures/hc-read-screen.json` is an anonymised fixture of that
   shape. Consequence: positions are text columns of the stripped rows — fine
   for a replica UI.
