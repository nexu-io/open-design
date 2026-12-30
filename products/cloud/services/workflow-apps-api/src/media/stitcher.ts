import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { canStreamCopyConcat } from '@open-design/workflow-apps-contracts';
import type { WorkflowObjectStorage } from '../storage/s3.ts';

const execFileAsync = promisify(execFile);

export interface StitchOutcome {
  readonly cleanStorageKey: string;
  readonly cleanBytes: number;
  readonly finalStorageKey: string;
  readonly finalBytes: number;
  readonly burnedSubtitles: boolean;
  readonly durationSec?: number;
}

export interface VideoStitchPort {
  stitch(input: {
    readonly workspaceId: string;
    readonly runId: string;
    readonly clips: readonly { index: number; buffer: Buffer }[];
    readonly srt: string;
  }): Promise<StitchOutcome>;
}

interface ClipMeta {
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  readonly hasAudio: boolean;
  readonly videoCodec?: string;
  readonly pixFmt?: string;
  readonly audioCodec?: string;
  readonly audioSampleRate?: string;
  readonly audioChannels?: number;
}

const PREFERRED_CJK_FONTS: readonly RegExp[] = [
  /^Noto Sans CJK SC$/i,
  /^Noto Sans CJK/i,
  /^PingFang SC$/i,
  /^Source Han Sans/i,
  /^Hiragino Sans GB$/i,
  /^WenQuanYi/i,
];

function cleanAssFontName(raw: string): string {
  return raw.replace(/[,':;\\[\]{}]/g, '').trim();
}

export function pickCjkFontFamily(fcListStdout: string): string | null {
  const candidates: string[] = [];
  const seen = new Set<string>();
  for (const line of fcListStdout.split(/\r?\n/)) {
    for (const part of line.split(',')) {
      const cleaned = cleanAssFontName(part);
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(cleaned);
    }
  }
  if (candidates.length === 0) return null;
  for (const pattern of PREFERRED_CJK_FONTS) {
    const found = candidates.find((c) => pattern.test(c));
    if (found) return found;
  }
  return candidates[0];
}

/**
 * Strictly allowlisted subprocess environment for FFmpeg/FFprobe/fc-list —
 * never leaks DATABASE_URL, AMR tokens, S3 credentials, or session tokens.
 */
export function buildSafeMediaEnv(workDir: string, sourceEnv: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const homeDir = path.join(workDir, 'home');
  const tmpDir = path.join(workDir, 'tmp');
  return {
    PATH: sourceEnv.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: homeDir,
    TMPDIR: tmpDir,
    XDG_CACHE_HOME: path.join(homeDir, '.cache'),
    XDG_CONFIG_HOME: path.join(homeDir, '.config'),
    LANG: sourceEnv.LANG || 'C.UTF-8',
    TZ: sourceEnv.TZ || 'UTC',
  };
}

function escapeFilterPath(p: string): string {
  return p.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

export function buildSubtitleBurnCommand(
  cleanPath: string,
  srtPath: string,
  finalPath: string,
  opts?: { fontName?: string; fontsDir?: string },
): string[] {
  const fontsDirClause = opts?.fontsDir ? `:fontsdir='${escapeFilterPath(opts.fontsDir)}'` : '';
  const safeFont = opts?.fontName ? cleanAssFontName(opts.fontName) : '';
  const fontPrefix = safeFont ? `FontName=${safeFont},` : '';
  return [
    '-y',
    '-protocol_whitelist',
    'file',
    '-i',
    cleanPath,
    '-vf',
    `subtitles='${escapeFilterPath(srtPath)}'${fontsDirClause}:force_style='${fontPrefix}FontSize=13,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=1.2,Shadow=0.5,Alignment=2,MarginL=16,MarginR=16,MarginV=32'`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'copy',
    '-movflags',
    '+faststart',
    finalPath,
  ];
}

function detectFontsDir(): string | undefined {
  if (existsSync('/app/fonts/noto')) return '/app/fonts/noto';
  if (existsSync('/app/fonts')) return '/app/fonts';
  return undefined;
}

async function detectInstalledCjkFont(env: Record<string, string>): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('fc-list', [':lang=zh', 'family'], {
      timeout: 3_000,
      maxBuffer: 512 * 1024,
      env,
    });
    return pickCjkFontFamily(stdout);
  } catch {
    // fail-open: fontconfig unavailable; caller decides whether to skip CJK burn-in.
    return null;
  }
}

async function probeClip(filePath: string, env: Record<string, string>): Promise<ClipMeta | null> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'error', '-protocol_whitelist', 'file', '-print_format', 'json', '-show_streams', '-show_format', filePath],
      { timeout: 15_000, maxBuffer: 4 * 1024 * 1024, env },
    );
    const parsed = JSON.parse(stdout) as {
      streams?: Array<Record<string, unknown>>;
      format?: { duration?: string };
    };
    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const video = streams.find((s) => s.codec_type === 'video');
    if (!video) return null;
    const audio = streams.find((s) => s.codec_type === 'audio');
    const rawW = Number(video.width ?? 720);
    const rawH = Number(video.height ?? 1280);
    const dur = Number(parsed.format?.duration ?? video.duration ?? 5);
    return {
      width: Math.max(2, Math.floor((Number.isFinite(rawW) && rawW > 0 ? rawW : 720) / 2) * 2),
      height: Math.max(2, Math.floor((Number.isFinite(rawH) && rawH > 0 ? rawH : 1280) / 2) * 2),
      durationSec: Number.isFinite(dur) && dur > 0 ? dur : 5,
      hasAudio: Boolean(audio),
      videoCodec: typeof video.codec_name === 'string' ? video.codec_name : undefined,
      pixFmt: typeof video.pix_fmt === 'string' ? video.pix_fmt : undefined,
      audioCodec: typeof audio?.codec_name === 'string' ? audio.codec_name : undefined,
      audioSampleRate: typeof audio?.sample_rate === 'string' ? audio.sample_rate : undefined,
      audioChannels: typeof audio?.channels === 'number' ? audio.channels : undefined,
    };
  } catch {
    // fail-open: caller handles unprobeable clip cleanly.
    return null;
  }
}

