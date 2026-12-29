import { templateCacheInputs } from '../projects/asset-paths.ts';
import { FileCache } from '../file-cache.ts';
import { spawnManaged as spawn, stopChild } from '../child-processes.ts';
import { mkdtemp, open, rm, stat, writeFile, type FileHandle } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  collectCanvasMediaRefs,
  formatMediaInputDiagnostics,
  mediaHealthKey,
  NodeValidationError,
  type ConsumedMediaRef,
  type MediaHealthMap,
  type MediaInputDiagnostic,
  type MediaInputInvalidReason,
  type MediaInputKind,
  type NodeValidationLocale,
} from '../../../../packages/opentv-shared/node-validation.ts';
import type { CanvasDocument, ProjectMetadata } from '../../../../packages/opentv-shared/types.ts';
import type { ProjectStore } from '../projects/store.ts';
import { remakeFormats, resolveMediaBinaries } from './ffmpeg.ts';
import { probeImageBufferDimensions, probeImageFileDimensions } from './image-dimensions.ts';

export const MAX_TEMPLATE_MEDIA_BYTES = 256 * 1024 * 1024;
const PROBE_TIMEOUT_MS = 10_000;
const DECODE_STALL_MS = 30_000;
const MAX_DECODE_MS = 10 * 60_000;
const MEDIA_WINDOW_BYTES = 64 * 1024;
const VALIDATION_CONCURRENCY = 4;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

const IMAGE_ONLY_FORMAT_RE =
  /\b(?:image2|gif|ico|webp|bmp|png|jpeg|mjpeg|tiff|svg|psd|dds|pcx|ppm|pgm|pbm|pam|xpm|xbm|qoi|jxl)\b|_pipe\b/i;
const IMAGE_MAJOR_BRAND_RE = /^(?:avif|avis|heic|heix|hevc|hevx|mif1|msf1|heif)$/i;
const AUDIO_MAJOR_BRAND_RE = /^(?:M4A|M4B|M4P|mp4a|3ga)$/i;
const ISO_FIRST_BOX_TYPES = new Set(['ftyp', 'moov', 'mdat', 'free', 'skip', 'wide', 'moof', 'styp', 'pnot', 'uuid']);
const OGG_VIDEO_BOS_PATTERNS: readonly (readonly number[])[] = [
  [0x80, 0x74, 0x68, 0x65, 0x6f, 0x72, 0x61], // \x80theora
  [0x42, 0x42, 0x43, 0x44], // BBCD
  [0x4f, 0x56, 0x50, 0x38, 0x30], // \x4fVP80
  [0x01, 0x76, 0x69, 0x64, 0x65, 0x6f, 0x00], // \x01video\x00
];
const OGG_AUDIO_BOS_PATTERNS: readonly (readonly number[])[] = [
  [0x01, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73], // \x01vorbis
  [0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], // OpusHead
  [0x7f, 0x46, 0x4c, 0x41, 0x43], // \x7fFLAC
  [0x53, 0x70, 0x65, 0x65, 0x78, 0x20, 0x20, 0x20], // Speex   
];
const EBML_SEGMENT_BYTES = [0x18, 0x53, 0x80, 0x67];
const EBML_VIDEO_TRACK_BYTES = [0x83, 0x81, 0x01];
// Note: omit `ogg` here because `.ogv` (Ogg Theora/VP8 video) reports `format_name: "ogg"` and is validated via primary video streams.
const AUDIO_ONLY_FORMAT_RE =
  /\b(?:mp3|wav|flac|aac|aiff|amr|au|caf|mka|opus|wma|adts|ac3|eac3|dts|m4a)\b/i;
const VIDEO_CONTAINER_FORMAT_RE =
  /\b(?:mov|mp4|matroska|webm|avi|mpegts|mpeg|flv|asf|rm|ogv|vob|mxf|nut|y4m|rawvideo|h264|hevc)\b/i;
const MISSING_DECODER_RE = /Unknown decoder|Decoder\s+.+\s+not found|No decoder found/i;

export interface MediaFileValidationResult {
  ok: boolean;
  kind: MediaInputKind;
  reason?: MediaInputInvalidReason;
  sizeBytes?: number;
  detail?: string;
}

export interface MediaInputCheckItem {
  absPath: string;
  kind: MediaInputKind;
  label?: string;
  relativePath?: string;
  forcedReason?: MediaInputInvalidReason;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
  sample_rate?: string;
  disposition?: {
    attached_pic?: number;
  };
}

interface FfprobeOutput {
  format?: {
    format_name?: string;
    duration?: string;
    tags?: Record<string, string | undefined>;
  };
  streams?: FfprobeStream[];
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (!(error instanceof Error)) return false;
  return error.name === 'AbortError' || (error as NodeJS.ErrnoException).code === 'ABORT_ERR';
}

function isImageFormat(formatName: string, majorBrand: string): boolean {
  if (IMAGE_ONLY_FORMAT_RE.test(formatName)) return true;
  if (/\b(?:mov|mp4|m4a|3gp|3g2|mj2)\b/i.test(formatName) && IMAGE_MAJOR_BRAND_RE.test(majorBrand.trim())) {
    return true;
  }
  return false;
}

function isAudioOnlyFormat(formatName: string): boolean {
  return AUDIO_ONLY_FORMAT_RE.test(formatName) && !VIDEO_CONTAINER_FORMAT_RE.test(formatName);
}

