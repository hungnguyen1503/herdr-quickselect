#!/usr/bin/env python3
"""Render a herdr-scope-style demo GIF from a declarative scene spec.

Pure Pillow: no Chrome, no ffmpeg, deterministic on Windows/Linux/macOS.
Every frame is drawn from the spec, so the GIF can be regenerated in CI and
never contains a real screenshot, hostname, username, or project name unless
the spec literally spells it out (the anonymisation gate rejects that).

Usage:
    python scripts/make_demo_gif.py --spec docs/demo/<name>.demo.json \
        --out docs/demo/<name>.gif [--check-only]

Spec shape (see assets/demo.spec.json.template):

    {
      "title": "session restore",
      "cols": 72, "rows": 18, "fontPx": 15,
      "stepMs": 150, "gifFps": 10,
      "scenes": [
        {"lines": ["$ ..."], "hold": 8},
        {"lines": ["$ ..."], "hold": 10, "type": {"line": 2, "text": "ls"}},
        {"lines": ["$ ..."], "hold": 6, "cursor": {"line": 2, "col": 2}}
      ]
    }
"""

import argparse
import json
import re
import sys
from pathlib import Path

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:  # pragma: no cover - environment guard
    print("ERROR: Pillow is required (pip install pillow)", file=sys.stderr)
    sys.exit(2)

# Herdr's catppuccin-ish chrome, matching the look herdr-scope ships.
C = {
    "bg": "#11111b",
    "chrome": "#181825",
    "rule": "#313244",
    "title": "#a6adc8",
    "text": "#cdd6f4",
    "dim": "#6c7086",
    "accent": "#89b4fa",
    "ok": "#4c9a5a",
    "warn": "#c78a1f",
    "bad": "#c04a4a",
    "cursor": "#89b4fa",
}

FONT_CANDIDATES = [
    "C:/Windows/Fonts/consola.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/System/Library/Fonts/Menlo.ttc",
]

# Anything that would leak the engineer's machine or work into a public GIF.
LEAK_PATTERNS = [
    (re.compile(r"[A-Za-z]:[\\/]Users[\\/][A-Za-z0-9_.-]+"), "absolute Windows user path"),
    (re.compile(r"/home/[a-z0-9_.-]+/"), "absolute Linux home path"),
    (re.compile(r"/Users/[A-Za-z0-9_.-]+/"), "absolute macOS home path"),
    (re.compile(r"\b10\.\d{1,3}\.\d{1,3}\.\d{1,3}\b"), "private IPv4 address"),
    (re.compile(r"\b192\.168\.\d{1,3}\.\d{1,3}\b"), "private IPv4 address"),
    (re.compile(r"(?i)\b(FSPRX|HUMCICD|RXP)-\d+"), "internal ticket id"),
    (re.compile(r"(?i)\brenesas\b"), "employer name"),
    (re.compile(r"(?i)\ba5134005\b"), "employee id"),
]


def load_font(size: int) -> ImageFont.FreeTypeFont:
    for candidate in FONT_CANDIDATES:
        if Path(candidate).is_file():
            return ImageFont.truetype(candidate, size)
    return ImageFont.load_default()


def leak_errors(spec: dict) -> list[str]:
    """Return anonymisation violations found anywhere in the spec text."""
    blob = json.dumps(spec, ensure_ascii=False)
    errors: list[str] = []
    for pattern, label in LEAK_PATTERNS:
        match = pattern.search(blob)
        if match:
            errors.append(f"spec leaks {label}: '{match.group(0)}'")
    return errors


def validate_spec(spec: dict) -> list[str]:
    """Structural checks; returns a list of errors."""
    errors: list[str] = []
    for key in ("title", "cols", "rows", "scenes"):
        if key not in spec:
            errors.append(f"spec missing '{key}'")
    scenes = spec.get("scenes")
    if not isinstance(scenes, list) or not scenes:
        errors.append("spec 'scenes' must be a non-empty list")
        return errors
    limit = int(spec.get("cols", 72))
    for index, scene in enumerate(scenes):
        lines = scene.get("lines", [])
        if not isinstance(lines, list):
            errors.append(f"scene {index}: 'lines' must be a list")
            continue
        if len(lines) > int(spec.get("rows", 18)):
            errors.append(f"scene {index}: {len(lines)} lines exceed rows")
        for line_no, line in enumerate(lines):
            if len(line) > limit:
                errors.append(
                    f"scene {index} line {line_no}: {len(line)} cols exceeds {limit}"
                )
    return errors


