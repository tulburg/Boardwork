// A line diff between two texts (longest common subsequence). Each line says whether it is kept,
// removed (-) or added (+), with its line number in the old (a) and new (b) text.
export type DiffLine = { op: " " | "-" | "+"; text: string; a?: number; b?: number };

export function diffLines(oldText: string, newText: string): DiffLine[] {
  const a = oldText.replace(/\n$/, "").split("\n"), b = newText.replace(/\n$/, "").split("\n");
  const n = a.length, m = b.length;
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ op: " ", text: a[i]!, a: i + 1, b: j + 1 }); i++; j++; }
    else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) { out.push({ op: "-", text: a[i]!, a: i + 1 }); i++; }
    else { out.push({ op: "+", text: b[j]!, b: j + 1 }); j++; }
  }
  while (i < n) { out.push({ op: "-", text: a[i]!, a: i + 1 }); i++; }
  while (j < m) { out.push({ op: "+", text: b[j]!, b: j + 1 }); j++; }
  return out;
}