function runMediaCommand(
  binary: string,
  args: string[],
  timeoutMs: number,
  signal?: AbortSignal,
  stallMs?: number,
  streamStdout?: boolean,
): Promise<{ stdout: string; stderr: string; exitCode: number | null; stdoutBytes: number }> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stdoutStoredBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    let aborted = false;
    const terminateChild = () => { void stopChild(child); };

    const onTimeout = () => {
      timedOut = true;
      terminateChild();
    };
    const timer = setTimeout(onTimeout, timeoutMs);
    timer.unref?.();
    const stallTimer = stallMs ? setTimeout(onTimeout, stallMs) : undefined;

    const onAbort = () => {
      aborted = true;
      terminateChild();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const cleanup = () => {
      clearTimeout(timer);
      if (stallTimer) clearTimeout(stallTimer);
      signal?.removeEventListener('abort', onAbort);
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      stallTimer?.refresh();
      stdoutBytes += chunk.length;
      if (streamStdout || stdoutStoredBytes >= MAX_OUTPUT_BYTES) return;
      const slice = chunk.subarray(0, MAX_OUTPUT_BYTES - stdoutStoredBytes);
      stdoutChunks.push(slice);
      stdoutStoredBytes += slice.length;
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBytes >= MAX_OUTPUT_BYTES) return;
      const slice = chunk.subarray(0, MAX_OUTPUT_BYTES - stderrBytes);
      stderrChunks.push(slice);
      stderrBytes += slice.length;
    });

    child.once('error', (err) => {
      cleanup();
      reject(err);
    });

    child.once('close', (code) => {
      cleanup();
      if (aborted || signal?.aborted) {
        const abortErr = signal?.reason instanceof Error
          ? signal.reason
          : Object.assign(new Error('Media validation aborted'), { name: 'AbortError' });
        reject(abortErr);
        return;
      }
      if (timedOut) {
        reject(new Error(`Media validation command timed out after ${timeoutMs}ms`));
        return;
      }
      resolve({
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        exitCode: code,
        stdoutBytes,
      });
    });
  });
}

async function runFfprobe(
  ffprobe: string,
  filePath: string,
  signal?: AbortSignal,
  formats?: string,
): Promise<FfprobeOutput | null> {
  signal?.throwIfAborted();
  try {
    const res = await runMediaCommand(
      ffprobe,
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams',
        ...(formats ? ['-protocol_whitelist', 'file', '-format_whitelist', formats] : []), filePath],
      PROBE_TIMEOUT_MS,
      signal,
    );
    if (res.exitCode !== 0) return null;
    const parsed = JSON.parse(res.stdout) as FfprobeOutput;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (error) {
    if (isAbortError(error, signal)) throw error;
    return null;
  }
}

async function decodeWithFfmpeg(
  ffmpeg: string,
  filePath: string,
  kind: MediaInputKind,
  header: Buffer,
  signal?: AbortSignal,
): Promise<{ ok: boolean; missingDecoder?: boolean }> {
  signal?.throwIfAborted();
  const flacAudio = kind === 'audio' && hasValidFlacHeader(header, header.length);
  const args = flacAudio
    ? [
        '-v', 'level+warning', '-nostats', '-xerror', '-abort_on', 'empty_output_stream',
        '-err_detect', 'explode', '-threads', '2', '-filter_threads', '1', '-i', filePath,
        '-map', '0:a:0', '-af', 'pan=mono|c0=c0', '-f', 's16le', 'pipe:1',
      ]
    : [
        '-v', 'level+warning', '-nostats', '-progress', 'pipe:1', '-xerror', '-abort_on', 'empty_output_stream',
        '-err_detect', 'explode', '-threads', '2', '-filter_threads', '1', '-i', filePath,
        '-map', kind === 'audio' ? '0:a:0' : '0:V:0',
        ...(kind === 'video' ? ['-map', '0:a:0?'] : []),
        ...(kind === 'audio' ? ['-af', 'asettb=1/sr,asetpts=N'] : ['-enc_time_base:v', '1:1000000']),
        '-f', 'null', '-',
      ];
  try {
    const res = await runMediaCommand(ffmpeg, args, MAX_DECODE_MS, signal, DECODE_STALL_MS, flacAudio);
    if (res.exitCode === 0 && !/\[(?:error|fatal|panic)\]|filesize and duration do not match/i.test(res.stderr)) {
      if (flacAudio) {
        const streamInfo = header.readBigUInt64BE(18);
        const samples = Number(streamInfo & 0xfffffffffn);
        if (samples > 0 && res.stdoutBytes !== samples * 2) return { ok: false };
      }
      return { ok: true };
    }
    return { ok: false, missingDecoder: MISSING_DECODER_RE.test(res.stderr) };
  } catch (error) {
    if (isAbortError(error, signal)) throw error;
    return { ok: false };
  }
}

async function readMediaWindow(handle: FileHandle, size: number, position: number): Promise<Buffer> {
  const len = Math.min(size - position, MEDIA_WINDOW_BYTES);
  const buf = Buffer.allocUnsafe(len);
  let offset = 0;
  while (offset < len) {
    const { bytesRead } = await handle.read(buf, offset, len - offset, position + offset);
    if (bytesRead <= 0) break;
    offset += bytesRead;
  }
  return buf.subarray(0, offset);
}

function bufferIncludesBytes(buf: Buffer, needle: string | readonly number[]): boolean {
  const bytes = typeof needle === 'string' ? Buffer.from(needle, 'latin1') : Buffer.from(needle);
  return buf.indexOf(bytes) !== -1;
}

function matchesPatternAt(buf: Buffer, offset: number, pattern: readonly number[]): boolean {
  if (offset + pattern.length > buf.length) return false;
  for (let i = 0; i < pattern.length; i += 1) {
    if (buf[offset + i] !== pattern[i]) return false;
  }
  return true;
}

