// Fastest Bulk IBAN Checksum Validator in Node
// Reads one candidate IBAN per line, writes "<CC> VALID" / "<CC> INVALID"
// ("XX INVALID" when the first two non-space characters are not both
// ASCII letters). Exact output only; optimised for total CPU time.
//
// Strategy (no BigInt, no regex, no per-line string allocation):
//  - read the whole input once into a Buffer and scan it byte by byte,
//    stripping only 0x20 (a tab stays an illegal character),
//  - single pass: the mod-97 order is "bytes 4..end, then bytes 0..3", so
//    the body (from the 5th normalised byte on) can be folded into the
//    running remainder as it is scanned, while only the first four
//    normalised bytes are kept (upper-cased) for the country code, the
//    check-digit shape test and the final four mod-97 steps,
//  - digit d: r=(r*10+d)%97; letter v=10..35: r=(r*100+v)%97, with the
//    %97 itself served from a precomputed table instead of a division,
//    and a byte->value table that maps a-z exactly like A-Z,
//  - a line longer than 34 normalised bytes is already INVALID, so the
//    rest of it is skipped with the native Buffer.indexOf memchr,
//  - write result bytes directly into a preallocated, doubling output
//    Buffer and emit it with a single write loop at the end.
import fs from 'node:fs';
import path from 'node:path';

// VAL[b]: 0..9 for '0'..'9', 10..35 for 'A'..'Z' and 'a'..'z',
// 255 for anything else (illegal in the IBAN body).
const VAL = new Uint8Array(256).fill(255);
for (let c = 48; c <= 57; c++) VAL[c] = c - 48;
for (let c = 65; c <= 90; c++) { VAL[c] = c - 55; VAL[c + 32] = c - 55; }
// MOD97[x] = x % 97 for every reachable x (max r*100+35 = 96*100+35).
const MOD97 = new Uint8Array(9636);
for (let x = 0; x < MOD97.length; x++) MOD97[x] = x % 97;

const first4 = new Uint8Array(4); // first 4 normalised bytes of the line

function processBuffer(buf) {
  const n = buf.length;
  let cap = n >> 1;
  if (cap < 1024) cap = 1024;
  else if (cap > 8388608) cap = 8388608;
  let out = Buffer.allocUnsafe(cap);
  let op = 0;
  let i = 0;

  // One iteration per line. Empty input -> no lines; a trailing '\n'
  // does not create an extra empty line; a final line without '\n'
  // is still processed; an empty line yields "XX INVALID".
  while (i < n) {
    let len = 0; // normalised length (spaces stripped)
    let r = 0;   // running mod-97 remainder over the body bytes so far
    let bad = false; // illegal character seen in the body

    for (;;) {
      if (i >= n) break;
      let b = buf[i];
      if (b === 10) { i++; break; } // '\n'
      if (b === 13 && (i + 1 >= n || buf[i + 1] === 10)) {
        i += i + 1 < n ? 2 : 1; // CRLF (or trailing CR): line separator
        break;
      }
      i++;
      if (b === 32) continue; // strip space 0x20 only (tab stays illegal)
      if (len >= 4) {
        // Body byte: fold straight into the mod-97 remainder.
        const v = VAL[b];
        if (v < 10) r = MOD97[r * 10 + v];
        else if (v < 36) r = MOD97[r * 100 + v];
        else bad = true;
      } else {
        if (b >= 97 && b <= 122) b -= 32; // a-z -> A-Z
        first4[len] = b;
      }
      len++;
      if (len > 34) {
        // Already INVALID on length and the country code is known:
        // jump straight to the next newline with native memchr.
        const nl = buf.indexOf(10, i);
        i = nl === -1 ? n : nl + 1;
        break;
      }
    }

    const c0 = len > 0 ? first4[0] : 0;
    const c1 = len > 1 ? first4[1] : 0;
    const cc0ok = c0 >= 65 && c0 <= 90;
    const cc1ok = c1 >= 65 && c1 <= 90;
    let valid = false;
    if (!bad && len >= 15 && len <= 34 && cc0ok && cc1ok &&
        first4[2] >= 48 && first4[2] <= 57 &&
        first4[3] >= 48 && first4[3] <= 57) {
      // First four characters last: two letters, then two digits.
      r = MOD97[r * 100 + (c0 - 55)];
      r = MOD97[r * 100 + (c1 - 55)];
      r = MOD97[r * 10 + (first4[2] - 48)];
      r = MOD97[r * 10 + (first4[3] - 48)];
      valid = r === 1;
    }

    if (op + 11 > out.length) {
      const bigger = Buffer.allocUnsafe(out.length * 2);
      out.copy(bigger, 0, 0, op);
      out = bigger;
    }
    out[op++] = cc0ok && cc1ok ? c0 : 88; // 'X'
    out[op++] = cc0ok && cc1ok ? c1 : 88;
    if (valid) {
      // " VALID\n"
      out[op++] = 32; out[op++] = 86; out[op++] = 65; out[op++] = 76;
      out[op++] = 73; out[op++] = 68; out[op++] = 10;
    } else {
      // " INVALID\n"
      out[op++] = 32; out[op++] = 73; out[op++] = 78; out[op++] = 86;
      out[op++] = 65; out[op++] = 76; out[op++] = 73; out[op++] = 68;
      out[op++] = 10;
    }
  }
  return out.subarray(0, op);
}

function writeAll(fd, buf) {
  let off = 0;
  while (off < buf.length) off += fs.writeSync(fd, buf, off, buf.length - off);
}

let inputFiles = [];
try {
  inputFiles = fs.readdirSync('/input').filter((f) => f.endsWith('.in'));
} catch { /* no /input directory: fall through to stdin */ }

if (inputFiles.length > 0) {
  fs.mkdirSync('/output', { recursive: true });
  for (const f of inputFiles) {
    const id = f.slice(0, -3); // strip ".in"
    const out = processBuffer(fs.readFileSync(path.join('/input', f)));
    fs.writeFileSync(path.join('/output', id + '.out'), out);
  }
} else {
  writeAll(1, processBuffer(fs.readFileSync(0)));
}
