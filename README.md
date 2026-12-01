# Quick Select

<p align="center">
  <a href="https://github.com/hungnguyen1503/herdr-quickselect/actions/workflows/ci.yml"><img alt="tests" src="https://github.com/hungnguyen1503/herdr-quickselect/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="Node 22" src="https://img.shields.io/badge/Node-22-3C873A?logo=node.js&logoColor=white">
  <img alt="Herdr 0.1.18+" src="https://img.shields.io/badge/Herdr-0.1.18%2B-89b4fa">
  <a href="LICENSE"><img alt="license MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
</p>

<p align="center">
  <a href="#features">Features</a> •
  <a href="#install">Install</a> •
  <a href="#keys">Keys</a> •
  <a href="#configuration">Configuration</a> •
  <a href="#troubleshooting">Troubleshooting</a> •
  <a href="#development">Development</a> •
  <a href="#license">License</a>
</p>

A WezTerm Quick Select for Herdr desktop. One key labels the structured
things on the focused terminal screen — URLs, paths, git shas, hashes,
timestamps — and typing a label copies it; a second key labels every word and
number so one pick composes and pastes `omp --resume <session-id>`. It only
reads the screen it shows you: it never sends text to a program except the
single Enter an uppercase label asks for, and it never touches the agent.

## Features

![quickselect: amber hint chips drawn in place over the live terminal text, then a label typed and the resumed session at the prompt](docs/demo/quickselect.gif)

- **Structured set**: WezTerm's built-in quick-select patterns (URL, unix
  path, git sha, IPv4/IPv6, hex, 4+-digit number, `#rrggbb`, UUID, docker
  digest, diff `a/`/`b/` lines) plus Windows drive paths, UNC shares,
  `file.ext:line:col` diagnostics, MAC addresses, ISO date-times, clock
  times, kernel uptime stamps, semver, `0x…UL` literals, and HERDR ids
  (`<chief>.<worker>` names, run ids, `t…` terminal and `p…` pane ids). Resume
  mode never offers HERDR ids: `omp --resume <worker>` would be meaningless.
- **Token mode**: labels every identifier and number on the screen, so an
  omp session id — whatever shape it is — is one label away.
- **One label per identical text**: repeated strings share a hint, ordered
  bottom-of-screen first, like WezTerm.
- **In-place hints, no popup**: label chips and translucent highlights are
  drawn over the focused pane's own text, at the cells where the real glyphs
  are — nothing moves, the terminal stays exactly as it is; chips dim to
  what you have typed, Backspace edits, `Esc` cancels and hands the keyboard
  back. Works when the pane fills its tab (single pane or zoomed); in a split
  tab or scrolled history it tells you instead of drawing on the wrong text.
- **UPPERCASE acts harder**: a label typed fully uppercase also pastes the
  text into the terminal (copy mode) or presses Enter (resume mode).
- **Paste without Enter**: lower-case resume pastes `omp --resume …` at the
  prompt and stops there, so you review before sending.

## Install

Copy the payload into your Herdr app home:

```bash
mkdir -p ~/.config/herdr-app/mods
cp -R mods/quickselect ~/.config/herdr-app/mods/
```

Add the two bindings to the `terminal` section of
`~/.config/herdr-app/keys.json`, and name the mod with a zero-height sink
block in the layout you use (`layouts/<name>.json`), which is what receives
the key commands:

```json
{ "id": "quickselect", "type": "block", "content": { "mod": "quickselect" },
  "size": { "px": 0 }, "min": 0 }
```

Saving both files reloads the mods in place; verify with:

```bash
herdr-app check mods/quickselect
```

> [!IMPORTANT]
> The layout block is not optional. A `place: "none"` mod only runs where a
> block names it — without the sink the two keys do nothing at all.

## Keys

| Key | Command | Result |
|:--|:--|:--|
| `ctrl-shift-space` | `quickselect.open` | Label structured matches; type a label to **copy**, uppercase to copy **and paste** |
| `ctrl-shift-q` | `quickselect.resume` | Label tokens; type a label to paste `omp --resume <token>`, uppercase also presses **Enter** |
| `Esc` | — | cancel the overlay |

