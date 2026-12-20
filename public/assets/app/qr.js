/**
 * QR code for a room invite link. Byte mode, error correction level M, versions 1 to 6.
 * Made in the browser so pairing a phone with a desktop needs no lookup service.
 * No DOM. Returns null when the text does not fit.
 */

/** Per version at level M: total codewords, error correction codewords per block, blocks. */
const LEVEL_M = [
  null,
  { total: 26, ec: 10, blocks: 1 },
  { total: 44, ec: 16, blocks: 1 },
  { total: 70, ec: 26, blocks: 1 },
  { total: 100, ec: 18, blocks: 2 },
  { total: 134, ec: 24, blocks: 2 },
  { total: 172, ec: 16, blocks: 4 },
];

export const QR_MAX_BYTES = 106;

function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function rsDivisor(degree) {
  const out = new Array(degree).fill(0);
  out[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      out[j] = gfMul(out[j], root);
      if (j + 1 < degree) out[j] ^= out[j + 1];
    }
    root = gfMul(root, 2);
  }
  return out;
}

function rsRemainder(data, divisor) {
  const out = new Array(divisor.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ out.shift();
    out.push(0);
    for (let i = 0; i < divisor.length; i++) out[i] ^= gfMul(divisor[i], factor);
  }
  return out;
}

function utf8Bytes(text) {
  return Array.from(new TextEncoder().encode(String(text)));
}

export function qrVersionFor(byteLength) {
  for (let v = 1; v < LEVEL_M.length; v++) {
    const spec = LEVEL_M[v];
    if (byteLength <= spec.total - spec.ec * spec.blocks - 2) return v;
  }
  return 0;
}

function dataCodewords(bytes, version) {
  const spec = LEVEL_M[version];
  const capacity = spec.total - spec.ec * spec.blocks;
  const bits = [];
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, 8);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    out.push(byte);
  }
  for (let pad = 0xec; out.length < capacity; pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

function interleave(data, version) {
  const spec = LEVEL_M[version];
  const perBlock = data.length / spec.blocks;
  const divisor = rsDivisor(spec.ec);
  const blocks = [];
  for (let b = 0; b < spec.blocks; b++) {
    const chunk = data.slice(b * perBlock, (b + 1) * perBlock);
    blocks.push({ data: chunk, ec: rsRemainder(chunk, divisor) });
  }
  const out = [];
  for (let i = 0; i < perBlock; i++) for (const block of blocks) out.push(block.data[i]);
  for (let i = 0; i < spec.ec; i++) for (const block of blocks) out.push(block.ec[i]);
  return out;
}

function blankGrid(size) {
  return Array.from({ length: size }, () => new Array(size).fill(false));
}

function formatBits(mask) {
  // Level M is 00 in the two format bits.
  const data = mask & 7;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function drawFunctionPatterns(modules, reserved, version) {
  const size = modules.length;
  const set = (x, y, dark) => {
    modules[y][x] = dark;
    reserved[y][x] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        set(x, y, ring !== 2 && ring !== 4);
      }
    }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  if (version >= 2) {
    const c = size - 7;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        set(c + dx, c + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }
}

function drawFormat(modules, reserved, mask) {
  const size = modules.length;
  const bits = formatBits(mask);
  const bit = (i) => ((bits >>> i) & 1) === 1;
  const set = (x, y, dark) => {
    modules[y][x] = dark;
    reserved[y][x] = true;
  };
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);
}

function drawCodewords(modules, reserved, codewords) {
  const size = modules.length;
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (reserved[y][x]) continue;
        if (i < codewords.length * 8) {
          modules[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
        }
        i++;
      }
    }
  }
}

export function qrMaskBit(mask, x, y) {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

function applyMask(modules, reserved, mask) {
  const size = modules.length;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!reserved[y][x] && qrMaskBit(mask, x, y)) modules[y][x] = !modules[y][x];
    }
  }
}

function penalty(modules) {
  const size = modules.length;
  let score = 0;
  let dark = 0;
  const finderLike = (line, i) =>
    line[i] &&
    !line[i + 1] &&
    line[i + 2] &&
    line[i + 3] &&
    line[i + 4] &&
    !line[i + 5] &&
    line[i + 6];
  const scanLine = (line) => {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && line[i] === line[i - 1]) {
        run++;
      } else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    for (let i = 0; i + 6 < size; i++) {
      if (!finderLike(line, i)) continue;
      const before = i >= 4 && !line[i - 1] && !line[i - 2] && !line[i - 3] && !line[i - 4];
      const after =
        i + 10 < size && !line[i + 7] && !line[i + 8] && !line[i + 9] && !line[i + 10];
      if (before || after) score += 40;
    }
  };
  for (let y = 0; y < size; y++) {
    scanLine(modules[y]);
    for (let x = 0; x < size; x++) if (modules[y][x]) dark++;
  }
  for (let x = 0; x < size; x++) scanLine(modules.map((row) => row[x]));
  for (let y = 0; y + 1 < size; y++) {
    for (let x = 0; x + 1 < size; x++) {
      const c = modules[y][x];
      if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) score += 3;
    }
  }
  const total = size * size;
  score += Math.max(0, Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return score;
}

/**
 * Encode text. Returns { version, size, mask, modules } where modules[y][x] is true
 * for a dark square, or null when the text is longer than version 6 can hold.
 */
export function encodeQr(text) {
  const bytes = utf8Bytes(text);
  const version = qrVersionFor(bytes.length);
  if (!version) return null;
  const size = version * 4 + 17;
  const codewords = interleave(dataCodewords(bytes, version), version);

  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const modules = blankGrid(size);
    const reserved = blankGrid(size);
    drawFunctionPatterns(modules, reserved, version);
    drawFormat(modules, reserved, mask);
    drawCodewords(modules, reserved, codewords);
    applyMask(modules, reserved, mask);
    const score = penalty(modules);
    if (!best || score < best.score) best = { score, mask, modules };
  }
  return { version, size, mask: best.mask, modules: best.modules };
}

/** SVG path data for the dark squares, with a quiet border measured in squares. */
export function qrPath(qr, quiet = 4) {
  if (!qr) return { d: "", box: 0 };
  let d = "";
  for (let y = 0; y < qr.size; y++) {
    let x = 0;
    while (x < qr.size) {
      if (!qr.modules[y][x]) {
        x++;
        continue;
      }
      let run = 1;
      while (x + run < qr.size && qr.modules[y][x + run]) run++;
      d += `M${x + quiet} ${y + quiet}h${run}v1h-${run}z`;
      x += run;
    }
  }
  return { d, box: qr.size + quiet * 2 };
}
