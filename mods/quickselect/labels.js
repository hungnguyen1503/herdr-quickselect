// Label allocation + typed-input state machine. Pure, dependency-free.
//
// Policy (docs/design.md): 1-char labels while targets ≤ alphabet length,
// otherwise 2-char labels; no label is ever a prefix of another (all labels in
// one session have the same length). UPPERCASE = every letter of the typed
// label pressed Shift/Caps: it selects the stronger action (paste / Enter).

// texts: unique matched texts, bottom-of-screen first. Returns
// [{ text, label }] in the same order; label index === array index.
export function assignLabels(texts, alphabet) {
  texts = texts.slice(0, capacity(alphabet)); // the rest go unlabelled
  const a = [...alphabet];
  if (!a.length) throw new Error("alphabet is empty");
  const out = [];
  if (texts.length <= a.length) {
    for (let i = 0; i < texts.length; i++) out.push({ text: texts[i], label: a[i] });
    return out;
  }
  let n = 0;
  outer: for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < a.length; j++) {
      if (i === j) continue; // distinct pairs first: no single letter both used alone
      out.push({ text: texts[n++], label: a[i] + a[j] });
      if (n >= texts.length) break outer;
    }
  }
  for (let i = 0; n < texts.length && i < a.length; i++) {
    out.push({ text: texts[n++], label: a[i] + a[i] }); // doubles only when pairs run out
  }
  return out;
}

// Most targets one alphabet labels: every two-letter combination.
export function capacity(alphabet) {
  const n = [...alphabet].length;
  return n * n;
}

// Typed-input state machine. `labels` is the array of lowercase label strings,
// index-aligned with the target list. One press() per letter key.
export class Typing {
  constructor(labels) {
    this.labels = labels.map((l) => l.toLowerCase());
    this.chars = []; // { low, upper }
  }
  get buffer() {
    return this.chars.map((c) => c.low).join("");
  }
  // true once at least one letter is typed and every typed letter was uppercase.
  get upper() {
    return this.chars.length > 0 && this.chars.every((c) => c.upper);
  }
  // ch: single character (case as typed). Returns
  //   { kind: "fire", index, upper }  label completed — act now
  //   { kind: "narrow" }              prefix of some label
  //   { kind: "dim" }                 wrong prefix: chips dim, no fire possible until edit
  //   { kind: "ignore" }              not a single character
  press(ch) {
    if (typeof ch !== "string" || ch.length !== 1) return { kind: "ignore" };
    const low = ch.toLowerCase();
    this.chars.push({ low, upper: low !== ch });
    const buf = this.buffer;
    const hit = this.labels.indexOf(buf);
    if (hit >= 0) {
      const upper = this.upper;
      this.chars = []; // the label is consumed: the next press starts fresh
      return { kind: "fire", index: hit, upper };
    }
    if (this.labels.some((l) => l.startsWith(buf))) return { kind: "narrow" };
    return { kind: "dim" };
  }
  // Backspace edits the buffer (a wrong char can be removed and retried).
  backspace() {
    this.chars.pop();
  }
  // Whether a label's chip stays lit while `buffer` is typed.
  lit(label) {
    return label.toLowerCase().startsWith(this.buffer);
  }
}
