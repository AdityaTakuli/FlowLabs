// Protect Sheet: locked cells, what people may still do, and the password as Excel keeps it
// (ECMA-376's sheetProtection: SHA-512 over a random salt and the UTF-16LE password, hashed again
// `spinCount` times, or the old 16-bit hash older files use). A sheet's protection keeps honest
// people from changing things by mistake; it does not encrypt anything.
import { keyCol, keyRow } from "./address";
import { DEFAULT_ALLOW, type Protection, type ProtectionAllow, type Sheet, type Workbook } from "./workbook";

/** Excel's spin count for new passwords. */
export const SPIN_COUNT = 100_000;
/** The most a file may ask for (each one is a hash; Excel's own files use 100,000). */
export const MAX_SPIN = 2_000_000;

// ----------------------------------------------------------------------------- SHA-512

let K: Uint32Array | null = null;
let H0: Uint32Array | null = null;
let H384: Uint32Array | null = null;

/** The integer k-th root of n (rounded down). */
function iroot(n: bigint, k: bigint): bigint {
  if (n < 2n) return n;
  let x = 1n << (BigInt(n.toString(2).length) / k + 1n);
  for (;;) {
    const y = ((k - 1n) * x + n / x ** (k - 1n)) / k;
    if (y >= x) return x;
    x = y;
  }
}

/** The constants, worked out as the standard defines them: the first 64 bits of the fractional parts
 * of the square roots (initial hash) and cube roots (round constants) of the first primes. */
function constants() {
  if (K && H0 && H384) return { K, H0, H384 };
  const primes: number[] = [];
  for (let n = 2; primes.length < 80; n++) if (primes.every((p) => n % p)) primes.push(n);
  const mask = (1n << 64n) - 1n;
  const split = (v: bigint, out: Uint32Array, i: number) => {
    out[i * 2] = Number((v >> 32n) & 0xffffffffn);
    out[i * 2 + 1] = Number(v & 0xffffffffn);
  };
  K = new Uint32Array(160);
  primes.forEach((p, i) => split(iroot(BigInt(p) << 192n, 3n) & mask, K!, i));
  H0 = new Uint32Array(16);
  primes.slice(0, 8).forEach((p, i) => split(iroot(BigInt(p) << 128n, 2n) & mask, H0!, i));
  // SHA-384 starts from the next eight primes' square roots
  H384 = new Uint32Array(16);
  primes.slice(8, 16).forEach((p, i) => split(iroot(BigInt(p) << 128n, 2n) & mask, H384!, i));
  return { K, H0, H384 };
}

/** SHA-512 of some bytes. */
export function sha512(data: Uint8Array): Uint8Array {
  return sha2x64(data, constants().H0, 64);
}

/** SHA-384 of some bytes: SHA-512 from other starting values, cut to 48 bytes. */
export function sha384(data: Uint8Array): Uint8Array {
  return sha2x64(data, constants().H384, 48);
}

