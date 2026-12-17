# Fastest Bulk IBAN Checksum Validator in Node

[![make.fun](https://make.fun/badge/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9.svg)](https://make.fun/bounty/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9)
[![rank](https://make.fun/badge/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9/rinu2347-max/iban-validator/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9)
[![reward](https://make.fun/badge/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9/rinu2347-max/iban-validator/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9)

A single-file Node.js program (`main.mjs`, zero dependencies) that validates
IBAN checksums in bulk, built for the
[make.fun bounty](https://make.fun/bounty/u-bryanphan-fastest-bulk-iban-checksum-validator-in-689658c9)
of the same name, where the fastest total CPU time wins. It reads one
candidate IBAN per line and writes exactly one verdict line per input line —
nothing else, ever.

## Usage

### Judge mode: `/input` → `/output`

If `/input` contains any `*.in` files, each one is processed and the result
is written to `/output/<id>.out` (the `/output` directory is created if
needed). Standard input is ignored in this mode.

```text
/input/1.in   ->   /output/1.out
/input/2.in   ->   /output/2.out
```

### Pipe mode: stdin → stdout

With no `/input/*.in` files present, the program reads standard input and
writes to standard output:

```sh
$ printf 'GB82 WEST 1234 5698 7654 32\nDE89 3704 0044 0532 0130 01\n12345\n' | node main.mjs
GB VALID
DE INVALID
XX INVALID

$ node main.mjs < candidates.txt > verdicts.txt
```

Requires Node.js (developed and measured on Node v24.22.1). No packages to
install, no build step.

## Validation rules (exact)

For each input line, in this order:

1. Strip space characters (`0x20`) — only spaces. A tab is **not** stripped;
   it is an illegal character like any other.
2. Upper-case ASCII letters (`a`–`z` → `A`–`Z`).
3. The output country code is the first two characters after steps 1–2 if
   both are ASCII letters; otherwise the output country code is `XX`.
4. The candidate is **VALID** if and only if all of these hold:
   - normalised length is between 15 and 34 characters inclusive,
   - it matches `/^[A-Z]{2}\d{2}[A-Z0-9]+$/`
     (two letters, two check digits, then alphanumeric body),
   - moving the first four characters to the end, mapping `A`–`Z` to
     10–35, the resulting integer is ≡ 1 (mod 97) — the ISO 13616 check.
5. Output is `<CC> VALID` or `<CC> INVALID`, one line per input line,
   each terminated by `\n`. No extra output of any kind.

### Edge cases

| Input line | Output | Why |
|---|---|---|
| `GB82 WEST 1234 5698 7654 32` | `GB VALID` | official sample |
| `DE89 3704 0044 0532 0130 01` | `DE INVALID` | checksum off by one |
| `12345` | `XX INVALID` | first two chars are not letters |
| `gb29 nwbk 6016 1331 9268 19` | `GB VALID` | lower-case is upper-cased |
| `  GB29   NWBK6016 13319268 19  ` | `GB VALID` | spaces anywhere are stripped |
| `GBAB NWBK 6016 1331 9268 19` | `GB INVALID` | check digits must be digits |
| `GB82-WEST-1234-5698-7654-32` | `GB INVALID` | `-` is illegal; CC still reported |
| *(empty line)* | `XX INVALID` | no leading letters |
| *(spaces only)* | `XX INVALID` | nothing left after stripping |
| `G` | `XX INVALID` | fewer than two leading letters |
| `1B29 NWBK 6016 1331 9268 19` | `XX INVALID` | first char is not a letter |
| 14 normalised chars | `<CC> INVALID` | below minimum length 15 |
| 35 normalised chars | `<CC> INVALID` | above maximum length 34 |
| line ending `CRLF` | judged without the `\r` | `\r\n` is a line separator |
| `\r` in the middle of a line | `<CC> INVALID` | only trailing `\r` is a separator |
| last line without trailing newline | still judged | EOF ends the line |
| input ending with `\n` | no extra verdict | no phantom empty line |
| completely empty input (0 bytes) | no output at all | zero lines in, zero lines out |

## How it is fast

The obvious implementation — split into strings, regex per line, `BigInt`
mod-97 — spends its time allocating. `main.mjs` does none of that:

- **One read, one scan.** The whole input is read once into a `Buffer`
  (`fs.readFileSync`) and scanned byte by byte. No string is ever created
  per line; there is no regex and no `BigInt` anywhere.
- **Single-pass mod-97.** The checksum order is "characters 5..end, then
  characters 1..4", so the body can be folded into the running remainder
  *while it is being scanned*. Only the first four normalised bytes are
  kept (in a reused 4-byte scratch array) for the country code, the
  check-digit shape test, and the final four checksum steps. An earlier
  two-pass version of this same program measured ~19% slower
  (median 372 ms vs 303 ms on the benchmark below, interleaved runs).
- **Table-driven arithmetic.** A 256-entry byte→value table maps
  `0`–`9` → 0–9 and both `A`–`Z` and `a`–`z` → 10–35 (255 = illegal),
  so body bytes need no case conversion. The `% 97` itself is served from
  a precomputed table covering every reachable value
  (`r*10+d` ≤ 969, `r*100+v` ≤ 9635) instead of a division:
  digit `d`: `r = MOD97[r*10 + d]`; letter `v`: `r = MOD97[r*100 + v]`.
- **Early skip for over-long lines.** Once a line exceeds 34 normalised
  bytes it is already INVALID and its country code is known, so the rest
  of the line is skipped with the native `Buffer.indexOf` (memchr).
- **Preallocated output.** Verdict bytes are written directly into a
  doubling output `Buffer` (no string concatenation), then emitted with a
  single write loop that handles partial pipe writes.

Memory use is roughly the input size plus the output size (~10 bytes per
line); there is no per-line allocation to garbage-collect.

## Verification

Checked against an independent reference implementation (regex + `BigInt`
mod-97, written separately from `main.mjs`):

- the official sample, byte-for-byte: `GB VALID / DE INVALID / XX INVALID`;
- famous valid IBANs `GB29 NWBK 6016 1331 9268 19` and
  `DE89 3704 0044 0532 0130 00` — both `VALID`;
- lower-case, random/leading/trailing spaces, tab-is-illegal;
- length boundaries 14 / 15 / 34 / 35 (the 15- and 34-char cases are
  genuinely valid generated IBANs, so the boundary itself is what passes);
- letters in the check-digit positions, illegal characters (`-`, `!`, `_`);
- empty line in the middle, spaces-only line, single letter, digit-first;
- CRLF line endings, `\r` in the middle of a line;
- no final newline, empty input, trailing newline with no phantom line;
- `/input/*.in` → `/output/<id>.out` mode (multiple files, stdin ignored);
- **fuzz: 25,000 lines** — generated valid IBANs (spaced and lower-cased
  variants), single-character mutations/insertions/deletions/swaps of valid
  IBANs, and random garbage including tabs and punctuation — compared
  byte-for-byte with the `BigInt` reference: **exact match**
  (8,326 VALID / 16,674 INVALID).

## Benchmark

1,000,000 mixed lines (26 MB: ~50% valid IBANs, half of them space-grouped;
~35% mutated IBANs; ~15% garbage; 518,240 VALID / 481,760 INVALID),
file redirected to stdin, output to `/dev/null`, 10 runs:

| Metric | Value |
|---|---|
| Wall time, median | **≈ 314 ms** |
| Wall time, best | ≈ 295 ms |
| Throughput (median) | ≈ 3.2 million lines/second |
| Machine | AMD EPYC 9D25 (shared vCPUs), Node v24.22.1 |
| Note | includes Node start-up (≈ 83 ms for `node -e ''` on this box) |

Your numbers will vary with hardware and input mix; the program is
single-threaded and CPU-bound in the byte scan, as the bounty intends.

## Troubleshooting

- **It printed nothing.** Empty input produces empty output by design.
  Also check `/input`: if any `*.in` file exists there, the program runs
  in judge mode and ignores stdin — verdicts are in `/output/*.out`.
- **`XX INVALID` for something that looks like an IBAN.** The first two
  non-space characters must both be ASCII letters. A leading tab, digit,
  or punctuation mark makes the country code `XX`.
- **A tab-separated file fails.** Only the space character `0x20` is
  stripped, per the brief; tabs count as illegal characters.
- **Valid IBAN reported INVALID.** Check the length after removing spaces
  (15–34), that positions 3–4 are digits, and that the body contains only
  letters and digits — no dashes or other separators.

## License

MIT — see [LICENSE](LICENSE).
