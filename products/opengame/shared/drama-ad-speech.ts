export type SpeechUnit = { turn: number; speaker: string; text: string; offscreen?: true; seconds: number; adSeconds: number };

const SYLLABLE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const PRICE = /[$€£¥￥]?\p{N}+(?:[.,]\p{N}+)*(?:元|块|折|%)?/u;
const WORD = '(?:(?!' + SYLLABLE.source + ')[\\p{L}\\p{M}\\p{N}])+';
const SPEECH_UNIT = new RegExp('(' + SYLLABLE.source + ')|(' + PRICE.source + ')|' + WORD, 'gu');

// Keep quantities and their spoken units together across clip boundaries.
// The original PRICE pattern remains in use for persisted legacy plans.
const QUANTITY = /[$€£¥￥]?\p{N}+(?:[.,]\p{N}+)*(?:块\d{1,2}(?!\d)|块钱|元购|[块元克斤两折倍个袋盒瓶口件箱份岁天年秒分%％])?/u;
const NATURAL_UNIT = new RegExp('(' + SYLLABLE.source + ')|(' + QUANTITY.source +
  ')|' + WORD + "(?:['’]" + WORD + ')*', 'gu');

function numberSeconds(token: string, cjk: boolean): number {
  const [price, cents] = token.split(/块/u);
  const [whole, decimal] = price.replace(/[^\d.]/gu, '').split('.');
  if (!whole) return token.length / 4.2;
  if (!cjk) {
    const quantity = whole.length < 3 ? 1 : Math.min(whole.length, 6);
    const currency = /[$€£¥￥%]/u.test(token) ? 1 : 0;
    return (quantity + currency + (decimal ? 1 + decimal.length : 0)) / 2.4;
  }
  // Chinese integers add spoken place values (tens, hundreds, ...). Count a
  // run of interior zeroes once and keep the original spelling for captions.
  const integer = whole.length > 5 || whole.startsWith('0') ? whole.length
    : whole.replace(/0+$/u, '').replace(/0+/gu, '0').length +
      whole.slice(0, -1).replace(/0/gu, '').length - (/^1\d$/u.test(whole) ? 1 : 0);
  const unit = /[%％]$/u.test(token) ? 3
    : token.match(/\p{Script=Han}/gu)?.length ?? Number(/[¥￥$€£]/u.test(token));
  const fraction = cents && /^\d+$/u.test(cents) ? cents.length : 0;
  return (integer + unit + (decimal ? decimal.length + 1 : 0) + fraction) / 4.2;
}

export function pauseSeconds(text: string): number {
  if (/[。！？.!?…][”’")）]*\s*$/u.test(text)) return 0.12;
  return /[、，；,:;：][”’")）]*\s*$/u.test(text) ? 0.06 : 0;
}

// Keep whitespace and punctuation attached to the preceding word so joining the
// fragments of a split turn reproduces the exact original text.
export function speechUnits(turn: number, speaker: string, text: string, smart: boolean): SpeechUnit[] {
  const words = [...text.matchAll(smart ? NATURAL_UNIT : SPEECH_UNIT)];
  const cjk = SYLLABLE.test(text);
  return words.map((word, i) => {
    const part = text.slice(i === 0 ? 0 : word.index, words[i + 1]?.index);
    const spoken = word[2]
      ? smart ? numberSeconds(word[2], cjk) : word[2].length / 4.2
      : word[1] ? 1 / 4.2 : 1 / 2.4;
    // Keep the existing weights for fixed and saved timelines. At 5.6 spoken
    // syllables/s, brief punctuation and speaker changes average about 5.2/s.
    const pause = smart ? pauseSeconds(part) : 0;
    const scale = word[1] || (word[2] && cjk) ? 4.2 / 5.6 : 2.4 / 2.8;
    return { turn, speaker, text: part, seconds: spoken + pause, adSeconds: spoken * scale + pause };
  });
}
