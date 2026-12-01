// Overlay key handling, chord resolution, and claim dedupe unit tests.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_OPEN_CHORD,
  DEFAULT_RESUME_CHORD,
  normalizeStroke,
  resolveBindings,
  classifyOverlayKey,
  shouldClaim,
} from "../mods/quickselect/keys.js";

test("normalizeStroke uses keystroke when present and builds fallback from modifiers", () => {
  assert.equal(normalizeStroke({ keystroke: "Ctrl-Shift-Space", key: "space" }), "ctrl-shift-space");
  assert.equal(
    normalizeStroke({ key: "q", modifiers: { control: true, shift: true, alt: false, platform: false } }),
    "ctrl-shift-q"
  );
  assert.equal(normalizeStroke({ key: "A", modifiers: { shift: true } }), "shift-a");
});

test("resolveBindings keeps defaults and merges custom keys() entries", () => {
  const { openChords, resumeChords } = resolveBindings([
    { section: "terminal", keys: "alt-space", action: "quickselect.open" },
    { section: "global", keys: "ctrl-shift-y", action: "quickselect.resume" },
    { section: "terminal", keys: "ctrl-c", action: "terminal.copy" },
  ]);
  assert.ok(openChords.has(DEFAULT_OPEN_CHORD));
  assert.ok(openChords.has("alt-space"));
  assert.ok(resumeChords.has(DEFAULT_RESUME_CHORD));
  assert.ok(resumeChords.has("ctrl-shift-y"));
  assert.ok(!openChords.has("ctrl-c"));
});

test("classifyOverlayKey handles cancel, toggle/mode-switch, modifiers, and typing", () => {
  const { openChords, resumeChords } = resolveBindings([]);

  // Bare modifier keys are ignored
  assert.deepEqual(classifyOverlayKey({ key: "shift", modifiers: { shift: true } }, openChords, resumeChords), {
    kind: "ignore",
  });
  assert.deepEqual(classifyOverlayKey({ key: "control", modifiers: { control: true } }, openChords, resumeChords), {
    kind: "ignore",
  });

  // Cancel keys (Esc, Ctrl+C, Ctrl+G)
  assert.equal(classifyOverlayKey({ key: "escape", keystroke: "escape" }, openChords, resumeChords).kind, "cancel");
  assert.equal(
    classifyOverlayKey(
      { key: "c", keystroke: "ctrl-c", key_char: "c", modifiers: { control: true } },
      openChords,
      resumeChords
    ).kind,
    "cancel"
  );
  assert.equal(
    classifyOverlayKey(
      { key: "g", keystroke: "ctrl-g", key_char: "g", modifiers: { control: true } },
      openChords,
      resumeChords
    ).kind,
    "cancel"
  );

  // Mode toggle / switch chords
  assert.deepEqual(
    classifyOverlayKey(
      { key: "space", keystroke: "ctrl-shift-space", key_char: " ", modifiers: { control: true, shift: true } },
      openChords,
      resumeChords
    ),
    { kind: "mode", mode: "open", stroke: "ctrl-shift-space" }
  );
  assert.deepEqual(
    classifyOverlayKey(
      { key: "q", keystroke: "ctrl-shift-q", key_char: "Q", modifiers: { control: true, shift: true } },
      openChords,
      resumeChords
    ),
    { kind: "mode", mode: "resume", stroke: "ctrl-shift-q" }
  );

  // Modified non-bound letters must NOT leak key_char into label typing
  assert.equal(
    classifyOverlayKey(
      { key: "a", keystroke: "ctrl-a", key_char: "a", modifiers: { control: true } },
      openChords,
      resumeChords
    ).kind,
    "pass"
  );
  assert.equal(
    classifyOverlayKey(
      { key: "a", keystroke: "alt-a", key_char: "a", modifiers: { alt: true } },
      openChords,
      resumeChords
    ).kind,
    "pass"
  );
  assert.equal(
    classifyOverlayKey(
      { key: "a", keystroke: "cmd-a", key_char: "a", modifiers: { platform: true } },
      openChords,
      resumeChords
    ).kind,
    "pass"
  );

  // Plain and shifted characters pass through for label typing (UPPERCASE support)
  assert.deepEqual(
    classifyOverlayKey({ key: "a", keystroke: "a", key_char: "a", modifiers: {} }, openChords, resumeChords),
    { kind: "char", ch: "a" }
  );
  assert.deepEqual(
    classifyOverlayKey(
      { key: "a", keystroke: "shift-a", key_char: "A", modifiers: { shift: true } },
      openChords,
      resumeChords
    ),
    { kind: "char", ch: "A" }
  );
  assert.deepEqual(
    classifyOverlayKey({ key: "backspace", keystroke: "backspace", modifiers: {} }, openChords, resumeChords),
    { kind: "backspace" }
  );
});

test("shouldClaim dedupes same command in tight window but allows mode switches and rapid reopen", () => {
  const t0 = 1_000_000;
  assert.equal(shouldClaim(null, "open", t0), true);
  assert.equal(shouldClaim({ cmd: "open", at: t0 }, "open", t0 + 10), false);
  assert.equal(shouldClaim({ cmd: "open", at: t0 }, "resume", t0 + 10), true);
  assert.equal(shouldClaim({ cmd: "open", at: t0 }, "open", t0 + 100), true);
  // Legacy string claim value from older versions does not block
  assert.equal(shouldClaim("open:12345", "open", t0), true);
});