Both keys are also command-palette entries (`Quick Select: Copy From Screen`,
`Quick Select: Resume Session`).

## Configuration

Optional `~/.config/herdr-app/quickselect.json`; every option and default in
[docs/configuration.md](docs/configuration.md).

| Option | Default | Values |
|:---|:---|:---|
| `alphabet` | `asdfqwerzxcvjklmiuopghtybn` | letters for labels |
| `colors.labelFg` / `labelBg` | `#222436` / `#ffc777` | label chip (lit chips) |
| `colors.matchFg` | `#c8d3f5` | label text of unlit chips and the typed label in the hint bar |
| `colors.matchBg` | `#2d3f76` | match highlight (painted at ~44% alpha) |
| `patterns.extra` | `[]` | JS regex strings appended to the structured set |
| `resume.argv` | `["omp", "--resume"]` | command composed in token mode |
| `resume.pressEnterOnUpper` | `true` | uppercase also submits |
| `insets.left` / `right` / `top` / `bottom` | `0` / `12` / `35.4` / `0` | design px from the main block corner to the terminal grid origin, before the terminal's own padding (added automatically); far-edge margins; rebases chips on non-default pane frames |
| `cellWidthRatio` / `cellHeightRatio` | `0.596` / `1.126` | terminal cell as a share of `font_size`; tune for non-default terminal fonts (drift ∝ column index) |
| `chipFontScale` | `0.88` | label size as a share of the cell height |

## Troubleshooting

```bash
herdr-app check mods/quickselect
herdr-app commands | grep -i paste
hc ls --json
```

- **Nothing happens on the key.** The layout has no `quickselect` sink block,
  or the binding is not in the `terminal` section (it only fires while a
  terminal has focus).
- **"No terminal has focus." toast.** The key was pressed while a mod or
  pane header held focus; click into the terminal and press again.
- **Only a few labels on a busy screen.** The structured set is deliberately
  conservative — use `ctrl-shift-q` token mode, or add `patterns.extra`.
- **"Zoom it first" toast.** In-place hints need the focused pane alone in
  its tab (it may be zoomed); in a split tab Quick Select refuses rather
  than draw chips over the neighbouring pane.
- **"Scroll to the bottom first." toast.** Labels address active-screen
  rows; while the view shows history they would land on the wrong text.
- **Chips sit a few pixels off.** The defaults are calibrated for the default
  pane frame and the bundled Caskaydia Cove Nerd Font. A constant offset →
  `insets.left`/`top`; drift that grows toward the right edge →
  `cellWidthRatio`/`cellHeightRatio` (docs/configuration.md).
- **"Could not locate the pane's pixels." toast.** The geometry inputs are
  missing or stale (window size, zoom, font, layout). Move the pointer inside
  the window (that refreshes the viewport cache) and retry; `herdr-app do
  quickselect.debug` writes every value the mod saw to
  `shared("quickselect.debug")` — `cat ~/.config/herdr-app/shared.json`.
- **Overlay closes by itself after a resize/layout change.** Deliberate: the
  grid moved, and stale chips would point at the wrong cells. Reopen and the
  rect is recomputed.
- **Paste lands with an Enter.** Only `hc send` (resume-uppercase) submits;
  clipboard paste never adds Enter. If text does not appear at all, check
  `terminal.paste` is not rebound in `keys.json`.

## Development

```bash
npm test                        # node --test, pure helpers, no deps
herdr-app check mods/quickselect  # manifest + init gate (silent under checking())
python scripts/make_demo_gif.py --spec docs/demo/quickselect.demo.json --out docs/demo/quickselect.gif
```

The matching, label allocation and typed-input machine live in
`mods/quickselect/*.js` as pure modules; the view (`main.js`) stays thin.
`docs/design.md` records the behaviour contract and the API spikes.

## License

MIT, see [LICENSE](LICENSE). Pattern set derived from WezTerm's documented
quick-select defaults (ISC); no WezTerm code is vendored.
