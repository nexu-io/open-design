/**
 * Zero-dependency binary container header probe for OpenTV Cloud API (`OPEND-8402`).
 *
 * The `opentv-api` HTTP container runs on a slim Node image without `ffmpeg`/`ffprobe`
 * (those live only in `worker-media`). Probing presigned S3 blobs via bounded HTTP Range
 * reads keeps `/projects/:id/media/probe` fast (<30ms), SSRF-safe (S3 blobs only),
 * read-only-rootfs friendly, and content-address cacheable by SHA-256.
 */
import { probeImageBufferDimensions } from '../../media/image-dimensions.ts';
import { blobKey, type Storage } from '../storage/index.ts';

export interface CloudMediaProbeResult {
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
  hasVideo: boolean;
  fps?: number;
}

export type ByteRangeReader = (start: number, endInclusive: number) => Promise<Uint8Array | null>;

const INITIAL_PROBE_BYTES = 128 * 1024;
const MAX_MOOV_BYTES = 2 * 1024 * 1024;
const MAX_ISO_BOXES = 64;
const PROBE_TIMEOUT_MS = 5_000;
const CACHE_MAX_ENTRIES = 512;

const probeCache = new Map<string, CloudMediaProbeResult>();

function cacheGet(key: string): CloudMediaProbeResult | undefined {
  const hit = probeCache.get(key);
  if (!hit) return undefined;
  probeCache.delete(key);
  probeCache.set(key, hit);
  return hit;
}

function cacheSet(key: string, value: CloudMediaProbeResult): void {
  if (probeCache.has(key)) probeCache.delete(key);
  probeCache.set(key, value);
  while (probeCache.size > CACHE_MAX_ENTRIES) {
    const oldest = probeCache.keys().next().value;
    if (oldest === undefined) break;
    probeCache.delete(oldest);
  }
}

function ascii4(buf: Uint8Array, offset: number): string {
  if (offset < 0 || offset + 4 > buf.length) return '';
  return String.fromCharCode(buf[offset], buf[offset + 1], buf[offset + 2], buf[offset + 3]);
}

function readUint64BE(view: DataView, offset: number): number {
  const hi = view.getUint32(offset, false);
  const lo = view.getUint32(offset + 4, false);
  return hi * 0x1_0000_0000 + lo;
}

function roundDuration(sec: number): number {
  if (!Number.isFinite(sec) || sec <= 0) return 0;
  return Math.round(sec * 1000) / 1000;
}

interface BoxHeader {
  type: string;
  headerSize: number;
  size: number;
}

function readIsoBoxHeader(buf: Uint8Array, offset: number, limit: number, remainingTotal?: number): BoxHeader | null {
  if (offset + 8 > limit) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const rawSize = view.getUint32(offset, false);
  const type = ascii4(buf, offset + 4);
  if (rawSize === 1) {
    if (offset + 16 > limit) return null;
    const size = readUint64BE(view, offset + 8);
    if (!Number.isSafeInteger(size) || size < 16) return null;
    return { type, headerSize: 16, size };
  }
  if (rawSize === 0) {
    return { type, headerSize: 8, size: remainingTotal ?? (limit - offset) };
  }
  if (rawSize < 8) return null;
  return { type, headerSize: 8, size: rawSize };
}

