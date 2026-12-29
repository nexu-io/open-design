/**
 * Minimal zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level L, Versions 1–10).
 * Supports UTF-8 payloads up to 271 bytes — sufficient for OpenDesign Cloud share URLs.
 */

export interface QrMatrix {
  version: number;
  size: number;
  modules: boolean[][];
}

interface VersionSpec {
  version: number;
  dataCodewords: number;
  ecPerBlock: number;
  blocks: ReadonlyArray<readonly [count: number, dataWords: number]>;
  alignments: readonly number[];
}

const VERSION_SPECS: readonly VersionSpec[] = [
  { version: 1, dataCodewords: 19, ecPerBlock: 7, blocks: [[1, 19]], alignments: [] },
  { version: 2, dataCodewords: 34, ecPerBlock: 10, blocks: [[1, 34]], alignments: [6, 18] },
  { version: 3, dataCodewords: 55, ecPerBlock: 15, blocks: [[1, 55]], alignments: [6, 22] },
  { version: 4, dataCodewords: 80, ecPerBlock: 20, blocks: [[1, 80]], alignments: [6, 26] },
  { version: 5, dataCodewords: 108, ecPerBlock: 26, blocks: [[1, 108]], alignments: [6, 30] },
  { version: 6, dataCodewords: 136, ecPerBlock: 18, blocks: [[2, 68]], alignments: [6, 34] },
  { version: 7, dataCodewords: 156, ecPerBlock: 20, blocks: [[2, 78]], alignments: [6, 22, 38] },
  { version: 8, dataCodewords: 194, ecPerBlock: 24, blocks: [[2, 97]], alignments: [6, 24, 42] },
  { version: 9, dataCodewords: 232, ecPerBlock: 30, blocks: [[2, 116]], alignments: [6, 26, 46] },
  { version: 10, dataCodewords: 274, ecPerBlock: 18, blocks: [[2, 68], [2, 69]], alignments: [6, 28, 50] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGenerator(degree: number): Uint8Array {
  let poly: Uint8Array<ArrayBufferLike> = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGenerator(ecCount);
  const out = new Uint8Array(ecCount);
  for (const byte of data) {
    const factor = byte ^ out[0];
    out.copyWithin(0, 1);
    out[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let i = 0; i < ecCount; i++) out[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return out;
}

function buildCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (value: number, width: number) => {
    for (let i = width - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, spec.version >= 10 ? 16 : 8);
  for (const b of bytes) pushBits(b, 8);
  const capacityBits = spec.dataCodewords * 8;
  const terminator = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminator; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.dataCodewords);
  let pos = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | bits[i + b];
    data[pos++] = val;
  }
  const padBytes = [0xec, 0x11];
  for (let p = 0; pos < spec.dataCodewords; p++) data[pos++] = padBytes[p & 1];

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (const [count, words] of spec.blocks) {
    for (let i = 0; i < count; i++) {
      const slice = data.subarray(offset, offset + words);
      offset += words;
      dataBlocks.push(slice);
      ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
    }
  }

  const maxData = Math.max(...dataBlocks.map(b => b.length));
  const totalLen = spec.dataCodewords + ecBlocks.length * spec.ecPerBlock;
  const result = new Uint8Array(totalLen);
  let outIdx = 0;
  for (let i = 0; i < maxData; i++) {
    for (const block of dataBlocks) if (i < block.length) result[outIdx++] = block[i];
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const block of ecBlocks) result[outIdx++] = block[i];
  }
  return result;
}

function formatBits(mask: number): number {
  const data = (0b01 << 3) | (mask & 0b111); // Level L = 01
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(version: number): number {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  return (version << 12) | rem;
}

function maskPredicate(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function placeFunctionPatterns(size: number, spec: VersionSpec): { modules: boolean[][]; fixed: boolean[][] } {
  const modules = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const fixed = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const set = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r][c] = dark;
    fixed[r][c] = true;
  };

  for (const [fr, fc] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const dist = Math.max(Math.abs(dy - 3), Math.abs(dx - 3));
        set(fr + dy, fc + dx, dist !== 2 && dist !== 4);
      }
    }
  }
  for (let i = 8; i < size - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const r of spec.alignments) {
    for (const c of spec.alignments) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          set(r + dy, c + dx, Math.max(Math.abs(dy), Math.abs(dx)) !== 1);
        }
      }
    }
  }
  set(size - 8, 8, true);
  // Reserve format info strips
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) { fixed[8][i] = true; fixed[i][8] = true; }
  }
  for (let i = 0; i < 8; i++) fixed[8][size - 1 - i] = true;
  for (let i = 0; i < 7; i++) fixed[size - 1 - i][8] = true;

  if (spec.version >= 7) {
    const bits = versionBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const dark = Boolean((bits >>> i) & 1);
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      set(a, b, dark);
      set(b, a, dark);
    }
  }
  return { modules, fixed };
}

