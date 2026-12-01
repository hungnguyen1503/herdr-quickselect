#!/usr/bin/env python3
"""Gate the committed demo GIF without comparing bytes.

The committed GIF is rendered on the maintainer's machine with its own font
and Pillow/FreeType build; CI renders with whatever font the runner has, so
the bytes differ by design. This check renders the spec to a temp file (the
committed GIF is never overwritten) and asserts only what must hold on every
platform: the spec renders with exit 0, and the pixel dimensions and frame
count match the committed GIF. The committed GIF must also be under the size
budget.
"""

import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RENDERER = ROOT / "scripts" / "make_demo_gif.py"
SPEC = ROOT / "docs" / "demo" / "quickselect.demo.json"
COMMITTED = ROOT / "docs" / "demo" / "quickselect.gif"
MAX_KB = 900


def fail(message: str) -> int:
    print(f"ERROR: {message}", file=sys.stderr)
    return 1


def main() -> int:
    if not COMMITTED.is_file():
        return fail(f"committed GIF missing: {COMMITTED}")
    size_kb = COMMITTED.stat().st_size // 1024
    if size_kb > MAX_KB:
        return fail(f"{COMMITTED} is {size_kb} KB, above the {MAX_KB} KB budget")

    with tempfile.TemporaryDirectory() as tmp:
        rendered = Path(tmp) / "render.gif"
        result = subprocess.run(
            [sys.executable, str(RENDERER), "--spec", str(SPEC), "--out", str(rendered)]
        )
        if result.returncode != 0:
            return fail(f"renderer exited {result.returncode} for {SPEC}")

        with Image.open(COMMITTED) as committed, Image.open(rendered) as fresh:
            if committed.size != fresh.size:
                return fail(f"dimensions differ: committed {committed.size}, render {fresh.size}")
            if committed.n_frames != fresh.n_frames:
                return fail(
                    f"frame count differs: committed {committed.n_frames}, render {fresh.n_frames}"
                )
            print(
                f"demo gif ok: {committed.size[0]}x{committed.size[1]}, "
                f"{committed.n_frames} frames, {size_kb} KB"
            )
    return 0


if __name__ == "__main__":
    sys.exit(main())