function parseMoovBox(moov: Uint8Array): CloudMediaProbeResult | null {
  const view = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
  let durationSec = 0;
  let width = 0;
  let height = 0;
  let hasVideo = false;
  let hasAudio = false;
  let fps: number | undefined;

  const parseTrak = (start: number, end: number) => {
    const track = {
      kind: '' as '' | 'vide' | 'soun',
      width: 0,
      height: 0,
      timescale: 0,
      duration: 0,
      sttsSampleCount: 0,
      sttsTotalDelta: 0,
    };

    const scanContainer = (cStart: number, cEnd: number, depth: number) => {
      if (depth > 6) return;
      let pos = cStart;
      let guard = 0;
      while (pos + 8 <= cEnd && guard++ < MAX_ISO_BOXES) {
        const box = readIsoBoxHeader(moov, pos, cEnd);
        if (!box) break;
        const bodyStart = pos + box.headerSize;
        const boxEnd = Math.min(cEnd, pos + box.size);

        if (box.type === 'tkhd' && bodyStart + 4 <= boxEnd) {
          const version = moov[bodyStart];
          const dimOffset = version === 1 ? bodyStart + 88 : bodyStart + 76;
          if (dimOffset + 8 <= boxEnd) {
            const w = Math.round(view.getUint32(dimOffset, false) / 65536);
            const h = Math.round(view.getUint32(dimOffset + 4, false) / 65536);
            if (w > 0 && h > 0) {
              track.width = w;
              track.height = h;
            }
          }
        } else if (box.type === 'hdlr' && bodyStart + 12 <= boxEnd) {
          const handler = ascii4(moov, bodyStart + 8);
          if (handler === 'vide' || handler === 'soun') track.kind = handler;
        } else if (box.type === 'mdhd' && bodyStart + 4 <= boxEnd) {
          const version = moov[bodyStart];
          if (version === 0 && bodyStart + 20 <= boxEnd) {
            track.timescale = view.getUint32(bodyStart + 12, false);
            track.duration = view.getUint32(bodyStart + 16, false);
          } else if (version === 1 && bodyStart + 32 <= boxEnd) {
            track.timescale = view.getUint32(bodyStart + 20, false);
            track.duration = readUint64BE(view, bodyStart + 24);
          }
        } else if (box.type === 'stts' && bodyStart + 8 <= boxEnd) {
          const count = Math.min(view.getUint32(bodyStart + 4, false), 1024);
          let entryPos = bodyStart + 8;
          for (let i = 0; i < count && entryPos + 8 <= boxEnd; i += 1) {
            const sc = view.getUint32(entryPos, false);
            const sd = view.getUint32(entryPos + 4, false);
            track.sttsSampleCount += sc;
            track.sttsTotalDelta += sc * sd;
            entryPos += 8;
          }
        } else if (box.type === 'mdia' || box.type === 'minf' || box.type === 'stbl') {
          scanContainer(bodyStart, boxEnd, depth + 1);
        }

        if (boxEnd <= pos) break;
        pos = boxEnd;
      }
    };

    scanContainer(start, end, 0);
    if (track.kind === 'vide') {
      hasVideo = true;
      if (track.width > 0 && track.height > 0 && width === 0) {
        width = track.width;
        height = track.height;
      }
      if (track.timescale > 0 && track.sttsSampleCount > 0 && track.sttsTotalDelta > 0) {
        const computed = (track.sttsSampleCount * track.timescale) / track.sttsTotalDelta;
        if (Number.isFinite(computed) && computed > 0 && computed <= 240) {
          fps = Math.round(computed * 100) / 100;
        }
      }
      if (durationSec === 0 && track.timescale > 0 && track.duration > 0) {
        durationSec = roundDuration(track.duration / track.timescale);
      }
    } else if (track.kind === 'soun') {
      hasAudio = true;
      if (durationSec === 0 && track.timescale > 0 && track.duration > 0) {
        durationSec = roundDuration(track.duration / track.timescale);
      }
    }
  };

  let pos = 0;
  let guard = 0;
  while (pos + 8 <= moov.length && guard++ < MAX_ISO_BOXES) {
    const box = readIsoBoxHeader(moov, pos, moov.length);
    if (!box) break;
    const bodyStart = pos + box.headerSize;
    const boxEnd = Math.min(moov.length, pos + box.size);

    if (box.type === 'mvhd' && bodyStart + 4 <= boxEnd) {
      const version = moov[bodyStart];
      if (version === 0 && bodyStart + 20 <= boxEnd) {
        const timescale = view.getUint32(bodyStart + 12, false);
        const duration = view.getUint32(bodyStart + 16, false);
        if (timescale > 0 && duration > 0) durationSec = roundDuration(duration / timescale);
      } else if (version === 1 && bodyStart + 32 <= boxEnd) {
        const timescale = view.getUint32(bodyStart + 20, false);
        const duration = readUint64BE(view, bodyStart + 24);
        if (timescale > 0 && duration > 0) durationSec = roundDuration(duration / timescale);
      }
    } else if (box.type === 'trak') {
      parseTrak(bodyStart, boxEnd);
    }

    if (boxEnd <= pos) break;
    pos = boxEnd;
  }

  if (!hasVideo && !hasAudio && durationSec <= 0) return null;
  return {
    durationSec,
    width,
    height,
    hasAudio,
    hasVideo,
    ...(fps !== undefined ? { fps } : {}),
  };
}