function sha2x64(data: Uint8Array, H0: Uint32Array, size: number): Uint8Array {
  const { K } = constants();
  const bits = data.length * 8;
  const padded = new Uint8Array(Math.ceil((data.length + 17) / 128) * 128);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bits / 2 ** 32));
  view.setUint32(padded.length - 4, bits >>> 0);
  const h = Uint32Array.from(H0);
  const w = new Uint32Array(160);
  for (let block = 0; block < padded.length; block += 128) {
    for (let i = 0; i < 32; i++) w[i] = view.getUint32(block + i * 4);
    for (let i = 16; i < 80; i++) {
      // σ1(w[i-2]) + w[i-7] + σ0(w[i-15]) + w[i-16]
      let xh = w[(i - 2) * 2]!, xl = w[(i - 2) * 2 + 1]!;
      const s1h = ((xh >>> 19) | (xl << 13)) ^ ((xl >>> 29) | (xh << 3)) ^ (xh >>> 6);
      const s1l = ((xl >>> 19) | (xh << 13)) ^ ((xh >>> 29) | (xl << 3)) ^ ((xl >>> 6) | (xh << 26));
      xh = w[(i - 15) * 2]!;
      xl = w[(i - 15) * 2 + 1]!;
      const s0h = ((xh >>> 1) | (xl << 31)) ^ ((xh >>> 8) | (xl << 24)) ^ (xh >>> 7);
      const s0l = ((xl >>> 1) | (xh << 31)) ^ ((xl >>> 8) | (xh << 24)) ^ ((xl >>> 7) | (xh << 25));
      let lo = (s1l >>> 0) + w[(i - 7) * 2 + 1]! + (s0l >>> 0) + w[(i - 16) * 2 + 1]!;
      let hi = (s1h >>> 0) + w[(i - 7) * 2]! + (s0h >>> 0) + w[(i - 16) * 2]! + Math.floor(lo / 2 ** 32);
      lo >>>= 0;
      hi >>>= 0;
      w[i * 2] = hi;
      w[i * 2 + 1] = lo;
    }
    let ah = h[0]!, al = h[1]!, bh = h[2]!, bl = h[3]!, ch = h[4]!, cl = h[5]!, dh = h[6]!, dl = h[7]!;
    let eh = h[8]!, el = h[9]!, fh = h[10]!, fl = h[11]!, gh = h[12]!, gl = h[13]!, hh = h[14]!, hl = h[15]!;
    for (let i = 0; i < 80; i++) {
      // Σ1(e) = rotr14 ^ rotr18 ^ rotr41
      const S1h = ((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23));
      const S1l = ((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23));
      const chh = (eh & fh) ^ (~eh & gh);
      const chl = (el & fl) ^ (~el & gl);
      let t1l = hl + (S1l >>> 0) + (chl >>> 0) + K[i * 2 + 1]! + w[i * 2 + 1]!;
      const t1h = (hh + (S1h >>> 0) + (chh >>> 0) + K[i * 2]! + w[i * 2]! + Math.floor(t1l / 2 ** 32)) >>> 0;
      t1l >>>= 0;
      // Σ0(a) = rotr28 ^ rotr34 ^ rotr39
      const S0h = ((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25));
      const S0l = ((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25));
      const mjh = (ah & bh) ^ (ah & ch) ^ (bh & ch);
      const mjl = (al & bl) ^ (al & cl) ^ (bl & cl);
      let t2l = (S0l >>> 0) + (mjl >>> 0);
      const t2h = ((S0h >>> 0) + (mjh >>> 0) + Math.floor(t2l / 2 ** 32)) >>> 0;
      t2l >>>= 0;
      hh = gh; hl = gl; gh = fh; gl = fl; fh = eh; fl = el;
      let nl = dl + t1l;
      eh = (dh + t1h + Math.floor(nl / 2 ** 32)) >>> 0;
      el = nl >>> 0;
      dh = ch; dl = cl; ch = bh; cl = bl; bh = ah; bl = al;
      nl = t1l + t2l;
      ah = (t1h + t2h + Math.floor(nl / 2 ** 32)) >>> 0;
      al = nl >>> 0;
    }
    const add = (i: number, xh: number, xl: number) => {
      const lo = h[i + 1]! + xl;
      h[i] = (h[i]! + xh + Math.floor(lo / 2 ** 32)) >>> 0;
      h[i + 1] = lo >>> 0;
    };
    add(0, ah, al); add(2, bh, bl); add(4, ch, cl); add(6, dh, dl); add(8, eh, el); add(10, fh, fl); add(12, gh, gl); add(14, hh, hl);
  }
  const out = new Uint8Array(64);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 16; i++) ov.setUint32(i * 4, h[i]!);
  return size === 64 ? out : out.slice(0, size);
}

/** Pads a message for SHA-1 and SHA-256 (64-byte blocks, the bit length at the end). */
function pad64(data: Uint8Array): DataView {
  const padded = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  const bits = data.length * 8;
  view.setUint32(padded.length - 8, Math.floor(bits / 2 ** 32));
  view.setUint32(padded.length - 4, bits >>> 0);
  return view;
}

function words(h: Uint32Array): Uint8Array {
  const out = new Uint8Array(h.length * 4);
  const view = new DataView(out.buffer);
  h.forEach((x, i) => view.setUint32(i * 4, x));
  return out;
}

