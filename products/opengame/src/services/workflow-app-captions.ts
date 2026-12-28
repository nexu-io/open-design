// With libass at size 13, eleven full-width characters leave room for the
// outline and player controls on both 720p and 1080p portrait frames.
const ROW_WIDTH = 11;
const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' });
const words = new Intl.Segmenter('zh', { granularity: 'word' });

function displayWidth(char: string): number {
  if (/\s/u.test(char)) return 0.35;
  if (/[MWmw@]/.test(char)) return 1;
  if (/[A-Z]/.test(char)) return 0.8;
  return /^[\x21-\x7e]$/.test(char) ? 0.62 : 1;
}

function captionRows(text: string, keywords: readonly string[]) {
  const chars = Array.from(graphemes.segment(text), ({ segment, index }) => ({
    segment, index, width: displayWidth(segment),
  }));
  const boundaries = new Set(Array.from(words.segment(text), (word) => word.index));
  const protectedCuts = new Set<number>();
  function protect(start: number, length: number) {
    for (let i = 1; i < length; i++) protectedCuts.add(start + i);
  }
  for (const word of keywords) {
    if (!word) continue;
    for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + word.length)) protect(i, word.length);
  }
  for (const match of text.matchAll(/[$€£¥￥]?\p{N}+(?:[.,]\p{N}+)*(?:块\p{N}+|元|块|折|斤|克|%|％)?/gu)) {
    protect(match.index, match[0].length);
  }

  // Minimize the cost over the whole line, so a short tail can borrow words
  // from the preceding row. A very long unbreakable word can still wrap.
  const cost = new Float64Array(chars.length + 1).fill(Infinity);
  const next = new Uint32Array(chars.length);
  cost[chars.length] = 0;
  for (let i = chars.length - 1; i >= 0; i--) {
    let width = 0;
    for (let j = i; j < chars.length; j++) {
      width += chars[j].width;
      if (width > ROW_WIDTH) break;
      const after = chars[j + 1];
      let penalty = 5 + (ROW_WIDTH - width) ** 2 / 8;
      if (after) {
        if (protectedCuts.has(after.index)) penalty += 200;
        if (!boundaries.has(after.index)) penalty += 16;
        if (/^[，。！？、；：,.!?;:）”’)]$/u.test(after.segment)) penalty += 30;
        if (/^[的了吧吗啊呢呀哦]$/u.test(after.segment)) penalty += 6;
        if (/^[，。！？、；,.!?;]$/u.test(chars[j].segment)) penalty -= 4;
      }
      if (penalty + cost[j + 1] < cost[i]) {
        cost[i] = penalty + cost[j + 1];
        next[i] = j + 1;
      }
    }
  }
  const rows: string[] = [];
  for (let i = 0; i < chars.length; i = next[i]) {
    const row = text.slice(chars[i].index, chars[next[i]]?.index).trim();
    if (row) rows.push(row);
  }
  return rows;
}

export function timedCaptionCues(text: string, from: number, to: number, keywords: readonly string[]) {
  const rows = captionRows(text.trim().replace(/\s+/gu, ' '), keywords);
  const span = to - from;
  // Pair fast cues rather than flashing a new caption every few frames.
  const perCue = span < rows.length * 1.2 ? 2 : 1;
  const cues: { phrase: string; weight: number }[] = [];
  for (let i = 0; i < rows.length; i += perCue) {
    const phrase = rows.slice(i, i + perCue).join('\n');
    const weight = Array.from(phrase).reduce((sum, char) => sum + displayWidth(char), 0);
    cues.push({ phrase, weight });
  }
  const total = cues.reduce((sum, cue) => sum + cue.weight, 0);
  let start = from;
  let elapsed = 0;
  return cues.map(({ phrase, weight }, i) => {
    elapsed += weight;
    const end = i === cues.length - 1 ? to : from + elapsed / total * span;
    const cue = { start, end, phrase };
    start = end;
    return cue;
  });
}