async function detectIsoBmffContainer(
  first: Buffer,
  totalSize: number,
  readAt: (position: number) => Promise<Buffer>,
  signal?: AbortSignal,
): Promise<MediaInputKind | null> {
  let window = first;
  let start = 0;
  const read = async (position: number) => {
    signal?.throwIfAborted();
    if (position < start || (position + 24 > start + window.length && start + window.length < totalSize)) {
      window = await readAt(position);
      start = position;
    }
    return window.subarray(position - start);
  };
  async function lastChunkFits(sampleTable: number, samplesPerChunk: number, chunkOffset: number): Promise<boolean> {
    if (!sampleTable || !samplesPerChunk || !chunkOffset) return true;
    const table = await read(sampleTable);
    const fixedSize = table.readUInt32BE(4);
    const count = table.readUInt32BE(8);
    if (samplesPerChunk > count || chunkOffset > totalSize) return false;
    if (fixedSize) return fixedSize * samplesPerChunk <= totalSize - chunkOffset;
    let remaining = totalSize - chunkOffset;
    for (let index = count - samplesPerChunk; index < count;) {
      const sizes = await read(sampleTable + 12 + index * 4);
      if (sizes.length < 4) return false;
      for (let offset = 0; offset + 4 <= sizes.length && index < count; offset += 4, index++) {
        remaining -= sizes.readUInt32BE(offset);
        if (remaining < 0) return false;
      }
    }
    return true;
  }
  let brand = '';
  const topLevel = new Set<string>();
  const hierarchy = ['moov', 'trak', 'mdia', 'minf', 'stbl'];
  async function scan(position: number, end: number, depth: number): Promise<boolean> {
    let chunkOffset = 0;
    let samplesPerChunk = 0;
    let sampleTable = 0;
    while (position < end) {
      const box = await read(position);
      if (end - position < 8 || box.length < 8) return false;
      const type = box.toString('latin1', 4, 8);
      const rawSize = box.readUInt32BE(0);
      const header = rawSize === 1 ? 16 : 8;
      if (box.length < header) return false;
      const size = rawSize === 1 ? Number(box.readBigUInt64BE(8)) : rawSize || end - position;
      if (!Number.isSafeInteger(size) || size < header || size > end - position) return false;
      const payload = position + header;
      position += size;
      if (depth === 0) {
        if (type === 'ftyp') {
          if (size < header + 8) return false;
          brand = box.toString('latin1', header, header + 4).trim();
        }
        if (size > header && ['moov', 'meta', 'mdat'].includes(type)) topLevel.add(type);
      }
      if (type === hierarchy[depth] && !await scan(payload, position, depth + 1)) return false;
      if (depth !== hierarchy.length) continue;
      if (type === 'stsz') {
        if (position - payload < 12) return false;
        const table = await read(payload);
        if (!table.readUInt32BE(4) && table.readUInt32BE(8) > (position - payload - 12) / 4) return false;
        sampleTable = payload;
      } else if (type === 'stco' || type === 'co64' || type === 'stsc') {
        const stride = type === 'stsc' ? 12 : type === 'co64' ? 8 : 4;
        if (position - payload < 8) return false;
        const count = box.readUInt32BE(header + 4);
        if (count === 0) continue;
        if (count > (position - payload - 8) / stride) return false;
        const last = await read(payload + 8 + (count - 1) * stride);
        if (type === 'stsc') samplesPerChunk = last.readUInt32BE(4);
        else chunkOffset = type === 'co64' ? Number(last.readBigUInt64BE(0)) : last.readUInt32BE(0);
      }
    }
    return lastChunkFits(sampleTable, samplesPerChunk, chunkOffset);
  }
  if (!await scan(0, totalSize, 0)) return null;
  if (IMAGE_MAJOR_BRAND_RE.test(brand)) return topLevel.has('meta') || topLevel.has('moov') ? 'image' : null;
  if (!topLevel.has('moov') || !topLevel.has('mdat')) return null;
  return AUDIO_MAJOR_BRAND_RE.test(brand) ? 'audio' : 'video';
}

async function hasCompleteJpeg(
  readAt: (position: number) => Promise<Buffer>,
  size: number,
  signal?: AbortSignal,
): Promise<boolean> {
  if (size < 4) return false;
  let cacheStart = -1;
  let cache: Buffer = Buffer.alloc(0);
  const load = async (position: number): Promise<Buffer> => {
    if (position >= cacheStart && position < cacheStart + cache.length) {
      return cache.subarray(position - cacheStart);
    }
    signal?.throwIfAborted();
    cacheStart = position;
    cache = await readAt(position);
    return cache;
  };
  const byteAt = async (position: number): Promise<number | undefined> => {
    if (position < 0 || position >= size) return undefined;
    const slice = await load(position);
    return slice.length > 0 ? slice[0] : undefined;
  };
  let jpegLs = false;
  const scanEntropy = async (start: number): Promise<number | undefined> => {
    let position = start;
    while (position < size) {
      const slice = await load(position);
      if (slice.length === 0) return undefined;
      const ff = slice.indexOf(0xff);
      if (ff < 0) {
        position += slice.length;
        continue;
      }
      const markerStart = position + ff;
      let after = markerStart + 1;
      while (true) {
        const next = await byteAt(after);
        if (next === undefined) return undefined;
        if (next !== 0xff) {
          const stuffed = jpegLs ? next < 0x80 : next === 0x00;
          if (stuffed || next === 0x01 || (next >= 0xd0 && next <= 0xd7)) {
            position = after + 1;
            break;
          }
          return markerStart;
        }
        after += 1;
      }
    }
    return undefined;
  };

  let position = 2;
  let sawSos = false;
  while (position < size) {
    if (await byteAt(position) !== 0xff) return false;
    let codePosition = position + 1;
    let code = await byteAt(codePosition);
    while (code === 0xff) {
      codePosition += 1;
      code = await byteAt(codePosition);
    }
    if (code === undefined || code === 0x00 || code === 0xd8) return false;
    position = codePosition + 1;
    if (code === 0xd9) return sawSos;
    if (code === 0x01 || (code >= 0xd0 && code <= 0xd7)) continue;
    const hi = await byteAt(position);
    const lo = await byteAt(position + 1);
    if (hi === undefined || lo === undefined) return false;
    const segmentLength = (hi << 8) | lo;
    if (segmentLength < 2 || position + segmentLength > size) return false;
    if (code === 0xf7) jpegLs = true;
    if (code === 0xda) {
      sawSos = true;
      position += segmentLength;
      const markerPosition = await scanEntropy(position);
      if (markerPosition === undefined) return false;
      position = markerPosition;
      continue;
    }
    position += segmentLength;
  }
  return false;
}

function completeOggPage(tail: Buffer): boolean {
  const last = tail.lastIndexOf('OggS');
  if (last < 0 || last + 27 > tail.length || !(tail[last + 5]! & 4)) return false;
  const payload = last + 27 + tail[last + 26]!;
  let end = payload;
  for (const length of tail.subarray(last + 27, payload)) end += length;
  return end === tail.length;
}

function truncatedEbmlSegment(header: Buffer, size: number): boolean {
  const readSize = (offset: number) => {
    const first = header[offset];
    if (!first) return undefined;
    const width = Math.clz32(first) - 23;
    if (offset + width > header.length) return undefined;
    let value = BigInt(first & (0xff >> width));
    for (const byte of header.subarray(offset + 1, offset + width)) value = value * 256n + BigInt(byte);
    return value === (1n << BigInt(width * 7)) - 1n ? undefined : { width, value };
  };
  const root = readSize(4);
  if (!root) return false;
  const segment = 4 + root.width + Number(root.value);
  if (!matchesPatternAt(header, segment, EBML_SEGMENT_BYTES)) return false;
  const length = readSize(segment + 4);
  return length !== undefined && length.value > BigInt(size - segment - 4 - length.width);
}

