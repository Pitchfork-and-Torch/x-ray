#!/usr/bin/env node
/**
 * Encodes invite links, then reads them back with an independent decoder:
 * format bits, unmasking, zigzag read, de-interleave, Reed-Solomon syndromes, bytes.
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { encodeQr, qrPath, qrVersionFor, qrMaskBit, QR_MAX_BYTES } = await import(
  pathToFileURL(path.join(root, "public/assets/app/qr.js")).href
);

const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}

const SPEC = [
  null,
  { total: 26, ec: 10, blocks: 1 },
  { total: 44, ec: 16, blocks: 1 },
  { total: 70, ec: 26, blocks: 1 },
  { total: 100, ec: 18, blocks: 2 },
  { total: 134, ec: 24, blocks: 2 },
  { total: 172, ec: 16, blocks: 4 },
];

// GF(256) tables, built separately from the encoder's multiply.
const EXP = new Array(512);
const LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function syndromesClean(block, ecLen) {
  for (let i = 0; i < ecLen; i++) {
    let acc = 0;
    for (const byte of block) acc = mul(acc, EXP[i]) ^ byte;
    if (acc !== 0) return false;
  }
  return true;
}

function isFunction(x, y, size, version) {
  if (x === 6 || y === 6) return true;
  if (x <= 8 && y <= 8) return true;
  if (x >= size - 8 && y <= 8) return true;
  if (x <= 8 && y >= size - 8) return true;
  if (version >= 2) {
    const c = size - 7;
    if (Math.abs(x - c) <= 2 && Math.abs(y - c) <= 2) return true;
  }
  return false;
}

function formatOf(modules) {
  const at = (x, y) => (modules[y][x] ? 1 : 0);
  let bits = 0;
  for (let i = 0; i <= 5; i++) bits |= at(8, i) << i;
  bits |= at(8, 7) << 6;
  bits |= at(8, 8) << 7;
  bits |= at(7, 8) << 8;
  for (let i = 9; i < 15; i++) bits |= at(14 - i, 8) << i;
  const raw = bits ^ 0x5412;
  // The low ten bits are the BCH remainder of the top five.
  let rem = raw >>> 10;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return { level: raw >>> 13, mask: (raw >>> 10) & 7, valid: (rem & 0x3ff) === (raw & 0x3ff) };
}

function decode(qr) {
  const { size, version, modules } = qr;
  const spec = SPEC[version];
  const format = formatOf(modules);
  if (!format.valid) throw new Error("format bits fail BCH");
  if (format.level !== 0) throw new Error("not level M");

  // The second copy of the format bits must match the first.
  const at = (x, y) => (modules[y][x] ? 1 : 0);
  let copy = 0;
  for (let i = 0; i < 8; i++) copy |= at(size - 1 - i, 8) << i;
  for (let i = 8; i < 15; i++) copy |= at(8, size - 15 + i) << i;
  let first = 0;
  for (let i = 0; i <= 5; i++) first |= at(8, i) << i;
  first |= at(8, 7) << 6;
  first |= at(8, 8) << 7;
  first |= at(7, 8) << 8;
  for (let i = 9; i < 15; i++) first |= at(14 - i, 8) << i;
  if (copy !== first) throw new Error("format copies differ");
  if (!modules[size - 8][8]) throw new Error("dark module missing");

  const bits = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (isFunction(x, y, size, version)) continue;
        bits.push((modules[y][x] ? 1 : 0) ^ (qrMaskBit(format.mask, x, y) ? 1 : 0));
      }
    }
  }
  const codewords = [];
  for (let i = 0; i < spec.total; i++) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i * 8 + j];
    codewords.push(byte);
  }

  const dataTotal = spec.total - spec.ec * spec.blocks;
  const perBlock = dataTotal / spec.blocks;
  const blocks = Array.from({ length: spec.blocks }, () => []);
  let k = 0;
  for (let i = 0; i < perBlock; i++) for (let b = 0; b < spec.blocks; b++) blocks[b].push(codewords[k++]);
  for (let i = 0; i < spec.ec; i++) for (let b = 0; b < spec.blocks; b++) blocks[b].push(codewords[k++]);
  for (const block of blocks) {
    if (!syndromesClean(block, spec.ec)) throw new Error("Reed-Solomon syndromes not zero");
  }

  const data = blocks.flatMap((block) => block.slice(0, perBlock));
  const stream = [];
  for (const byte of data) for (let i = 7; i >= 0; i--) stream.push((byte >>> i) & 1);
  const take = (n, from) => {
    let vv = 0;
    for (let i = 0; i < n; i++) vv = (vv << 1) | stream[from + i];
    return vv;
  };
  if (take(4, 0) !== 4) throw new Error("not byte mode");
  const length = take(8, 4);
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = take(8, 12 + i * 8);
  return new TextDecoder().decode(out);
}

const samples = [
  "X",
  "https://x-ray.jonbailey.xyz/",
  "https://x-ray.jonbailey.xyz/?room=ABCD2345",
  "https://x-ray.jonbailey.xyz/?room=ZZZZ9999&mode=demo",
  "http://127.0.0.1:8788/?room=QRST6789&mode=demo&scene=neon&extra=0123456789",
  "a".repeat(QR_MAX_BYTES),
  "caf\u00e9 \u2192 room",
];
for (const text of samples) {
  const qr = encodeQr(text);
  ok(!!qr, "encodes: " + text.slice(0, 24));
  if (!qr) continue;
  ok(qr.size === qr.version * 4 + 17, "size for version " + qr.version);
  ok(qr.modules.length === qr.size && qr.modules.every((r) => r.length === qr.size), "square grid");
  try {
    ok(decode(qr) === text, "round trip: " + text.slice(0, 24));
  } catch (e) {
    fails.push("decode " + text.slice(0, 24) + ": " + e.message);
  }
  // Finder corners and timing row.
  ok(qr.modules[0][0] && qr.modules[0][6] && qr.modules[6][0] && !qr.modules[1][1], "finder top left");
  ok(qr.modules[0][qr.size - 1] && qr.modules[qr.size - 1][0], "finder other corners");
  ok(!qr.modules[7][7] && !qr.modules[7][0], "separator is light");
  let timing = true;
  for (let i = 8; i < qr.size - 8; i++) if (qr.modules[6][i] !== (i % 2 === 0)) timing = false;
  ok(timing, "timing row alternates");
}

ok(qrVersionFor(14) === 1 && qrVersionFor(15) === 2, "version 1 holds 14 bytes");
ok(qrVersionFor(QR_MAX_BYTES) === 6 && qrVersionFor(QR_MAX_BYTES + 1) === 0, "version 6 is the ceiling");
ok(encodeQr("b".repeat(QR_MAX_BYTES + 1)) === null, "too long returns null");
ok(new Set(samples.map((s) => encodeQr(s).version)).size >= 4, "several versions exercised");

const svg = qrPath(encodeQr(samples[2]), 4);
ok(svg.box === encodeQr(samples[2]).size + 8, "quiet border");
ok(/^M\d+ \d+h\d+v1h-\d+z/.test(svg.d), "path data");
ok(qrPath(null).d === "", "empty path for null");

if (fails.length) {
  console.error("FAIL", fails.join(", "));
  process.exit(1);
}
console.log("QR OK");
