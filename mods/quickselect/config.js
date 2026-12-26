// Configuration. Pure merge; the file read lives in main.js (side effects
// belong behind `checking()` guards). Shape in docs/configuration.md.

import { DEFAULT_ALPHABET } from "./match.js";

export const DEFAULTS = {
  alphabet: DEFAULT_ALPHABET,
  colors: { labelFg: "#222436", labelBg: "#ffc777", matchBg: "#2d3f76", matchFg: "#c8d3f5" },
  patterns: { extra: [] },
  resume: { argv: ["omp", "--resume"], pressEnterOnUpper: true },
  chipFontScale: 0.88,
};

const str = (v, fb) => (typeof v === "string" && v.length > 0 ? v : fb);
const bool = (v, fb) => (typeof v === "boolean" ? v : fb);

// Merge a raw user object over DEFAULTS, dropping malformed entries.
export function mergeConfig(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const colors = r.colors && typeof r.colors === "object" ? r.colors : {};
  const patterns = r.patterns && typeof r.patterns === "object" ? r.patterns : {};
  const resume = r.resume && typeof r.resume === "object" ? r.resume : {};
  return {
    alphabet: str(r.alphabet, DEFAULTS.alphabet),
    colors: {
      labelFg: str(colors.labelFg, DEFAULTS.colors.labelFg),
      labelBg: str(colors.labelBg, DEFAULTS.colors.labelBg),
      matchBg: str(colors.matchBg, DEFAULTS.colors.matchBg),
      matchFg: str(colors.matchFg, DEFAULTS.colors.matchFg),
    },
    patterns: {
      extra: Array.isArray(patterns.extra) ? patterns.extra.filter((x) => typeof x === "string") : [],
    },
    resume: {
      argv:
        Array.isArray(resume.argv) && resume.argv.length > 0 && resume.argv.every((x) => typeof x === "string")
          ? resume.argv.slice()
          : DEFAULTS.resume.argv.slice(),
      pressEnterOnUpper: bool(resume.pressEnterOnUpper, DEFAULTS.resume.pressEnterOnUpper),
    },
    chipFontScale: (() => {
      const v = r.chipFontScale;
      return typeof v === "number" && Number.isFinite(v) && v >= 0.4 && v <= 2 ? v : DEFAULTS.chipFontScale;
    })(),
  };
}

// User regex strings → [name, RegExp] pairs appended to the active set.
// Invalid patterns are skipped, not fatal: a typo in quickselect.json must not
// break the mod.
export function compileExtras(extra) {
  const out = [];
  for (const src of extra ?? []) {
    try {
      out.push(["extra", new RegExp(src)]);
    } catch {
      // skipped
    }
  }
  return out;
}