async function probeIsoBmff(
  head: Uint8Array,
  totalSize?: number,
  readRange?: ByteRangeReader,
): Promise<CloudMediaProbeResult | null> {
  if (head.length < 12) return null;
  const firstType = ascii4(head, 4);
  if (firstType !== 'ftyp' && firstType !== 'moov' && firstType !== 'wide' && firstType !== 'mdat' && firstType !== 'free') {
    return null;
  }

  let offset = 0;
  let guard = 0;
  const effectiveTotal = totalSize && totalSize > head.length ? totalSize : head.length;
  let currentBuf = head;
  let currentBufStart = 0;

  while (offset + 8 <= effectiveTotal && guard++ < MAX_ISO_BOXES) {
    if (offset < currentBufStart || offset + 16 > currentBufStart + currentBuf.length) {
      if (!readRange) break;
      const windowEnd = Math.min(effectiveTotal - 1, offset + 4095);
      const next = await readRange(offset, windowEnd);
      if (!next || next.length < 8) break;
      currentBuf = next;
      currentBufStart = offset;
    }

    const rel = offset - currentBufStart;
    const box = readIsoBoxHeader(currentBuf, rel, currentBuf.length, effectiveTotal - offset);
    if (!box) break;
    const boxSize = box.size;
    if (box.type === 'moov') {
      const bodyStart = offset + box.headerSize;
      const bodyLen = boxSize - box.headerSize;
      if (bodyLen <= 0 || bodyLen > MAX_MOOV_BYTES) return null;
      if (bodyStart >= currentBufStart && bodyStart + bodyLen <= currentBufStart + currentBuf.length) {
        return parseMoovBox(currentBuf.subarray(bodyStart - currentBufStart, bodyStart - currentBufStart + bodyLen));
      }
      if (!readRange) return null;
      const moovBytes = await readRange(bodyStart, Math.min(effectiveTotal - 1, bodyStart + bodyLen - 1));
      if (!moovBytes || moovBytes.length === 0) return null;
      return parseMoovBox(moovBytes);
    }

    if (boxSize <= 0) break;
    offset += boxSize;
  }

  return null;
}

function probeWav(head: Uint8Array, totalSize?: number): CloudMediaProbeResult | null {
  if (head.length < 44 || ascii4(head, 0) !== 'RIFF' || ascii4(head, 8) !== 'WAVE') return null;
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  let byteRate = 0;
  let dataSize = 0;
  let pos = 12;
  let guard = 0;
  while (pos + 8 <= head.length && guard++ < 64) {
    const id = ascii4(head, pos);
    const size = view.getUint32(pos + 4, true);
    const bodyStart = pos + 8;
    if (id === 'fmt ' && bodyStart + 12 <= head.length) {
      byteRate = view.getUint32(bodyStart + 8, true);
    } else if (id === 'data') {
      dataSize = size > 0 ? size : Math.max(0, (totalSize ?? head.length) - bodyStart);
      break;
    }
    const step = size + (size % 2);
    if (bodyStart + step <= pos) break;
    pos = bodyStart + step;
  }
  if (byteRate <= 0) return null;
  return {
    durationSec: roundDuration(dataSize / byteRate),
    width: 0,
    height: 0,
    hasAudio: true,
    hasVideo: false,
  };
}

const MPEG1_L3_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MPEG2_L3_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const MPEG1_SAMPLE_RATES = [44100, 48000, 32000, 0];
const MPEG2_SAMPLE_RATES = [22050, 24000, 16000, 0];
const MPEG25_SAMPLE_RATES = [11025, 12000, 8000, 0];