function truncatedMp3Tail(tail: Buffer): boolean {
  const rates = [44100, 48000, 32000];
  const mpeg1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const mpeg2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  for (let start = Math.max(0, tail.length - 8192); start < tail.length; start += 1) {
    let position = start;
    let frames = 0;
    while (isValidMpegFrameHeader(tail, position) && (tail[position + 1]! & 6) === 2) {
      const version = (tail[position + 1]! >> 3) & 3;
      const spec = tail[position + 2]!;
      const bitrate = (version === 3 ? mpeg1 : mpeg2)[spec >> 4];
      if (!bitrate) break;
      const rate = rates[(spec >> 2) & 3]! / (version === 3 ? 1 : version === 2 ? 2 : 4);
      position += Math.floor((version === 3 ? 144000 : 72000) * bitrate / rate) + ((spec >> 1) & 1);
      frames += 1;
    }
    if (frames >= 3) return position > tail.length;
  }
  return false;
}

function truncatedMp3(header: Buffer, size: number, tail: Buffer): boolean {
  if (!isValidMpegFrameHeader(header, 0) || (header[1]! & 6) !== 2) return false;
  const mpeg1 = (header[1]! & 24) === 24;
  const mono = (header[3]! & 192) === 192;
  const tag = 4 + (mpeg1 ? (mono ? 17 : 32) : (mono ? 9 : 17));
  if (tag + 8 > header.length || !['Info', 'Xing'].includes(header.toString('latin1', tag, tag + 4))) {
    return truncatedMp3Tail(tail);
  }
  const flags = header.readUInt32BE(tag + 4);
  const bytes = tag + 8 + (flags & 1 ? 4 : 0);
  return Boolean(flags & 2) && (bytes + 4 > header.length || header.readUInt32BE(bytes) > size);
}

async function inspectContainer(filePath: string, size: number, kind: MediaInputKind, signal?: AbortSignal) {
  const handle = await open(filePath, 'r');
  try {
    const readAt = (position: number) => readMediaWindow(handle, size, position);
    const header = await readAt(0);
    if (ISO_FIRST_BOX_TYPES.has(header.toString('latin1', 4, 8))) {
      const iso = await detectIsoBmffContainer(header, size, readAt, signal);
      return iso && { header, iso };
    }
    const magic = header.toString('latin1', 0, 4);
    if (magic === '\x1aE\xdf\xa3' && truncatedEbmlSegment(header, size)) return null;
    if (magic === 'RIFF' && header.length >= 12 && ['WAVE', 'WEBP'].includes(header.toString('latin1', 8, 12))) {
      const length = header.readUInt32LE(4);
      if (length !== 0xffffffff && length > size - 8) return null;
    }
    const jpeg = header[0] === 0xff && header[1] === 0xd8;
    const mp3 = magic.startsWith('ID3') || isValidMpegFrameHeader(header, 0);
    if (magic === 'OggS' || magic === '\x89PNG' || magic === 'GIF8' || jpeg || mp3) {
      const tail = size <= header.length ? header : await readAt(Math.max(0, size - MEDIA_WINDOW_BYTES));
      if (mp3) {
        const offset = magic.startsWith('ID3')
          ? 10 + header.subarray(6, 10).reduce((length, byte) => length * 128 + byte, 0)
          : 0;
        if (offset >= size) return null;
        const frame = offset + 52 <= header.length ? header.subarray(offset) : await readAt(offset);
        if (truncatedMp3(frame, size - offset, tail)) return null;
      }
      if (magic === 'OggS' && detectOggContainer(header, size) === kind && !completeOggPage(tail)) return null;
      if (magic === '\x89PNG' && !tail.includes('IEND\xaeB\x60\x82', 0, 'latin1')) return null;
      if (magic === 'GIF8' && tail.at(-1) !== 0x3b) return null;
      if (jpeg && !await hasCompleteJpeg(readAt, size, signal)) return null;
    }
    return { header, iso: undefined };
  } finally {
    await handle.close();
  }
}

function hasValidEbmlHeader(buf: Buffer, totalSize: number): boolean {
  if (totalSize < 32 || buf.length < 4) return false;
  if (!(buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3)) return false;
  return bufferIncludesBytes(buf, 'webm')
    || bufferIncludesBytes(buf, 'matroska')
    || bufferIncludesBytes(buf, EBML_SEGMENT_BYTES);
}

function detectOggContainer(
  buf: Buffer,
  totalSize: number,
): 'video' | 'audio' | 'corrupt' | undefined {
  if (buf.length < 4 || buf.subarray(0, 4).toString('latin1') !== 'OggS') return undefined;
  if (buf.length < 28 || buf[4] !== 0) return 'corrupt';
  const pageSegments = buf[26]!;
  const payloadOffset = 27 + pageSegments;
  if (totalSize <= payloadOffset + 7 || payloadOffset >= buf.length) return 'corrupt';
  if (OGG_VIDEO_BOS_PATTERNS.some((pattern) => matchesPatternAt(buf, payloadOffset, pattern))) return 'video';
  if (OGG_AUDIO_BOS_PATTERNS.some((pattern) => matchesPatternAt(buf, payloadOffset, pattern))) return 'audio';
  return 'corrupt';
}

function hasValidTiffHeader(buf: Buffer, totalSize: number): boolean {
  if (totalSize < 26 || buf.length < 8) return false;
  const order = buf.subarray(0, 2).toString('latin1');
  if (order !== 'II' && order !== 'MM') return false;
  const littleEndian = order === 'II';
  if ((littleEndian ? buf.readUInt16LE(2) : buf.readUInt16BE(2)) !== 42) return false;
  const ifdOffset = littleEndian ? buf.readUInt32LE(4) : buf.readUInt32BE(4);
  if (ifdOffset < 8 || ifdOffset + 2 > totalSize) return false;
  if (ifdOffset + 2 <= buf.length) {
    const entryCount = littleEndian ? buf.readUInt16LE(ifdOffset) : buf.readUInt16BE(ifdOffset);
    if (entryCount <= 0 || ifdOffset + 2 + entryCount * 12 > totalSize) return false;
  }
  return true;
}

