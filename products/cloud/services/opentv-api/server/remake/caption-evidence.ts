import { runCommand as run } from '../child-processes.ts';
import { readdir } from 'node:fs/promises';
import path from 'node:path';


// Native macOS Vision, with no app automation or shell interpolation. Only
// local, generated JPEG paths are arguments. Keep script source constant.
const READ_CAPTIONS = `
ObjC.import('Vision')
ObjC.import('Foundation')
function run(files) {
  const request = $.VNRecognizeTextRequest.alloc.init
  request.recognitionLevel = 0
  request.recognitionLanguages = $(['zh-Hans', 'en-US'])
  request.usesLanguageCorrection = false
  request.minimumTextHeight = 0.07
  return JSON.stringify(files.map(function(file) {
    const url = $.NSURL.fileURLWithPath(file)
    const handler = $.VNImageRequestHandler.alloc.initWithURLOptions(url, $({}))
    const lines = []
    if (handler.performRequestsError($([request]), null)) {
      const results = request.results
      for (let i = 0; i < results.count; i++) {
        const top = results.objectAtIndex(i).topCandidates(1)
        if (top.count) lines.push(ObjC.unwrap(top.firstObject.string))
      }
    }
    return lines
  }))
}
`;

export function groupCaptions(rows: string[][], ends: number[], step = 1) {
  const groups: [number, string][][] = ends.map(() => []);
  let previous = '';
  for (const [second, lines] of rows.entries()) {
    const time = Math.round((second + 0.5) * step * 10) / 10;
    const group = groups[ends.findIndex((end) => time < end)];
    // Prefer the Chinese line in bilingual subtitles. Drop repeated lines,
    // isolated numbers, and unbounded text from signs or rolling credits.
    const line = lines.find((s) => /\p{Script=Han}/u.test(s) && !/[ぁ-ヿ]/.test(s)) ?? lines[0] ?? '';
    const text = line.trim().slice(0, 90);
    const key = text.replace(/[^\p{L}]/gu, '').toLowerCase();
    if (group && key.length >= 2 && key !== previous && group.length < 16) group.push([time, text]);
    previous = key;
  }
  return groups;
}

export async function readScreenCaptions(ffmpeg: string, video: string, tmp: string, ends: number[], step = 1, start = 0) {
  if (process.platform !== 'darwin' || !ends.length) return [];
  try {
    await run(
      ffmpeg,
      [
        '-nostdin',
        '-y',
        '-loglevel',
        'error',
        '-ss', String(start),
        '-t',
        String(ends.at(-1)),
        '-i',
        video,
        '-an',
        '-sn',
        '-vf',
        'fps=' + (1 / step) + ',scale=1080:1080:force_original_aspect_ratio=decrease,crop=iw:ih*0.31:0:ih*0.66',
        '-q:v',
        '2',
        path.join(tmp, 'caption-%04d.jpg'),
      ],
      { timeout: 180000 },
    );
    const files = (await readdir(tmp))
      .filter((f) => /^caption-\d{4}\.jpg$/.test(f))
      .sort()
      .map((f) => path.join(tmp, f));
    if (!files.length) return [];
    const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', READ_CAPTIONS, ...files], {
      timeout: 45000,
      maxBuffer: 1024 * 1024,
    });
    return groupCaptions(JSON.parse(stdout), ends, step);
  } catch {
    // Vision may be unavailable on older hosts. Do not discard visual evidence.
    return [];
  }
}
