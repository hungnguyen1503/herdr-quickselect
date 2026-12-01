# Re-recording `quickselect.gif`

The GIF is rendered from `quickselect.demo.json`; it is never a screenshot.

```bash
pip install pillow
python scripts/make_demo_gif.py --spec docs/demo/quickselect.demo.json --out docs/demo/quickselect.gif
```

The renderer rejects a spec that leaks a real path, hostname, ticket id,
employer name or employee id. Keep the example text generic.

## What CI checks

The committed GIF is the canonical artefact. It was rendered on the
maintainer's Windows machine with Consolas, and CI does not regenerate it.
Glyph shapes depend on the font and the Pillow/FreeType build, so the bytes
are not reproducible across platforms and CI does not compare them.

`python scripts/check_demo_gif.py` (run by CI on both OSes and by `npm run
check`) renders the spec to a temp file and asserts that the render exits 0,
and that its pixel dimensions and frame count equal the committed GIF's. The
committed GIF must be at most 900 KB. Cell geometry is pinned to the font size,
so dimensions do not depend on the installed font.