/** SHA-256 of some bytes (its constants are the first 32 bits of SHA-512's). */
export function sha256(data: Uint8Array): Uint8Array {
  const c = constants();
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) K[i] = c.K[i * 2]!;
  const h = new Uint32Array(8);
  for (let i = 0; i < 8; i++) h[i] = c.H0[i * 2]!;
  const view = pad64(data);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let block = 0; block < view.byteLength; block += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(block + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h[0]!, b = h[1]!, cc = h[2]!, d = h[3]!, e = h[4]!, f = h[5]!, g = h[6]!, hh = h[7]!;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const mj = (a & b) ^ (a & cc) ^ (b & cc);
      const t2 = (S0 + mj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = cc; cc = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a) >>> 0; h[1] = (h[1]! + b) >>> 0; h[2] = (h[2]! + cc) >>> 0; h[3] = (h[3]! + d) >>> 0;
    h[4] = (h[4]! + e) >>> 0; h[5] = (h[5]! + f) >>> 0; h[6] = (h[6]! + g) >>> 0; h[7] = (h[7]! + hh) >>> 0;
  }
  return words(h);
}

/** SHA-1 of some bytes (older tools protect sheets with it). */
export function sha1(data: Uint8Array): Uint8Array {
  const h = Uint32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0);
  const view = pad64(data);
  const w = new Uint32Array(80);
  const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));
  for (let block = 0; block < view.byteLength; block += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(block + i * 4);
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!, 1) >>> 0;
    let a = h[0]!, b = h[1]!, c = h[2]!, d = h[3]!, e = h[4]!;
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      const t = (rotl(a, 5) + f + e + k + w[i]!) >>> 0;
      e = d; d = c; c = rotl(b, 30) >>> 0; b = a; a = t;
    }
    h[0] = (h[0]! + a) >>> 0; h[1] = (h[1]! + b) >>> 0; h[2] = (h[2]! + c) >>> 0; h[3] = (h[3]! + d) >>> 0; h[4] = (h[4]! + e) >>> 0;
  }
  return words(h);
}

/** The hashes FlowLabs can check passwords with, by the names files use. */
const DIGESTS: Record<string, (data: Uint8Array) => Uint8Array> = { SHA1: sha1, SHA256: sha256, SHA384: sha384, SHA512: sha512 };
const digestFor = (algorithm: string) => DIGESTS[algorithm.toUpperCase().replace(/[^A-Z0-9]/g, "")];

// ------------------------------------------------------------------------- passwords

function base64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function unbase64(text: string): Uint8Array {
  const s = atob(text);
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
function utf16le(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    out[i * 2] = text.charCodeAt(i) & 0xff;
    out[i * 2 + 1] = text.charCodeAt(i) >> 8;
  }
  return out;
}

/** Excel's hash of a password: H(salt + password), then H(hash + i) for i = 0 … spin − 1 (i as 4 bytes, little-endian). */
export function hashPassword(password: string, salt: Uint8Array, spin = SPIN_COUNT, algorithm = "SHA-512"): string {
  const digest = digestFor(algorithm);
  if (!digest) throw new Error(`This sheet's password uses ${algorithm}, which FlowLabs can't check (it checks SHA-1, SHA-256, SHA-384 and SHA-512). Unprotect the sheet in Excel and open the file again.`);
  if (!Number.isInteger(spin) || spin < 0 || spin > MAX_SPIN) throw new Error(`This sheet's password is set to be hashed ${spin.toLocaleString()} times, more than FlowLabs does (${MAX_SPIN.toLocaleString()}). Unprotect the sheet in Excel and open the file again.`);
  const pw = utf16le(password);
  const first = new Uint8Array(salt.length + pw.length);
  first.set(salt);
  first.set(pw, salt.length);
  let hash = digest(first);
  const buf = new Uint8Array(hash.length + 4);
  const view = new DataView(buf.buffer);
  for (let i = 0; i < spin; i++) {
    buf.set(hash);
    view.setUint32(hash.length, i, true);
    hash = digest(buf);
  }
  return base64(hash);
}

