// Shannon entropy helper used to spot random-looking secrets that have no known token format.
// Pure and synchronous; entropy is measured in bits per character.

/** Shannon entropy of `s` in bits per character (0 for an empty string). */
export function shannonEntropy(s: string): number {
  if (s.length === 0) return 0;
  const ascii = new Uint32Array(128);
  const other = new Map<number, number>();
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code < 128) ascii[code] = (ascii[code] ?? 0) + 1;
    else other.set(code, (other.get(code) ?? 0) + 1);
  }
  const total = s.length;
  let entropy = 0;
  for (const n of [...ascii, ...other.values()]) {
    if (n === 0) continue;
    const p = n / total;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}