def cell_metrics(size: int) -> tuple[int, int]:
    """Return (cell width, line height) for a monospace cell of `size` px.

    Derived from fixed em ratios, not from the installed font's advance, so the
    frame geometry is the same on every platform; only glyph shapes vary.
    0.55 em is consola's advance, the font the committed GIF was rendered with.
    """
    return int(round(size * 0.55)), int(round(size * 1.45))


def mix(c1: str, c2: str, t: float) -> str:
    """Blend two #rrggbb colours; t is the share of c2."""
    a = [int(c1[i : i + 2], 16) for i in (1, 3, 5)]
    b = [int(c2[i : i + 2], 16) for i in (1, 3, 5)]
    return "#" + "".join(f"{round(a[i] + (b[i] - a[i]) * t):02x}" for i in range(3))


# Quick Select colours, same defaults as the mod (docs/configuration.md).
LABEL_BG = "#ffc777"
LABEL_FG = "#222436"
MATCH_BG = "#2d3f76"


def draw_hint_boxes(draw, scene, cell, chrome_h, pad):
    """Match highlights UNDER the text: the translucent fill the real overlay
    lets the glyphs show through, so in the GIF the text is drawn on top."""
    cw, lh = cell
    for hint in scene.get("hints", []):
        if bool(hint.get("dim")):
            continue
        row, col = int(hint["row"]), int(hint["col"])
        x0 = pad + col * cw
        y0 = chrome_h + pad + row * lh
        span = max(1, int(hint.get("len", 1)))
        draw.rectangle(
            [x0, y0, x0 + span * cw - 1, y0 + lh - 1],
            fill=mix(C["bg"], MATCH_BG, 0.35),
        )