function hasValidImageMagic(buf: Buffer, totalSize: number): boolean {
  return Boolean(probeImageBufferDimensions(buf)) || hasValidTiffHeader(buf, totalSize);
}

function hasValidAviHeader(buf: Buffer, totalSize: number): boolean {
  if (totalSize < 64 || buf.length < 16) return false;
  if (buf.subarray(0, 4).toString('latin1') !== 'RIFF' || buf.subarray(8, 12).toString('latin1') !== 'AVI ') return false;
  if (buf.readUInt32LE(4) < 24) return false;
  return bufferIncludesBytes(buf.subarray(12), 'LIST');
}

function hasValidFlvHeader(buf: Buffer, totalSize: number): boolean {
  if (buf.length < 9 || buf.subarray(0, 3).toString('latin1') !== 'FLV') return false;
  if (buf[3] !== 1 || (buf[4]! & 0x01) === 0) return false;
  const dataOffset = buf.readUInt32BE(5);
  if (dataOffset < 9) return false;
  return totalSize > dataOffset + 15;
}

function hasValidMpegTsHeader(buf: Buffer, totalSize: number): boolean {
  if (totalSize < 376 || buf.length < 189) return false;
  if (buf[0] !== 0x47 || buf[188] !== 0x47) return false;
  if (buf.length >= 377) return buf[376] === 0x47;
  return true;
}

function hasValidWavHeader(buf: Buffer, totalSize: number): boolean {
  if (totalSize < 44 || buf.length < 12) return false;
  if (buf.subarray(0, 4).toString('latin1') !== 'RIFF' || buf.subarray(8, 12).toString('latin1') !== 'WAVE') return false;
  if (buf.readUInt32LE(4) < 36) return false;
  let offset = 12;
  let foundFmt = false;
  let foundData = false;
  while (offset + 8 <= buf.length) {
    const id = buf.subarray(offset, offset + 4).toString('latin1');
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'fmt ') {
      if (size >= 16) foundFmt = true;
    } else if (id === 'data') {
      if (size > 0) foundData = true;
    }
    const advance = 8 + size + (size % 2);
    if (!Number.isFinite(advance) || advance < 8) break;
    offset += advance;
  }
  return foundFmt && foundData;
}

function hasValidAiffHeader(buf: Buffer, totalSize: number): boolean {
  if (totalSize < 46 || buf.length < 12) return false;
  if (buf.subarray(0, 4).toString('latin1') !== 'FORM') return false;
  const formType = buf.subarray(8, 12).toString('latin1');
  if (formType !== 'AIFF' && formType !== 'AIFC') return false;
  if (buf.readUInt32BE(4) < 38) return false;
  return bufferIncludesBytes(buf.subarray(12), 'COMM');
}

function hasValidFlacHeader(buf: Buffer, totalSize: number): boolean {
  if (totalSize < 42 || buf.length < 21) return false;
  if (buf.subarray(0, 4).toString('latin1') !== 'fLaC') return false;
  if ((buf[4]! & 0x7f) !== 0) return false;
  const blockLength = (buf[5]! << 16) | (buf[6]! << 8) | buf[7]!;
  if (blockLength !== 34) return false;
  const sampleRate = (buf[18]! << 12) | (buf[19]! << 4) | (buf[20]! >> 4);
  return sampleRate > 0;
}

function isValidMpegFrameHeader(buf: Buffer, offset: number): boolean {
  if (offset + 4 > buf.length) return false;
  const b0 = buf[offset]!;
  const b1 = buf[offset + 1]!;
  const b2 = buf[offset + 2]!;
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return false;
  const version = (b1 >> 3) & 0x03;
  const layer = (b1 >> 1) & 0x03;
  if (version === 0x01 || layer === 0x00) return false;
  const bitrateIdx = (b2 >> 4) & 0x0f;
  const sampleRateIdx = (b2 >> 2) & 0x03;
  return bitrateIdx !== 0x0f && sampleRateIdx !== 0x03;
}

function isValidAdtsFrameHeader(buf: Buffer, offset: number, totalSize: number): boolean {
  if (offset + 7 > buf.length) return false;
  const b0 = buf[offset]!;
  const b1 = buf[offset + 1]!;
  if (b0 !== 0xff || (b1 & 0xf0) !== 0xf0) return false;
  const layer = (b1 >> 1) & 0x03;
  if (layer !== 0x00) return false;
  const sampleRateIdx = (buf[offset + 2]! >> 2) & 0x0f;
  if (sampleRateIdx >= 13) return false;
  const frameLen =
    ((buf[offset + 3]! & 0x03) << 11) |
    (buf[offset + 4]! << 3) |
    ((buf[offset + 5]! & 0xe0) >> 5);
  return frameLen >= 7 && frameLen <= totalSize;
}

function isValidAudioFrameHeader(buf: Buffer, offset: number, totalSize: number): boolean {
  if (offset + 4 > buf.length) return false;
  if (buf[offset] !== 0xff || (buf[offset + 1]! & 0xe0) !== 0xe0) return false;
  const layer = (buf[offset + 1]! >> 1) & 0x03;
  if (layer === 0x00) return isValidAdtsFrameHeader(buf, offset, totalSize);
  return isValidMpegFrameHeader(buf, offset);
}

function hasValidId3Mp3Header(buf: Buffer, totalSize: number): boolean {
  if (buf.length < 10 || totalSize < 10) return false;
  if (buf.subarray(0, 3).toString('latin1') !== 'ID3') return false;
  if (buf[3]! > 4 || buf[4] !== 0) return false;
  for (let i = 6; i <= 9; i += 1) {
    if ((buf[i]! & 0x80) !== 0) return false;
  }
  const tagSize =
    ((buf[6]! & 0x7f) << 21) |
    ((buf[7]! & 0x7f) << 14) |
    ((buf[8]! & 0x7f) << 7) |
    (buf[9]! & 0x7f);
  if (totalSize < 10 + tagSize + 24) return false;
  const frameStart = 10 + tagSize;
  if (frameStart + 4 <= buf.length) {
    const scanLimit = Math.min(buf.length - 4, frameStart + 8);
    let foundFrame = false;
    for (let offset = frameStart; offset <= scanLimit; offset += 1) {
      if (isValidAudioFrameHeader(buf, offset, totalSize)) {
        foundFrame = true;
        break;
      }
    }
    if (!foundFrame) return false;
  }
  return true;
}

