import type { CanvasNodeData, EditorSubtitleItem } from '../../../../../packages/opentv-shared/types.ts';

const SRT_TIME_RE =
  /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/;

function parseSrtTimestampSec(h: string, m: string, s: string, ms: string): number {
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms.padEnd(3, '0')) / 1000;
}

function parseSrtToEditorCues(srt: string): EditorSubtitleItem[] {
  const blocks = srt.replace(/\r\n/g, '\n').trim().split(/\n{2,}/);
  const cues: EditorSubtitleItem[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i]!.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => SRT_TIME_RE.test(l));
    if (timeIdx < 0) continue;
    const match = SRT_TIME_RE.exec(lines[timeIdx]!);
    if (!match) continue;
    const startSec = parseSrtTimestampSec(match[1]!, match[2]!, match[3]!, match[4]!);
    const endSec = parseSrtTimestampSec(match[5]!, match[6]!, match[7]!, match[8]!);
    const text = lines.slice(timeIdx + 1).join('\n').trim();
    if (Number.isFinite(startSec) && Number.isFinite(endSec) && endSec > startSec && text) {
      cues.push({
        id: `sub-srt-${i + 1}`,
        startSec: Math.max(0, Number(startSec.toFixed(3))),
        endSec: Number(endSec.toFixed(3)),
        text,
      });
    }
  }
  return cues;
}

function parseClockOrNumberSec(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const hms = /^(\d{1,2}):(\d{2}):(\d{2})(?:[,.](\d{1,3}))?$/.exec(trimmed);
    if (hms) {
      return parseSrtTimestampSec(hms[1]!, hms[2]!, hms[3]!, hms[4] ?? '0');
    }
    const msMatch = /^(\d{1,2}):(\d{2})(?:[,.](\d{1,3}))?$/.exec(trimmed);
    if (msMatch) {
      return Number(msMatch[1]) * 60 + Number(msMatch[2]) + Number((msMatch[3] ?? '0').padEnd(3, '0')) / 1000;
    }
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  return undefined;
}