/** The 16-bit hash older Excel files keep in sheetProtection's `password` (4 hex digits). */
export function legacyHash(password: string): string {
  let hash = 0;
  for (let i = password.length - 1; i >= 0; i--) {
    hash = ((hash >> 14) & 0x01) | ((hash << 1) & 0x7fff);
    hash ^= password.charCodeAt(i);
  }
  hash = ((hash >> 14) & 0x01) | ((hash << 1) & 0x7fff);
  hash ^= password.length;
  hash ^= 0xce4b;
  return hash.toString(16).toUpperCase().padStart(4, "0");
}

/**
 * Whether the password opens this protection (true when it has none). Throws, saying why, when the
 * file's password can't be checked: a hash FlowLabs doesn't have, or damaged password data.
 */
export function passwordMatches(p: Protection, password: string): boolean {
  if (p.hash) {
    let salt: Uint8Array;
    try {
      salt = unbase64(p.hash.salt);
    } catch {
      throw new Error("This sheet's password data is damaged, so no password opens it here. Unprotect the sheet in Excel and open the file again.");
    }
    return hashPassword(password, salt, p.hash.spin, p.hash.algorithm) === p.hash.value;
  }
  if (p.legacy) return legacyHash(password) === p.legacy.toUpperCase().padStart(4, "0");
  return true;
}

export function hasPassword(p: Protection | undefined): boolean {
  return Boolean(p?.hash || p?.legacy);
}

/** Protection with this password (none when empty) and these allowances. */
export function makeProtection(password: string, allow: Partial<ProtectionAllow> = {}): Protection {
  const p: Protection = { allow: { ...DEFAULT_ALLOW, ...allow } };
  if (password) {
    const salt = new Uint8Array(16);
    crypto.getRandomValues(salt);
    p.hash = { algorithm: "SHA-512", value: hashPassword(password, salt), salt: base64(salt), spin: SPIN_COUNT };
  }
  return p;
}

export function protectSheet(wb: Workbook, sheet: Sheet, password: string, allow: Partial<ProtectionAllow> = {}) {
  if (sheet.protection) throw new Error(`“${sheet.name}” is protected already.`);
  const p = makeProtection(password, allow);
  wb.transact("Protect sheet", () => wb.setSheetProp(sheet, "protection", p));
}

/** Unprotect a sheet; false when the password is wrong (throws when it can't be checked). */
export function unprotectSheet(wb: Workbook, sheet: Sheet, password = ""): boolean {
  const p = sheet.protection;
  if (!p) return true;
  if (!passwordMatches(p, password)) return false;
  wb.transact("Unprotect sheet", () => wb.setSheetProp(sheet, "protection", undefined));
  return true;
}

/** Lock or unlock cells (Format cells → Protection), up to the used part of whole rows and columns. */
export function setLocked(wb: Workbook, sheet: Sheet, areas: { r1: number; c1: number; r2: number; c2: number }[], locked: boolean) {
  wb.transact(locked ? "Lock cells" : "Unlock cells", () => {
    for (const a of areas) wb.setStyle(sheet, a, { unlocked: locked ? undefined : true });
  });
}

/** On a protected sheet, Tab goes to the next unlocked cell (by rows; back with Shift), as in Excel. */
export function nextUnlocked(wb: Workbook, sheet: Sheet, row: number, col: number, back = false): { row: number; col: number } | null {
  const open: { row: number; col: number }[] = [];
  for (const [k, cell] of sheet.cells) {
    if (!wb.style(cell.s).unlocked) continue;
    const r = keyRow(k);
    const c = keyCol(k);
    if (sheet.hiddenRows.has(r) || sheet.hiddenCols.has(c) || sheet.filterHidden.has(r)) continue;
    open.push({ row: r, col: c });
  }
  if (!open.length) return null;
  open.sort((a, b) => a.row - b.row || a.col - b.col);
  const after = (p: { row: number; col: number }) => p.row > row || (p.row === row && p.col > col);
  const before = (p: { row: number; col: number }) => p.row < row || (p.row === row && p.col < col);
  if (back) return [...open].reverse().find(before) ?? open[open.length - 1]!;
  return open.find(after) ?? open[0]!;
}