function hasValidAudioMagic(buf: Buffer, totalSize: number): boolean {
  if (totalSize < 16 || buf.length < 12) return false;
  if (hasValidWavHeader(buf, totalSize)) return true;
  if (hasValidAiffHeader(buf, totalSize)) return true;
  if (hasValidFlacHeader(buf, totalSize)) return true;
  if (detectOggContainer(buf, totalSize) === 'audio') return true;
  if (hasValidEbmlHeader(buf, totalSize) && !bufferIncludesBytes(buf, EBML_VIDEO_TRACK_BYTES)) return true;
  if (hasValidId3Mp3Header(buf, totalSize)) return true;
  if (buf[0] === 0xff && (buf[1]! & 0xe0) === 0xe0 && totalSize >= 32 && isValidAudioFrameHeader(buf, 0, totalSize)) return true;
  return false;
}

function validateFallbackBuffer(
  buf: Buffer,
  totalSize: number,
  kind: MediaInputKind,
  iso?: MediaInputKind,
): MediaFileValidationResult {
  if (totalSize === 0 || buf.length === 0) {
    return { ok: false, kind, reason: 'empty', sizeBytes: 0, detail: 'File is empty (0 bytes)' };
  }
  if (iso) {
    return iso === kind
      ? { ok: true, kind, sizeBytes: totalSize }
      : { ok: false, kind, reason: 'wrong_kind', sizeBytes: totalSize, detail: `Unexpected ${iso} container` };
  }
  if (kind === 'image') {
    if (hasValidImageMagic(buf, totalSize)) return { ok: true, kind, sizeBytes: totalSize };
    return { ok: false, kind, reason: 'corrupt', sizeBytes: totalSize, detail: 'Unrecognized or truncated image header' };
  }
  if (kind === 'video') {
    if (hasValidImageMagic(buf, totalSize)) {
      return { ok: false, kind, reason: 'wrong_kind', sizeBytes: totalSize, detail: 'File is a static image, not a video' };
    }
    const ogg = detectOggContainer(buf, totalSize);
    if (ogg === 'audio') {
      return { ok: false, kind, reason: 'wrong_kind', sizeBytes: totalSize, detail: 'File is audio-only Ogg, not a video' };
    }
    const hasVideoContainer =
      ogg === 'video' ||
      hasValidEbmlHeader(buf, totalSize) ||
      hasValidAviHeader(buf, totalSize) ||
      hasValidFlvHeader(buf, totalSize) ||
      hasValidMpegTsHeader(buf, totalSize);
    if (hasVideoContainer) return { ok: true, kind, sizeBytes: totalSize };
    return { ok: false, kind, reason: 'corrupt', sizeBytes: totalSize, detail: 'Unrecognized or truncated video container' };
  }
  if (hasValidImageMagic(buf, totalSize)) {
    return { ok: false, kind, reason: 'wrong_kind', sizeBytes: totalSize, detail: 'File is an image, not audio' };
  }
  const ogg = detectOggContainer(buf, totalSize);
  if (ogg === 'video') {
    return { ok: false, kind, reason: 'wrong_kind', sizeBytes: totalSize, detail: 'File is a video Ogg container, not audio' };
  }
  if (
    (hasValidEbmlHeader(buf, totalSize) && bufferIncludesBytes(buf, EBML_VIDEO_TRACK_BYTES)) ||
    hasValidAviHeader(buf, totalSize) ||
    hasValidFlvHeader(buf, totalSize) ||
    hasValidMpegTsHeader(buf, totalSize)
  ) {
    return { ok: false, kind, reason: 'wrong_kind', sizeBytes: totalSize, detail: 'File is a video container, not audio' };
  }
  if (hasValidAudioMagic(buf, totalSize)) return { ok: true, kind, sizeBytes: totalSize };
  return { ok: false, kind, reason: 'corrupt', sizeBytes: totalSize, detail: 'Unrecognized or truncated audio file' };
}

// Probe timeouts and temporary decoder failures must be retried on reopen.
const healthCache = new FileCache<MediaFileValidationResult>(1024, check => check.ok);

export async function validateMediaFile(
  absPath: string,
  kind: MediaInputKind,
  options: {
    signal?: AbortSignal;
    binaries?: { ffmpeg?: string | null; ffprobe?: string | null };
    cacheHealth?: boolean;
    templateMedia?: boolean;
  } = {},
): Promise<MediaFileValidationResult> {
  const { signal } = options;
  signal?.throwIfAborted();

  let info;
  try {
    info = await stat(absPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return { ok: false, kind, reason: 'missing', sizeBytes: 0, detail: 'File not found' };
    }
    return { ok: false, kind, reason: 'unreadable', detail: 'Cannot access file' };
  }

  if (!info.isFile()) {
    return { ok: false, kind, reason: 'unreadable', detail: 'Not a regular file' };
  }
  if (info.size === 0) {
    return { ok: false, kind, reason: 'empty', sizeBytes: 0, detail: 'File is empty (0 bytes)' };
  }

  signal?.throwIfAborted();
  if (options.templateMedia && info.size > MAX_TEMPLATE_MEDIA_BYTES) {
    return { ok: false, kind, reason: 'corrupt', detail: 'Invalid template media size' };
  }
  const formats = options.templateMedia ? remakeFormats[kind] : undefined;
  const inspect = () => inspectMediaFile(absPath, kind, info, signal, options.binaries, formats);
  // Execution preflight stays authoritative even after a transient decoder failure.
  return options.cacheHealth && !options.binaries
    ? healthCache.read(absPath, inspect, info, formats ?? kind)
    : inspect();
}

