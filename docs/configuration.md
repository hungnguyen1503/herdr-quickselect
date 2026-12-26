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
  "chipFontScale": 0.88
}
```

| Option | Default | Values |
|:---|:---|:---|
| `alphabet` | `asdfqwerzxcvjklmiuopghtybn` | Any string of distinct letters. One letter per label while the match count fits, two letters otherwise (26 letters give room for 676). Matches beyond that are counted in the picker's footer and left unlabelled. |
| `colors.labelFg` / `labelBg` | `#222436` / `#ffc777` | Text and background of a label that still fits what you typed (all of them before the first letter). |
| `colors.matchFg` / `matchBg` | `#c8d3f5` / `#2d3f76` | Text and background of a label ruled out by what you typed, and of the typed letters in the footer. `matchBg` also tints the matched text; give it as `#rrggbb`. |
| `patterns.extra` | `[]` | JavaScript regex source strings, added to the structured set (`ctrl-shift-space`) **and** the token set (`ctrl-shift-q`). Invalid strings are skipped. |
| `resume.argv` | `["omp", "--resume"]` | Command composed in token mode; each entry is POSIX-quoted if needed, then the picked token is appended. |
| `resume.pressEnterOnUpper` | `true` | When false, an uppercase resume label only pastes. |
| `chipFontScale` | `0.88` | Label text size relative to the picker's text (0.4–2). |

The picker uses the terminal's `font_family` and `font_size` from Herdr's
settings, shrinking the size to fit the dialog.

`insets`, `cellWidthRatio` and `cellHeightRatio` from 1.x placed chips over the
terminal by pixel arithmetic. They are ignored since 2.0 and can be deleted.

## Semantics

- **UPPERCASE** means every letter of the label typed with Shift or Caps Lock
  (`AA`, not `Aa`). It decides copy-vs-paste in structured mode and
  paste-vs-submit in resume mode.
- Identical texts share one label. Labels are ordered with the match nearest the
  bottom of the visible screen first.
- A letter that fits no label dims them all until Backspace removes it; letters
  outside `alphabet` are ignored.
  `Esc`, `ctrl-c`, `ctrl-g` or the opening chord close without acting.
- The action goes to the terminal that was focused when the picker opened.
- The picker shows the screen as it was when it opened; later output is not
  added.