function buildNormalizeArgs(paths: readonly string[], metas: readonly ClipMeta[], cleanPath: string): string[] {
  const targetW = metas[0]?.width ?? 720;
  const targetH = metas[0]?.height ?? 1280;
  const anyAudio = metas.some((m) => m.hasAudio);
  const args: string[] = ['-y'];
  for (const p of paths) args.push('-protocol_whitelist', 'file', '-i', p);
  const filters: string[] = [];
  const refs: string[] = [];
  for (let i = 0; i < paths.length; i += 1) {
    const meta = metas[i];
    filters.push(
      `[${i}:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=24,format=yuv420p[v${i}]`,
    );
    if (anyAudio) {
      filters.push(
        meta.hasAudio
          ? `[${i}:a]aresample=44100:async=1,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`
          : `anullsrc=r=44100:cl=stereo:d=${meta.durationSec.toFixed(3)}[a${i}]`,
      );
      refs.push(`[v${i}][a${i}]`);
    } else {
      refs.push(`[v${i}]`);
    }
  }
  filters.push(
    anyAudio
      ? `${refs.join('')}concat=n=${paths.length}:v=1:a=1[vout][aout]`
      : `${refs.join('')}concat=n=${paths.length}:v=1:a=0[vout]`,
  );
  args.push('-filter_complex', filters.join(';'), '-map', '[vout]');
  if (anyAudio) args.push('-map', '[aout]');
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p');
  if (anyAudio) args.push('-c:a', 'aac', '-b:a', '128k');
  args.push('-movflags', '+faststart', cleanPath);
  return args;
}