function probeMp3(head: Uint8Array, totalSize?: number): CloudMediaProbeResult | null {
  if (head.length < 16) return null;
  let start = 0;
  if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33 && head.length >= 10) {
    const tagSize =
      ((head[6] & 0x7f) << 21) |
      ((head[7] & 0x7f) << 14) |
      ((head[8] & 0x7f) << 7) |
      (head[9] & 0x7f);
    start = 10 + tagSize;
  }

  const scanLimit = Math.min(head.length - 4, start + 16_384);
  for (let i = start; i <= scanLimit; i += 1) {
    if (head[i] !== 0xff || (head[i + 1] & 0xe0) !== 0xe0) continue;
    const versionBits = (head[i + 1] >> 3) & 0x03;
    const layerBits = (head[i + 1] >> 1) & 0x03;
    if (versionBits === 1 || layerBits !== 1) continue; // Layer III only
    const bitrateIdx = (head[i + 2] >> 4) & 0x0f;
    const sampleIdx = (head[i + 2] >> 2) & 0x03;
    const isMpeg1 = versionBits === 3;
    const bitrateKbps = (isMpeg1 ? MPEG1_L3_BITRATES : MPEG2_L3_BITRATES)[bitrateIdx] ?? 0;
    const sampleRate =
      (versionBits === 3 ? MPEG1_SAMPLE_RATES : versionBits === 2 ? MPEG2_SAMPLE_RATES : MPEG25_SAMPLE_RATES)[sampleIdx] ?? 0;
    if (bitrateKbps <= 0 || sampleRate <= 0) continue;

    const samplesPerFrame = isMpeg1 ? 1152 : 576;
    const channelMode = (head[i + 3] >> 6) & 0x03;
    const sideInfoSize = isMpeg1 ? (channelMode === 3 ? 17 : 32) : (channelMode === 3 ? 9 : 17);
    const xingOffset = i + 4 + sideInfoSize;
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);

    let durationSec = 0;
    if (xingOffset + 12 <= head.length) {
      const tag = ascii4(head, xingOffset);
      if (tag === 'Xing' || tag === 'Info') {
        const flags = view.getUint32(xingOffset + 4, false);
        if ((flags & 0x01) !== 0) {
          const frames = view.getUint32(xingOffset + 8, false);
          if (frames > 0) durationSec = roundDuration((frames * samplesPerFrame) / sampleRate);
        }
      }
    }
    if (durationSec === 0 && i + 36 + 18 <= head.length && ascii4(head, i + 36) === 'VBRI') {
      const frames = view.getUint32(i + 36 + 14, false);
      if (frames > 0) durationSec = roundDuration((frames * samplesPerFrame) / sampleRate);
    }
    if (durationSec === 0) {
      const audioBytes = Math.max(0, (totalSize ?? head.length) - i);
      durationSec = roundDuration((audioBytes * 8) / (bitrateKbps * 1000));
    }
    return {
      durationSec,
      width: 0,
      height: 0,
      hasAudio: true,
      hasVideo: false,
    };
  }
  return null;
}

function readEbmlVint(
  buf: Uint8Array,
  offset: number,
  keepMarker: boolean,
): { value: number; length: number; isUnknown: boolean } | null {
  if (offset >= buf.length) return null;
  const first = buf[offset];
  if (first === 0) return null;
  let mask = 0x80;
  let length = 1;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || offset + length > buf.length) return null;
  const strippedFirst = first & ~mask;
  let value = keepMarker ? first : strippedFirst;
  let allOnes = strippedFirst === mask - 1;
  for (let i = 1; i < length; i += 1) {
    const byte = buf[offset + i];
    value = value * 256 + byte;
    if (byte !== 0xff) allOnes = false;
  }
  return { value, length, isUnknown: !keepMarker && allOnes };
}

function readEbmlUint(buf: Uint8Array, offset: number, length: number): number {
  let out = 0;
  for (let i = 0; i < length && offset + i < buf.length; i += 1) {
    out = out * 256 + buf[offset + i];
  }
  return out;
}

function readEbmlFloat(buf: Uint8Array, offset: number, length: number): number {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (length === 4 && offset + 4 <= buf.length) return view.getFloat32(offset, false);
  if (length === 8 && offset + 8 <= buf.length) return view.getFloat64(offset, false);
  return 0;
}

