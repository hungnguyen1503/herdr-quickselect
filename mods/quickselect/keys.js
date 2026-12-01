// Overlay keyboard classification, keybinding resolution, and sink claim dedupe.
// Pure and dependency-free for Node unit tests.

export const DEFAULT_OPEN_CHORD = "ctrl-shift-space";
export const DEFAULT_RESUME_CHORD = "ctrl-shift-q";
export const CLAIM_WINDOW_MS = 80;

const MODIFIER_KEYS = new Set([
  "shift",
  "control",
  "ctrl",
  "alt",
  "option",
  "meta",
  "super",
  "win",
  "platform",
  "cmd",
  "fn",
  "capslock",
  "numlock",
  "scrolllock",
]);

export function isModifierKey(key) {
  return MODIFIER_KEYS.has(String(key ?? "").toLowerCase());
}

export function hasNonShiftModifier(e) {
  const m = e && e.modifiers;
  return Boolean(m && (m.control || m.alt || m.platform));
}

export function normalizeStroke(e) {
  if (!e || typeof e !== "object") return "";
  if (typeof e.keystroke === "string" && e.keystroke.length > 0) {
    return e.keystroke.toLowerCase();
  }
  const rawKey = String(e.key ?? "").toLowerCase();
  const parts = [];
  if (e.modifiers?.control) parts.push("ctrl");
  if (e.modifiers?.alt) parts.push("alt");
  if (e.modifiers?.shift) parts.push("shift");
  if (e.modifiers?.platform) parts.push("cmd");
  if (rawKey) parts.push(rawKey);
  return parts.join("-");
}

export function resolveBindings(entries) {
  const openChords = new Set([DEFAULT_OPEN_CHORD]);
  const resumeChords = new Set([DEFAULT_RESUME_CHORD]);
  if (!Array.isArray(entries)) return { openChords, resumeChords };
  for (const entry of entries) {
    if (!entry || typeof entry.keys !== "string" || !entry.keys) continue;
    const stroke = entry.keys.toLowerCase();
    if (entry.action === "quickselect.open") openChords.add(stroke);
    else if (entry.action === "quickselect.resume") resumeChords.add(stroke);
  }
  return { openChords, resumeChords };
}

export function classifyOverlayKey(e, openChords, resumeChords) {
  const rawKey = String(e?.key ?? "").toLowerCase();
  if (!rawKey || isModifierKey(rawKey)) return { kind: "ignore" };
  const stroke = normalizeStroke(e);
  if (stroke === "escape" || stroke === "ctrl-c" || stroke === "ctrl-g") {
    return { kind: "cancel", stroke };
  }
  if (openChords && openChords.has(stroke)) {
    return { kind: "mode", mode: "open", stroke };
  }
  if (resumeChords && resumeChords.has(stroke)) {
    return { kind: "mode", mode: "resume", stroke };
  }
  if ((stroke === "backspace" || rawKey === "backspace") && !hasNonShiftModifier(e)) {
    return { kind: "backspace" };
  }
  if (hasNonShiftModifier(e)) {
    return { kind: "pass", stroke };
  }
  const ch = typeof e?.key_char === "string" && e.key_char.length === 1 ? e.key_char : null;
  if (ch) return { kind: "char", ch };
  return { kind: "pass", stroke };
}

export function shouldClaim(prev, command, now, windowMs = CLAIM_WINDOW_MS) {
  if (
    prev &&
    typeof prev === "object" &&
    prev.cmd === command &&
    typeof prev.at === "number" &&
    now >= prev.at &&
    now - prev.at < windowMs
  ) {
    return false;
  }
  return true;
}
