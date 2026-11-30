// Resume command builder. Pure, POSIX-shell quoting, never appends Enter —
// the Enter decision belongs to the caller (UPPERCASE + config flag).

// Characters safe unquoted in every POSIX shell (and in bash/pwsh here).
const SHELL_SAFE = /^[A-Za-z0-9_@%+=:,.\/-]+$/;

export function shellQuote(word) {
  if (SHELL_SAFE.test(word)) return word;
  return "'" + String(word).replace(/'/g, `'\\''`) + "'";
}

// argv (e.g. ["omp", "--resume"]) + token → one shell string.
// buildResume(["omp","--resume"], "a1b2c3d4") === "omp --resume a1b2c3d4"
export function buildResume(argv, token) {
  return [...argv, token].map(shellQuote).join(" ");
}