export function createStandaloneStitcher(
  storage: WorkflowObjectStorage,
  options?: { readonly allowMockFallback?: boolean },
): VideoStitchPort {
  const allowMockFallback = options?.allowMockFallback === true;
  return {
    async stitch({ workspaceId, runId, clips, srt }) {
      const sorted = [...clips].sort((a, b) => a.index - b.index);
      if (sorted.length === 0) throw new Error('Cannot stitch video: no completed shot clips');
      const cleanKey = `workflow-apps/${workspaceId}/${runId}/clean.mp4`;
      const finalKey = `workflow-apps/${workspaceId}/${runId}/final.mp4`;

      const tempDir = await mkdtemp(path.join(os.tmpdir(), 'wf-apps-stitch-'));
      let cleanBuf: Buffer;
      let finalBuf: Buffer;
      let burnedSubtitles = false;
      let durationSec: number | undefined;

      try {
        await Promise.all([
          mkdir(path.join(tempDir, 'home'), { recursive: true }),
          mkdir(path.join(tempDir, 'tmp'), { recursive: true }),
        ]);
        const env = buildSafeMediaEnv(tempDir);
        const clipPaths: string[] = [];
        for (const clip of sorted) {
          const p = path.join(tempDir, `shot_${String(clip.index).padStart(2, '0')}.mp4`);
          await writeFile(p, clip.buffer);
          clipPaths.push(p);
        }
        const srtPath = path.join(tempDir, 'subtitles.srt');
        const cleanPath = path.join(tempDir, 'clean.mp4');
        const finalPath = path.join(tempDir, 'final.mp4');
        await writeFile(srtPath, srt, 'utf8');

        const metas: ClipMeta[] = [];
        for (let i = 0; i < clipPaths.length; i += 1) {
          const meta = await probeClip(clipPaths[i], env);
          if (!meta) {
            if (!allowMockFallback) {
              throw new Error(`Cannot stitch video: failed to probe media stream for shot ${sorted[i].index}`);
            }
            // Explicit mock-mode pass-through for stub MP4 bytes in offline tests
            cleanBuf = sorted[0].buffer;
            finalBuf = cleanBuf;
            await storage.putObject(cleanKey, cleanBuf, 'video/mp4');
            await storage.putObject(finalKey, finalBuf, 'video/mp4');
            return {
              cleanStorageKey: cleanKey,
              cleanBytes: cleanBuf.byteLength,
              finalStorageKey: finalKey,
              finalBytes: finalBuf.byteLength,
              burnedSubtitles: false,
            };
          }
          metas.push(meta);
        }

        if (clipPaths.length === 1) {
          await execFileAsync(
            'ffmpeg',
            ['-y', '-protocol_whitelist', 'file', '-i', clipPaths[0], '-c', 'copy', '-movflags', '+faststart', cleanPath],
            { timeout: 90_000, maxBuffer: 16 * 1024 * 1024, env },
          );
        } else {
          let copied = false;
          const expectedSec = metas.reduce((sum, m) => sum + m.durationSec, 0);
          if (canStreamCopyConcat(metas)) {
            const listPath = path.join(tempDir, 'concat.txt');
            await writeFile(
              listPath,
              `${clipPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n')}\n`,
              'utf8',
            );
            try {
              await execFileAsync(
                'ffmpeg',
                ['-y', '-protocol_whitelist', 'file', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', '-movflags', '+faststart', cleanPath],
                { timeout: 30_000, maxBuffer: 16 * 1024 * 1024, env },
              );
              const outMeta = await probeClip(cleanPath, env);
              copied = Boolean(outMeta && outMeta.durationSec >= expectedSec * 0.85);
            } catch {
              // fail-open: fall back to normalized re-encode concat.
              copied = false;
            }
          }
          if (!copied) {
            await execFileAsync('ffmpeg', buildNormalizeArgs(clipPaths, metas, cleanPath), {
              timeout: 180_000,
              maxBuffer: 16 * 1024 * 1024,
              env,
            });
          }
        }

        cleanBuf = await readFile(cleanPath);
        const stitchedMeta = await probeClip(cleanPath, env);
        if (stitchedMeta?.durationSec) durationSec = Math.round(stitchedMeta.durationSec);

        const hasNonAscii = /[^\x00-\x7f]/.test(srt);
        const cjkFont = srt.trim() && hasNonAscii ? await detectInstalledCjkFont(env) : null;
        const fontsDir = detectFontsDir();
        if (srt.trim() && (!hasNonAscii || Boolean(cjkFont))) {
          try {
            await execFileAsync(
              'ffmpeg',
              buildSubtitleBurnCommand(cleanPath, srtPath, finalPath, {
                ...(cjkFont ? { fontName: cjkFont } : {}),
                ...(fontsDir ? { fontsDir } : {}),
              }),
              { timeout: 180_000, maxBuffer: 16 * 1024 * 1024, env },
            );
            finalBuf = await readFile(finalPath);
            burnedSubtitles = true;
          } catch (subErr) {
            // fail-open: preserve clean stitched video if container ffmpeg lacks libass.
            console.warn('[workflow-apps-stitcher] subtitle burn failed, falling back to clean.mp4:', subErr);
            finalBuf = cleanBuf;
          }
        } else {
          finalBuf = cleanBuf;
        }
      } finally {
        await rm(tempDir, { recursive: true, force: true }).catch(() => {
          // fail-open: best-effort tmp directory cleanup.
        });
      }

      await storage.putObject(cleanKey, cleanBuf, 'video/mp4');
      await storage.putObject(finalKey, finalBuf, 'video/mp4');
      return {
        cleanStorageKey: cleanKey,
        cleanBytes: cleanBuf.byteLength,
        finalStorageKey: finalKey,
        finalBytes: finalBuf.byteLength,
        burnedSubtitles,
        ...(durationSec !== undefined ? { durationSec } : {}),
      };
    },
  };
}