function probeEbml(head: Uint8Array): CloudMediaProbeResult | null {
  if (head.length < 16 || head[0] !== 0x1a || head[1] !== 0x45 || head[2] !== 0xdf || head[3] !== 0xa3) {
    return null;
  }
  let timecodeScale = 1_000_000;
  let rawDuration = 0;
  let width = 0;
  let height = 0;
  let hasVideo = false;
  let hasAudio = false;

  const parseChildren = (start: number, end: number, depth: number) => {
    if (depth > 5) return;
    let pos = start;
    let guard = 0;
    while (pos < end && guard++ < 128) {
      const id = readEbmlVint(head, pos, true);
      if (!id) break;
      pos += id.length;
      const size = readEbmlVint(head, pos, false);
      if (!size) break;
      pos += size.length;
      const elemEnd = size.isUnknown || pos + size.value > end ? end : pos + size.value;

      if (id.value === 0x18538067 || id.value === 0x1549a966 || id.value === 0x1654ae6b || id.value === 0xae || id.value === 0xe0) {
        // Segment, Info, Tracks, TrackEntry, Video
        parseChildren(pos, elemEnd, depth + 1);
      } else if (id.value === 0x2ad7b1) {
        const scale = readEbmlUint(head, pos, size.value);
        if (scale > 0) timecodeScale = scale;
      } else if (id.value === 0x4489) {
        rawDuration = readEbmlFloat(head, pos, size.value);
      } else if (id.value === 0x83) {
        const trackType = readEbmlUint(head, pos, size.value);
        if (trackType === 1) hasVideo = true;
        if (trackType === 2) hasAudio = true;
      } else if (id.value === 0xb0 && width === 0) {
        width = readEbmlUint(head, pos, size.value);
      } else if (id.value === 0xba && height === 0) {
        height = readEbmlUint(head, pos, size.value);
      }

      if (elemEnd <= pos && size.value > 0) break;
      pos = elemEnd;
    }
  };

  parseChildren(0, head.length, 0);
  const durationSec = rawDuration > 0 ? roundDuration((rawDuration * timecodeScale) / 1e9) : 0;
  if (!hasVideo && !hasAudio && durationSec <= 0) return null;
  return { durationSec, width, height, hasAudio, hasVideo };
}

export async function probeMediaBuffer(
  head: Uint8Array,
  options: { totalSize?: number; readRange?: ByteRangeReader } = {},
): Promise<CloudMediaProbeResult | null> {
  if (!head.length) return null;

  const iso = await probeIsoBmff(head, options.totalSize, options.readRange);
  if (iso) return iso;

  const wav = probeWav(head, options.totalSize);
  if (wav) return wav;

  const ebml = probeEbml(head);
  if (ebml) return ebml;

  const img = probeImageBufferDimensions(head);
  if (img) {
    return {
      durationSec: 0,
      width: img.width,
      height: img.height,
      hasAudio: false,
      hasVideo: true,
    };
  }

  const mp3 = probeMp3(head, options.totalSize);
  if (mp3) return mp3;

  return null;
}

export async function probeCloudStorageBlob(
  store: Storage,
  workspaceId: string,
  sha256: string,
  options: { totalSize?: number; signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<CloudMediaProbeResult | null> {
  const cacheKey = `${workspaceId}:${sha256}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const fetchImpl = options.fetchImpl ?? fetch;
  const signedUrl = await store.signGet(blobKey(workspaceId, sha256));
  let detectedTotalSize = options.totalSize;

  const readRange: ByteRangeReader = async (start, endInclusive) => {
    if (start < 0 || endInclusive < start) return null;
    const timeout = AbortSignal.timeout(PROBE_TIMEOUT_MS);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const res = await fetchImpl(signedUrl, {
      method: 'GET',
      headers: { Range: `bytes=${start}-${endInclusive}` },
      redirect: 'error',
      signal,
    });
    if (!res.ok && res.status !== 206) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const contentRange = res.headers.get('content-range');
    const totalMatch = contentRange ? /\/(\d+)$/.exec(contentRange) : null;
    if (totalMatch) {
      const parsed = Number(totalMatch[1]);
      if (Number.isSafeInteger(parsed) && parsed > 0) detectedTotalSize = parsed;
    }
    const maxLen = endInclusive - start + 1;
    const raw = new Uint8Array(await res.arrayBuffer());
    return raw.length > maxLen ? raw.subarray(0, maxLen) : raw;
  };

  const head = await readRange(0, INITIAL_PROBE_BYTES - 1);
  if (!head || !head.length) return null;

  const result = await probeMediaBuffer(head, {
    totalSize: detectedTotalSize,
    readRange,
  });
  if (result) cacheSet(cacheKey, result);
  return result;
}
