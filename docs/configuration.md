# Quick Select configuration

Optional file: `~/.config/herdr-app/quickselect.json` (a mod can also publish
the same shape at `shared("quickselect.config")`, which wins). Malformed
entries fall back to their default instead of breaking the mod.

```json
{
  "alphabet": "asdfqwerzxcvjklmiuopghtybn",
  "colors": {
    "labelFg": "#222436",
    "labelBg": "#ffc777",
    "matchFg": "#c8d3f5",
    "matchBg": "#2d3f76"
  },
  "patterns": {
    "extra": ["\\bTODO-\\d+\\b"]
  },
  "resume": {
    "argv": ["omp", "--resume"],
    "pressEnterOnUpper": true
  },
  "insets": { "left": 0, "right": 12, "top": 35.4, "bottom": 0 },
  "cellWidthRatio": 0.596,
  "cellHeightRatio": 1.126
}
```

| Option | Default | Values |
|:---|:---|:---|
| `alphabet` | `asdfqwerzxcvjklmiuopghtybn` | Any string of distinct letters. One hint per character while the match count fits; two-character hints otherwise (26 letters give room for 702 hints). Lowercase is compared — you may type Shift or Caps. |
| `colors.labelFg` | `#222436` | Text colour of the hint chip. |
| `colors.labelBg` | `#ffc777` | Background colour of the hint chip. |
| `colors.matchFg` | `#c8d3f5` | Text colour of unlit hint chips and of the typed label in the hint bar. Lit chips use `labelFg`. |
| `colors.matchBg` | `#2d3f76` | Highlight rectangle behind/around the real glyphs (painted at ~44% alpha, so the terminal text shows through). |
| `patterns.extra` | `[]` | JavaScript regex source strings, appended to the structured set for `ctrl-shift-space` **and** to the token set for `ctrl-shift-q`. Invalid regex strings are skipped. |
| `resume.argv` | `["omp", "--resume"]` | Command composed in token mode; each entry is POSIX-quoted if needed, then the picked token is appended. |
| `resume.pressEnterOnUpper` | `true` | When false, an uppercase resume label still only pastes — Enter is never pressed. |
| `insets.left` / `right` / `top` / `bottom` | `0` / `12` / `35.4` / `0` | DESIGN px. `left`/`top` offset the grid origin from the main block's top-left corner (pane-frame chrome above the terminal). The terminal's own padding from `settings().terminal_padding` (number, or `[horizontal, vertical]`) is added automatically on top of `left`/`top`; it is not configured here. `right`/`bottom` are far-edge margins used only by the staleness guard. If chips sit a constant distance off, adjust `left`/`top`. |
| `cellWidthRatio` / `cellHeightRatio` | `0.596` / `1.126` | Seed for the cell pitch, as a share of `font_size` (design px). The pitch itself is **derived** at open time: the terminal lays cells on integer device px, so the grid solves the one integer pitch that fits `cols`/`rows` into the pane's content span (`floor(span / pitch) == cols`) and the ratio only breaks ties or applies when no integer fits. A wrong ratio therefore no longer drifts the chips; if the pitch cannot be derived, Quick Select refuses instead of drawing at a guess. Calibrated for the bundled Caskaydia Cove Nerd Font. |
| `chipFontScale` | `0.88` | Hint-label text size as a share of the cell height. 1.0 fills the cell; the default matches the calibrated machine's rendered terminal text. |

## Semantics

- **UPPERCASE** means every letter of the hint typed while Shift/Caps was
  down (`AA`, not `Aa`). It decides copy-vs-paste in structured mode and
  paste-vs-submit in resume mode.
- Identical texts on the screen share one hint. Hints are ordered with the
  match nearest the bottom of the visible screen first.
- A wrong prefix dims the non-matching chips instead of firing anything;
  Backspace removes typed letters. `Esc` closes without acting.
- The overlay acts on the terminal that was focused when it opened, even if
  focus moved while you were typing.