async function inspectMediaFile(
  absPath: string, kind: MediaInputKind, info: { size: number }, signal?: AbortSignal,
  binaries?: { ffmpeg?: string | null; ffprobe?: string | null },
  formats?: string,
): Promise<MediaFileValidationResult> {
  let container;
  try {
    container = await inspectContainer(absPath, info.size, kind, signal);
  } catch (error) {
    if (isAbortError(error, signal)) throw error;
    return { ok: false, kind, reason: 'unreadable', sizeBytes: info.size, detail: 'Cannot read media file' };
  }
  if (!container) {
    return { ok: false, kind, reason: 'corrupt', sizeBytes: info.size, detail: 'Invalid or truncated media container' };
  }

  const { ffmpeg, ffprobe } = binaries ?? await resolveMediaBinaries();

  // Cache hits also need validation. Reject manifests before any external
  // probe, then restrict probing to local, self-contained media before allowing decode.
  if (formats && (!ffprobe || (!container.iso && !validateFallbackBuffer(container.header, info.size, kind).ok))) {
    return { ok: false, kind, reason: 'corrupt', sizeBytes: info.size, detail: 'Invalid template media container' };
  }
  if (ffprobe) {
    const probed = await runFfprobe(ffprobe, absPath, signal, formats);
    if (!probed) {
      return { ok: false, kind, reason: 'corrupt', sizeBytes: info.size, detail: 'Failed to probe media container' };
    }

    const formatName = probed.format?.format_name ?? '';
    const majorBrand = probed.format?.tags?.major_brand ?? probed.format?.tags?.MAJOR_BRAND ?? '';
    const streams = probed.streams ?? [];
    const primaryVideoStreams = streams.filter(
      (s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1,
    );
    const audioStreams = streams.filter((s) => s.codec_type === 'audio' && s.codec_name && s.codec_name !== 'none');
    const imageFmt = isImageFormat(formatName, majorBrand);

    if (kind === 'image') {
      const validImageStream = primaryVideoStreams.find((s) => (s.width ?? 0) > 0 && (s.height ?? 0) > 0);
      if (!validImageStream) {
        return { ok: false, kind, reason: 'corrupt', sizeBytes: info.size, detail: 'Image has no decodable dimensions' };
      }
      if (!imageFmt) {
        return { ok: false, kind, reason: 'wrong_kind', sizeBytes: info.size, detail: `Unexpected image container: ${formatName}` };
      }
      if (ffmpeg) {
        const decoded = await decodeWithFfmpeg(ffmpeg, absPath, 'image', container.header, signal);
        if (!decoded.ok) {
          if (decoded.missingDecoder && (await probeImageFileDimensions(absPath))) {
            return { ok: true, kind, sizeBytes: info.size };
          }
          return { ok: false, kind, reason: 'corrupt', sizeBytes: info.size, detail: 'FFmpeg failed to decode image' };
        }
      }
      return { ok: true, kind, sizeBytes: info.size };
    }

    if (kind === 'video') {
      if (imageFmt || isAudioOnlyFormat(formatName)) {
        return { ok: false, kind, reason: 'wrong_kind', sizeBytes: info.size, detail: `Not a video container: ${formatName}` };
      }
      const validVideoStream = primaryVideoStreams.find((s) => (s.width ?? 0) > 0 && (s.height ?? 0) > 0);
      if (!validVideoStream) {
        return { ok: false, kind, reason: 'wrong_kind', sizeBytes: info.size, detail: 'No decodable video stream found' };
      }
      if (ffmpeg) {
        const decoded = await decodeWithFfmpeg(ffmpeg, absPath, 'video', container.header, signal);
        if (!decoded.ok) {
          return { ok: false, kind, reason: 'corrupt', sizeBytes: info.size, detail: 'FFmpeg failed to decode video frame' };
        }
      }
      return { ok: true, kind, sizeBytes: info.size };
    }

    // kind === 'audio'
    if (imageFmt || primaryVideoStreams.length > 0) {
      return { ok: false, kind, reason: 'wrong_kind', sizeBytes: info.size, detail: `Not an audio container: ${formatName}` };
    }
    if (audioStreams.length === 0) {
      return { ok: false, kind, reason: 'wrong_kind', sizeBytes: info.size, detail: 'No decodable audio stream found' };
    }
    if (ffmpeg) {
      const decoded = await decodeWithFfmpeg(ffmpeg, absPath, 'audio', container.header, signal);
      if (!decoded.ok) {
        return { ok: false, kind, reason: 'corrupt', sizeBytes: info.size, detail: 'FFmpeg failed to decode audio samples' };
      }
    }
    return { ok: true, kind, sizeBytes: info.size };
  }

  // Fallback when ffprobe is unavailable
  const headerCheck = validateFallbackBuffer(container.header, info.size, kind, container.iso);
  if (!headerCheck.ok) {
    // Camera/Photoshop JPEGs can place >64 KiB of EXIF/ICC APP segments before SOF; scan full file before rejecting.
    if (kind === 'image' && (await probeImageFileDimensions(absPath))) {
      // Valid raster dimensions confirmed; proceed to optional FFmpeg decode below.
    } else {
      return headerCheck;
    }
  }

  if (ffmpeg) {
    const decoded = await decodeWithFfmpeg(ffmpeg, absPath, kind, container.header, signal);
    if (!decoded.ok && !decoded.missingDecoder) {
      return { ok: false, kind, reason: 'corrupt', sizeBytes: info.size, detail: `FFmpeg failed to decode ${kind}` };
    }
  }
  return { ok: true, kind, sizeBytes: info.size };
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx;
      nextIdx += 1;
      await worker(items[idx]!);
    }
  });
  await Promise.all(runners);
}