def draw_hint_chips(draw, scene, font, cell, chrome_h, pad):
    """Label chips OVER the text (the chip cell is covered by design)."""
    cw, lh = cell
    for hint in scene.get("hints", []):
        label = str(hint.get("label", ""))
        if not label:
            continue
        row, col = int(hint["row"]), int(hint["col"])
        x0 = pad + col * cw
        y0 = chrome_h + pad + row * lh
        dim = bool(hint.get("dim"))
        w = len(label) * cw
        if not dim:
            draw.rectangle([x0, y0, x0 + w - 1, y0 + lh - 1], fill=LABEL_BG)
        y_text = y0 + max(0, (lh - font.size) // 2 - 1)
        draw.text((x0 + 1, y_text), label, font=font, fill=LABEL_FG if not dim else C["dim"])


def render_frame(spec: dict, scene: dict, font, cell: tuple[int, int]) -> Image.Image:
    """Draw one frame of the given scene."""
    cw, lh = cell
    cols, rows = int(spec["cols"]), int(spec["rows"])
    pad = 12
    chrome_h = 26
    width = cols * cw + pad * 2
    height = rows * lh + chrome_h + pad * 2

    image = Image.new("RGB", (width, height), C["bg"])
    draw = ImageDraw.Draw(image)

    draw.rectangle([0, 0, width, chrome_h], fill=C["chrome"])
    draw.line([0, chrome_h, width, chrome_h], fill=C["rule"])
    for i, colour in enumerate(("#c04a4a", "#c78a1f", "#4c9a5a")):
        cx = pad + i * 16
        draw.ellipse([cx, 8, cx + 9, 17], fill=colour)
    title = spec.get("title", "")
    draw.text((pad + 60, 6), title, font=font, fill=C["title"])

    text_state = scene.get("_text", list(scene.get("lines", [])))
    draw_hint_boxes(draw, scene, cell, chrome_h, pad)
    for row, line in enumerate(text_state):
        if line.startswith("\u203a "):
            # The Quick Select hint bar: one grid row, chrome background,
            # typed buffer in accent, usage hint dimmed after two spaces.
            y0 = chrome_h + pad + row * lh
            draw.rectangle([pad, y0, width - pad, y0 + lh - 1], fill=C["chrome"])
            head, _, rest = line.partition("  ")
            draw.text((pad + 2, y0 + max(0, (lh - font.size) // 2 - 1)), head, font=font, fill=C["accent"])
            if rest:
                draw.text((pad + 2 + len(head) * cw + 10, y0 + max(0, (lh - font.size) // 2 - 1)), rest, font=font, fill=C["dim"])
            continue
        colour = C["text"]
        if line.startswith("$ "):
            colour = C["accent"]
        elif line.startswith("# "):
            colour = C["dim"]
        draw.text((pad, chrome_h + pad + row * lh), line, font=font, fill=colour)

    draw_hint_chips(draw, scene, font, cell, chrome_h, pad)

    cursor = scene.get("cursor")
    if cursor:
        row = int(cursor.get("line", 0))
        col = int(cursor.get("col", 0))
        x = pad + col * cw
        y = chrome_h + pad + row * lh
        draw.rectangle([x, y + 1, x + cw - 1, y + lh - 3], outline=C["cursor"])
    return image


def build_gif(spec: dict, out: Path) -> int:
    """Render every scene into frames and write the GIF; return frame count."""
    font_px = int(spec.get("fontPx", 15))
    font = load_font(font_px)
    cell = cell_metrics(font_px)
    frames: list[Image.Image] = []
    durations: list[int] = []
    step = int(spec.get("stepMs", 150))

    for scene in spec["scenes"]:
        base = list(scene.get("lines", []))
        hold = max(1, int(scene.get("hold", 6)))
        typing = scene.get("type")
        if typing:
            line_no = int(typing["line"])
            text = str(typing["text"])
            typed_frames = max(1, min(hold, len(text)))
            still = hold - typed_frames
            for _ in range(still):
                frames.append(render_frame(spec, {**scene, "_text": base}, font, cell))
                durations.append(step)
            for n in range(1, typed_frames + 1):
                shown = list(base)
                if line_no < len(shown):
                    shown[line_no] = shown[line_no] + text[:n]
                frames.append(render_frame(spec, {**scene, "_text": shown}, font, cell))
                durations.append(step)
        else:
            for _ in range(hold):
                frames.append(render_frame(spec, {**scene, "_text": base}, font, cell))
                durations.append(step)

    out.parent.mkdir(parents=True, exist_ok=True)
    frames[0].save(
        out,
        save_all=True,
        append_images=frames[1:],
        duration=durations,
        loop=0,
        optimize=True,
        disposal=1,
    )
    return len(frames)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Render a demo GIF from a scene spec.")
    parser.add_argument("--spec", required=True, help="path to the .demo.json spec")
    parser.add_argument("--out", required=True, help="output .gif path")
    parser.add_argument("--check-only", action="store_true", help="validate only, write nothing")
    parser.add_argument("--max-kb", type=int, default=900, help="fail above this GIF size")
    args = parser.parse_args(argv)

    spec_path = Path(args.spec)
    try:
        spec = json.loads(spec_path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        print(f"ERROR: spec not found: {spec_path}", file=sys.stderr)
        return 2
    except json.JSONDecodeError as exc:
        print(f"ERROR: invalid JSON in {spec_path}: {exc}", file=sys.stderr)
        return 2

    errors = validate_spec(spec) + leak_errors(spec)
    if errors:
        for err in errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1

    if args.check_only:
        print(f"spec ok: {len(spec['scenes'])} scene(s), no leaks")
        return 0

    out = Path(args.out)
    count = build_gif(spec, out)
    size_kb = out.stat().st_size // 1024
    print(f"wrote {out} ({count} frames, {size_kb} KB)")
    if size_kb > args.max_kb:
        print(
            f"ERROR: {out} is {size_kb} KB, above the {args.max_kb} KB budget; "
            "shorten scenes or reduce cols",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
