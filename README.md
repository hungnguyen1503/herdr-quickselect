# Quick Select

<p align="center">
  <a href="https://github.com/hungnguyen1503/herdr-quickselect/actions/workflows/ci.yml"><img alt="tests" src="https://github.com/hungnguyen1503/herdr-quickselect/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="Node 22" src="https://img.shields.io/badge/Node-22-3C873A?logo=node.js&logoColor=white">
  <img alt="Herdr 0.1.21+" src="https://img.shields.io/badge/Herdr-0.1.21%2B-89b4fa">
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

A WezTerm Quick Select for Herdr desktop (0.1.21 or newer). One key labels the
structured things on the focused terminal screen — URLs, paths, git shas, hashes,
timestamps — and typing a label copies it; a second key labels every word and
number so one pick composes and pastes `omp --resume <session-id>`. It only
reads the screen it shows you: it never sends text to a program except the
single Enter an uppercase label asks for, and it never touches the agent.

## Features

![quickselect: labelled matches in the picker, then a label typed and the resumed session at the prompt](docs/demo/quickselect.gif)

- **Structured set**: WezTerm's built-in quick-select patterns (URL, unix
  path, git sha, IPv4/IPv6, hex, 4+-digit number, `#rrggbb`, UUID, docker
  digest, diff `a/`/`b/` lines) plus Windows drive paths, UNC shares,
  `file.ext:line:col` diagnostics, MAC addresses, ISO date-times, clock
  times, kernel uptime stamps, semver, `0x…UL` literals, and HERDR ids
  (`<chief>.<worker>` names, run ids, `t…` terminal and `p…` pane ids). Resume
  mode never offers HERDR ids: `omp --resume <worker>` would be meaningless.
- **Token mode**: labels every word, identifier and number, so an omp session
  id — whatever shape it is — is one label away.
- **One label per identical text**: repeated strings share a label, ordered
  bottom-of-screen first, like WezTerm.
- **A picker, not a paint-over**: the focused terminal's visible rows open in a
  dialog, with a label in front of each match. Labels never cover the text they
  name, and splits, zoom, fonts, window size and scrolled history do not matter.
  Colours of the program's output are not shown.
- **Wrapped and wide text**: a value soft-wrapped over several rows is one
  match and is copied without line breaks; CJK and accented text is matched
  whole.
- **Keyboard only**: the dialog takes the keyboard at once. `Esc`, `ctrl-c`,
  `ctrl-g` or the same chord close it; the other chord switches mode in place.
- **UPPERCASE acts harder**: a label typed fully uppercase also pastes the
  text into the terminal (copy mode) or presses Enter (resume mode).
- **Paste without Enter**: lower-case resume pastes `omp --resume …` at the
  prompt and stops there, so you review before sending.

## Install

Copy both folders into your Herdr app home:

```bash
mkdir -p ~/.config/herdr-app/mods
cp -R mods/quickselect mods/quickselect-resume ~/.config/herdr-app/mods/
```

Upgrading: first move the old `mods/quickselect` folder somewhere outside
`mods/` (keep it to roll back), then copy.

Add the two bindings to the `terminal` section of
`~/.config/herdr-app/keys.json`:

```json
"ctrl-shift-space": "mod.open:quickselect",
"ctrl-shift-q": "mod.open:quickselect-resume"
```

Saving applies them in place; no layout change is needed. Verify with:

```bash
herdr-app check mods/quickselect
herdr-app check mods/quickselect-resume
```

> [!IMPORTANT]
> Bind the keys to `mod.open:…` exactly. Herdr opens the dialog inside that key
> press, so nothing typed right after it can reach your shell.
>
> Upgrading from 1.x or 2.0: replace the `quickselect.open` and
> `quickselect.resume` bindings. The `quickselect` layout block those versions
> needed can be removed.

## Keys

| Key | Command | Result |
|:--|:--|:--|
| `ctrl-shift-space` | `mod.open:quickselect` | Label structured matches; type a label to **copy**, uppercase to copy **and paste** |
| `ctrl-shift-q` | `mod.open:quickselect-resume` | Label tokens; type a label to copy and paste `omp --resume <token>`, uppercase pastes and presses **Enter** |
| `Esc` / `ctrl-c` / `ctrl-g` | — | close without doing anything |
| the same key again | — | close; the other key switches mode in place |
| `Backspace` | — | remove a typed label letter |

Both keys are also command-palette entries (`Quick Select: Copy From Screen`,
`Quick Select: Resume Session`).

## Configuration

Optional `~/.config/herdr-app/quickselect.json`; every option and default in
[docs/configuration.md](docs/configuration.md).

| Option | Default | Values |
|:---|:---|:---|
| `alphabet` | `asdfqwerzxcvjklmiuopghtybn` | letters for labels |
| `colors.labelFg` / `labelBg` | `#222436` / `#ffc777` | label chip of a match that fits what you typed |
| `colors.matchFg` / `matchBg` | `#c8d3f5` / `#2d3f76` | label chip of a match that does not, the typed letters, the highlight |
| `patterns.extra` | `[]` | JS regex strings added to both modes |
| `resume.argv` | `["omp", "--resume"]` | command composed in token mode |
| `resume.pressEnterOnUpper` | `true` | uppercase also submits |
| `chipFontScale` | `0.88` | label size relative to the picker's text |

## Troubleshooting

```bash
herdr-app check mods/quickselect
herdr-app commands | grep -i paste
hc ls --json
```

- **Nothing happens on the key.** A mod folder is missing from `mods/`
  (resume mode needs both), or the binding is not `mod.open:…` in the
  `terminal` section (it only fires while a terminal has focus).
- **The mod does not load.** `terminalRows` needs Herdr desktop 0.1.21.
- **"No terminal has focus." toast.** The key was run from the palette or a
  menu while a mod held focus; click into the terminal and press again.
- **"Copied, not pasted" toast.** The text was picked from a peek or preview
  window, which a mod cannot paste into. It is on the clipboard.
- **"Clipboard busy" toast.** Another program held the clipboard, so nothing was
  copied or pasted. Pick again.
- **Only a few labels on a busy screen.** The structured set is deliberately
  conservative — use `ctrl-shift-q` token mode, or add `patterns.extra`.
- **Small text in the picker.** A wide terminal is shrunk to fit the dialog
  (down to 9 px), then rows wrap. Widen the window.
- **Paste lands with an Enter.** Only an uppercase resume label submits. If
  text does not appear at all, check `terminal.paste` is not rebound in
  `keys.json`.

## Development

```bash
npm test                        # node --test, pure helpers, no deps
npm run check                   # demo gif + `herdr-app check` of both folders
python scripts/make_demo_gif.py --spec docs/demo/quickselect.demo.json --out docs/demo/quickselect.gif
```

Screen capture, matching, label allocation and the typed-input machine live in
`mods/quickselect/*.js` as pure modules; the view (`main.js`) stays thin.
`docs/design.md` records the behaviour contract and the API spikes.

## License

MIT, see [LICENSE](LICENSE). Pattern set derived from WezTerm's documented
quick-select defaults (ISC); no WezTerm code is vendored.
