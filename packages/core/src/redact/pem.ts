// Finds PEM private-key blocks by hand and replaces each with [REDACTED:private_key].
// A regex here would recurse on a huge body, so this is an indexOf and character scan (linear, no stack growth).

const BEGIN = "-----BEGIN ";
const HEADER = /-----BEGIN [A-Z ]*PRIVATE KEY-----/y;
const END = /-----END [A-Z ]*PRIVATE KEY-----/y;

// Base64 body plus legacy header lines (Proc-Type: 4,ENCRYPTED / DEK-Info: AES-128-CBC,...).
function isBodyChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 43 || // +
    code === 47 || // /
    code === 61 || // =
    code === 92 || // backslash (a serialized newline is \n)
    code === 58 || // :
    code === 44 || // ,
    code === 32 ||
    (code >= 9 && code <= 13)
  );
}

/** Replaces each PEM private key in `text`; calls `onReplace` once per block. */
export function redactPrivateKeys(text: string, onReplace: () => void): string {
  let pos = text.indexOf(BEGIN);
  if (pos === -1) return text;
  const parts: string[] = [];
  let copied = 0;
  while (pos !== -1) {
    HEADER.lastIndex = pos;
    const header = HEADER.exec(text);
    if (header === null) {
      pos = text.indexOf(BEGIN, pos + BEGIN.length);
      continue;
    }
    // The body ends at the first "-----" (a single dash, as in "Proc-Type", is body).
    let k = pos + header[0].length;
    while (k < text.length) {
      const code = text.charCodeAt(k);
      if (code === 45 && text.startsWith("-----", k)) break;
      if (code !== 45 && !isBodyChar(code)) break;
      k++;
    }
    END.lastIndex = k;
    const end = END.exec(text);
    const stop = end === null ? k : k + end[0].length;
    parts.push(text.slice(copied, pos), "[REDACTED:private_key]");
    onReplace();
    copied = stop;
    pos = text.indexOf(BEGIN, stop);
  }
  parts.push(text.slice(copied));
  return parts.join("");
}