function writeFormatInfo(modules: boolean[][], size: number, mask: number) {
  const bits = formatBits(mask);
  const bit = (i: number) => Boolean((bits >>> i) & 1);
  for (let i = 0; i <= 5; i++) modules[8][i] = bit(14 - i);
  modules[8][7] = bit(8);
  modules[8][8] = bit(7);
  modules[7][8] = bit(6);
  for (let i = 0; i <= 5; i++) modules[5 - i][8] = bit(5 - i);
  for (let i = 0; i < 7; i++) modules[size - 1 - i][8] = bit(14 - i);
  for (let i = 0; i < 8; i++) modules[8][size - 8 + i] = bit(7 - i);
}

function penaltyScore(modules: boolean[][], size: number): number {
  let score = 0;
  for (let r = 0; r < size; r++) {
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r][c] === modules[r][c - 1]) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else runLen = 1;
    }
  }
  for (let c = 0; c < size; c++) {
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (modules[r][c] === modules[r - 1][c]) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else runLen = 1;
    }
  }
  let dark = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) dark++;
      if (r < size - 1 && c < size - 1) {
        const v = modules[r][c];
        if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) score += 3;
      }
    }
  }
  // Rule 3: 1:1:3:1:1 finder-like patterns preceded or followed by 4 light modules.
  const hasFinderLike = (line: boolean[], i: number) =>
    (line[i] && !line[i + 1] && line[i + 2] && line[i + 3] && line[i + 4] && !line[i + 5] && line[i + 6]
      && !line[i + 7] && !line[i + 8] && !line[i + 9] && !line[i + 10])
    || (!line[i] && !line[i + 1] && !line[i + 2] && !line[i + 3] && line[i + 4] && !line[i + 5]
      && line[i + 6] && line[i + 7] && line[i + 8] && !line[i + 9] && line[i + 10]);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c <= size - 11; c++) {
      if (hasFinderLike(modules[r], c)) score += 40;
    }
  }
  const col: boolean[] = Array.from({ length: size }, () => false);
  for (let c = 0; c < size; c++) {
    for (let r = 0; r < size; r++) col[r] = modules[r][c];
    for (let r = 0; r <= size - 11; r++) {
      if (hasFinderLike(col, r)) score += 40;
    }
  }
  const ratio = Math.abs((dark * 100) / (size * size) - 50);
  score += Math.floor(ratio / 5) * 10;
  return score;
}

export function encodeQrMatrix(text: string): QrMatrix | null {
  const bytes = new TextEncoder().encode(text);
  const spec = VERSION_SPECS.find(item => {
    const headerBits = 4 + (item.version >= 10 ? 16 : 8);
    return bytes.length * 8 + headerBits <= item.dataCodewords * 8;
  });
  if (!spec) return null;

  const size = 17 + 4 * spec.version;
  const codewords = buildCodewords(bytes, spec);
  const base = placeFunctionPatterns(size, spec);

  let bestModules: boolean[][] | null = null;
  let bestPenalty = Number.POSITIVE_INFINITY;

  for (let mask = 0; mask < 8; mask++) {
    const modules = base.modules.map(row => row.slice());
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = ((size - 1 - right) >> 1) % 2 === 0;
      for (let step = 0; step < size; step++) {
        const r = upward ? size - 1 - step : step;
        for (let dx = 0; dx < 2; dx++) {
          const c = right - dx;
          if (base.fixed[r][c]) continue;
          const bit = bitIdx < totalBits ? Boolean((codewords[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1) : false;
          bitIdx++;
          modules[r][c] = bit !== maskPredicate(mask, r, c);
        }
      }
    }
    writeFormatInfo(modules, size, mask);
    const penalty = penaltyScore(modules, size);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestModules = modules;
    }
  }

  return bestModules ? { version: spec.version, size, modules: bestModules } : null;
}

export function qrMatrixToSvgPath(matrix: QrMatrix): string {
  const parts: string[] = [];
  for (let r = 0; r < matrix.size; r++) {
    for (let c = 0; c < matrix.size; c++) {
      if (matrix.modules[r][c]) parts.push(`M${c},${r}h1v1h-1z`);
    }
  }
  return parts.join('');
}