function normalizeSubtitleArray(raw: unknown): EditorSubtitleItem[] {
  if (!Array.isArray(raw)) return [];
  // Detect whether generic numeric `start`/`end` fields are in milliseconds (e.g. 1200..4500)
  // versus seconds (e.g. 0.2..3.5).
  let maxGenericEnd = 0;
  let hasFractionalGeneric = false;
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (rec.startSec !== undefined || rec.endSec !== undefined || rec.startMs !== undefined || rec.endMs !== undefined) {
      continue;
    }
    const rawEnd = typeof rec.end === 'number' ? rec.end : typeof rec.start === 'number' ? rec.start : undefined;
    if (rawEnd !== undefined && Number.isFinite(rawEnd)) {
      if (rawEnd > maxGenericEnd) maxGenericEnd = rawEnd;
      if (!Number.isInteger(rawEnd)) hasFractionalGeneric = true;
    }
  }
  const genericLooksLikeMs = !hasFractionalGeneric && maxGenericEnd > 600;

  const cues: EditorSubtitleItem[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const textCandidate = [rec.text, rec.line, rec.dialogue, rec.content, rec.caption].find(
      (v): v is string => typeof v === 'string' && v.trim().length > 0,
    );
    const text = textCandidate?.trim() ?? '';
    if (!text) continue;

    let startSec: number | undefined;
    let endSec: number | undefined;

    const explicitStartSec =
      parseClockOrNumberSec(rec.startSec)
      ?? parseClockOrNumberSec(rec.start_sec)
      ?? parseClockOrNumberSec(rec.startTime)
      ?? parseClockOrNumberSec(rec.start_time)
      ?? parseClockOrNumberSec(rec.from)
      ?? parseClockOrNumberSec(rec.inSec);
    const explicitEndSec =
      parseClockOrNumberSec(rec.endSec)
      ?? parseClockOrNumberSec(rec.end_sec)
      ?? parseClockOrNumberSec(rec.endTime)
      ?? parseClockOrNumberSec(rec.end_time)
      ?? parseClockOrNumberSec(rec.to)
      ?? parseClockOrNumberSec(rec.outSec);

    if (explicitStartSec !== undefined || explicitEndSec !== undefined) {
      startSec = explicitStartSec;
      endSec = explicitEndSec;
    } else if (rec.startMs !== undefined || rec.endMs !== undefined || rec.start_ms !== undefined || rec.end_ms !== undefined) {
      const sMs = parseClockOrNumberSec(rec.startMs ?? rec.start_ms);
      const eMs = parseClockOrNumberSec(rec.endMs ?? rec.end_ms);
      startSec = sMs !== undefined ? sMs / 1000 : undefined;
      endSec = eMs !== undefined ? eMs / 1000 : undefined;
    } else if (rec.start !== undefined || rec.end !== undefined) {
      const sVal = parseClockOrNumberSec(rec.start);
      const eVal = parseClockOrNumberSec(rec.end);
      const isClock = (typeof rec.start === 'string' && rec.start.includes(':')) || (typeof rec.end === 'string' && rec.end.includes(':'));
      const divisor = !isClock && genericLooksLikeMs ? 1000 : 1;
      startSec = sVal !== undefined ? sVal / divisor : undefined;
      endSec = eVal !== undefined ? eVal / divisor : undefined;
    }

    if (startSec !== undefined && endSec === undefined) {
      const dur = parseClockOrNumberSec(rec.durationSec ?? rec.duration_sec ?? rec.duration);
      if (dur !== undefined && dur > 0) {
        endSec = startSec + (dur > 600 && Number.isInteger(dur) ? dur / 1000 : dur);
      }
    }

    if (startSec === undefined || endSec === undefined || !Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) {
      continue;
    }
    cues.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `sub-node-${i + 1}`,
      startSec: Math.max(0, Number(startSec.toFixed(3))),
      endSec: Number(endSec.toFixed(3)),
      text,
      ...(typeof rec.speaker === 'string' && { speaker: rec.speaker.trim().slice(0, 64) }),
      ...(typeof rec.tag === 'string' && { tag: rec.tag.trim().slice(0, 64) }),
      ...(typeof rec.color === 'string' && { color: rec.color.trim().slice(0, 16) }),
    });
  }
  return cues;
}

/**
 * Extracts subtitle cues from an `editor` node regardless of whether they live in
 * `data.editorTimeline.subtitles`, top-level `data.subtitles` / `data.cues` (authored by
 * SuperAgent `canvas_author`), or raw `data.subtitlesSrt` / `data.srt` (OPEND-8699).
 */
export function extractNodeSubtitleCues(nodeData: Partial<CanvasNodeData> | Record<string, unknown> | undefined): EditorSubtitleItem[] {
  if (!nodeData || typeof nodeData !== 'object') return [];
  const rec = nodeData as Record<string, unknown>;
  const timeline = rec.editorTimeline && typeof rec.editorTimeline === 'object'
    ? (rec.editorTimeline as Record<string, unknown>)
    : undefined;
  for (const candidate of [
    timeline?.subtitles,
    timeline?.cues,
    rec.subtitles,
    rec.cues,
    rec.subtitleCues,
    rec.captions,
  ]) {
    const parsed = normalizeSubtitleArray(candidate);
    if (parsed.length > 0) return parsed;
  }
  for (const rawSrt of [rec.subtitlesSrt, rec.srt, rec.subtitleText, typeof rec.subtitles === 'string' ? rec.subtitles : undefined]) {
    if (typeof rawSrt === 'string' && rawSrt.trim()) {
      const parsed = parseSrtToEditorCues(rawSrt);
      if (parsed.length > 0) return parsed;
    }
  }
  return [];
}

export function countEditorSubtitles(nodeData: Partial<CanvasNodeData> | Record<string, unknown> | undefined): number {
  return extractNodeSubtitleCues(nodeData).length;
}