export async function validateMediaInputs(
  items: readonly MediaInputCheckItem[],
  options: { signal?: AbortSignal; ignoreMissing?: boolean } = {},
): Promise<MediaInputDiagnostic[]> {
  const deduped: MediaInputCheckItem[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item.absPath && !item.forcedReason) continue;
    const key = `${item.kind}:${item.absPath}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }
  if (deduped.length === 0) return [];

  const results = Array.from<MediaInputDiagnostic | undefined>({ length: deduped.length });
  await runWithConcurrency(
    deduped.map((item, index) => ({ item, index })),
    VALIDATION_CONCURRENCY,
    async ({ item, index }) => {
      const fallbackName = path.basename(item.relativePath || item.absPath);
      if (item.forcedReason) {
        if (options.ignoreMissing && item.forcedReason === 'missing') return;
        results[index] = {
          relativePath: item.relativePath || fallbackName,
          kind: item.kind,
          name: item.label?.trim() || fallbackName,
          reason: item.forcedReason,
        };
        return;
      }
      const check = await validateMediaFile(item.absPath, item.kind, { signal: options.signal });
      if (check.ok) return;
      if (options.ignoreMissing && check.reason === 'missing') return;
      results[index] = {
        relativePath: item.relativePath || fallbackName,
        kind: item.kind,
        name: item.label?.trim() || fallbackName,
        reason: check.reason ?? 'corrupt',
        ...(check.sizeBytes !== undefined ? { sizeBytes: check.sizeBytes } : {}),
        ...(check.detail ? { detail: check.detail } : {}),
      };
    },
  );
  return results.filter((diag): diag is MediaInputDiagnostic => Boolean(diag));
}

export async function assertValidMediaInputs(
  items: readonly MediaInputCheckItem[],
  options: { signal?: AbortSignal; locale?: NodeValidationLocale; ignoreMissing?: boolean } = {},
): Promise<void> {
  const diagnostics = await validateMediaInputs(items, options);
  if (diagnostics.length === 0) return;
  const { code, message } = formatMediaInputDiagnostics(diagnostics, options.locale ?? 'zh-CN');
  throw new NodeValidationError(message, code);
}

async function validateMediaBuffer(
  buffer: Buffer,
  kind: MediaInputKind,
  label: string,
  options: { signal?: AbortSignal; locale?: NodeValidationLocale } = {},
): Promise<void> {
  if (buffer.length === 0) {
    const { code, message } = formatMediaInputDiagnostics(
      [{ relativePath: label, name: label, kind, reason: 'empty', sizeBytes: 0 }],
      options.locale ?? 'zh-CN',
    );
    throw new NodeValidationError(message, code);
  }

  const dir = await mkdtemp(path.join(os.tmpdir(), 'opentv-media-check-'));
  try {
    const ext = kind === 'image' ? '.bin' : kind === 'video' ? '.mp4' : '.audio';
    const tmpFile = path.join(dir, `input${ext}`);
    await writeFile(tmpFile, buffer);
    const check = await validateMediaFile(tmpFile, kind, { signal: options.signal });
    if (!check.ok) {
      const { code, message } = formatMediaInputDiagnostics(
        [{ relativePath: label, name: label, kind, reason: check.reason ?? 'corrupt', sizeBytes: buffer.length }],
        options.locale ?? 'zh-CN',
      );
      throw new NodeValidationError(message, code);
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function validateProviderMediaInput(
  input: string | Buffer,
  kind: MediaInputKind,
  options: { signal?: AbortSignal; locale?: NodeValidationLocale; label?: string } = {},
): Promise<void> {
  if (Buffer.isBuffer(input)) {
    const fallbackLabel = options.label?.trim() || (kind === 'image' ? 'image' : kind === 'video' ? 'video' : 'audio');
    await validateMediaBuffer(input, kind, fallbackLabel, options);
    return;
  }

  const trimmed = input.trim();
  if (!trimmed) {
    const fallbackLabel = options.label?.trim() || kind;
    const { code, message } = formatMediaInputDiagnostics(
      [{ relativePath: fallbackLabel, name: fallbackLabel, kind, reason: 'empty', sizeBytes: 0 }],
      options.locale ?? 'zh-CN',
    );
    throw new NodeValidationError(message, code);
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return;
  }
  const dataMatch = /^data:([^;,]+)?(;base64)?,(.*)$/is.exec(trimmed);
  if (dataMatch) {
    const payload = dataMatch[3] ?? '';
    const isBase64 = Boolean(dataMatch[2]);
    let decoded: Buffer;
    try {
      decoded = isBase64 ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload), 'utf8');
    } catch {
      const fallbackLabel = options.label?.trim() || kind;
      const { code, message } = formatMediaInputDiagnostics(
        [{ relativePath: fallbackLabel, name: fallbackLabel, kind, reason: 'corrupt' }],
        options.locale ?? 'zh-CN',
      );
      throw new NodeValidationError(message, code);
    }
    const fallbackLabel = options.label?.trim() || kind;
    await validateMediaBuffer(decoded, kind, fallbackLabel, options);
    return;
  }

  const baseName = options.label?.trim() || path.basename(trimmed);
  await assertValidMediaInputs(
    [{ absPath: trimmed, kind, label: baseName, relativePath: baseName }],
    { signal: options.signal, locale: options.locale },
  );
}

export async function inspectCanvasMediaHealth(
  store: ProjectStore,
  project: ProjectMetadata,
  canvas: CanvasDocument,
  options: {
    signal?: AbortSignal;
    assets?: readonly ConsumedMediaRef[];
  } = {},
): Promise<MediaHealthMap> {
  const { refs: templateRefs, remotePaths } = templateCacheInputs(canvas);
  const refs = options.assets ?? [...collectCanvasMediaRefs(canvas, project.entities), ...templateRefs];
  if (!refs.length) return {};
  const deduped = new Map<string, ConsumedMediaRef>();
  for (const ref of refs) {
    if (!ref.relativePath?.trim()) continue;
    const key = mediaHealthKey(ref.kind, ref.relativePath);
    if (!deduped.has(key)) deduped.set(key, ref);
  }

  const health: Record<string, MediaInputDiagnostic> = {};
  await runWithConcurrency([...deduped], VALIDATION_CONCURRENCY, async ([key, ref]) => {
    const cachePath = remotePaths.get(key);
    if (cachePath === null) return;
    const { kind, relativePath } = ref;
    const name = ref.label || path.basename(relativePath);
    let absPath: string;
    try {
      absPath = await store.resolveAssetAbsolutePath(project.id, cachePath ?? ref.relativePath);
    } catch {
      health[key] = { kind, relativePath, name, reason: 'unreadable' };
      return;
    }
    const { ok, reason = 'corrupt', ...details } = await validateMediaFile(absPath, kind, {
      signal: options.signal, cacheHealth: true, templateMedia: Boolean(cachePath),
    });
    if (!ok && !(cachePath && reason === 'missing')) health[key] = { ...details, relativePath, name, reason };
  });

  return health;
}
