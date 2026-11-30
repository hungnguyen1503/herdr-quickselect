// `hc read <terminal> --json --lines 0` parsing. Pure.
//
// Spike 4 (docs/design.md): the JSON object is { complete: bool, how: string,
// text: string } — `text` is the visible screen as plain text, rows joined by
// "\n"; `how` reports "screen" (visible grid). No per-cell data, so the
// replica renders stripped text rows with their indices.

export function parseScreen(stdout) {
  let d;
  try {
    d = typeof stdout === "string" ? JSON.parse(stdout) : stdout;
  } catch {
    return null;
  }
  if (!d || typeof d.text !== "string") return null;
  const rows = d.text.split("\n");
  // hc's text carries a trailing "\n" for the bottom grid row; one empty tail
  // element is the line terminator, not a screen row.
  if (rows.length > 1 && rows[rows.length - 1] === "") rows.pop();
  return { rows, how: typeof d.how === "string" ? d.how : null, complete: d.complete === true };
}
