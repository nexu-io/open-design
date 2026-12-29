const sectionHeader = /^全段第\d+–\d+秒（以下动作从本小节0秒算起）：/mu;
const actionCue = /(?:^|(?<=[。！？；;.!?\n]))\s*(?:第\s*)?\d+(?:\.\d+)?(?:\s*(?:秒|s))?\s*[-–—~～到至]\s*\d+(?:\.\d+)?\s*(?:秒|s)\s*[：:，,]/giu;

// A reaction can span several beats after the action that established a prop or position.
// Keep the end of the last sub-shot in order, without its old clock or camera setup.
function endingContext(motion = '', spoken: string[] = []) {
  const limit = 180;
  let last = motion.split(sectionHeader).at(-1) ?? '';
  // Some writers echo the line in the action. Do not give the new take two scripts to speak.
  for (const line of spoken) {
    const text = line.trim();
    if (!text) continue;
    for (const [left, right] of [['“', '”'], ['「', '」'], ['"', '"']]) {
      last = last.replaceAll(left + text + right, '上一句台词');
    }
  }
  const timed = last.split(actionCue);
  const beats = timed.length > 1 ? timed.slice(1) : last.split(/[。\n]|(?<=[.!?])\s+/u);
  const recent = beats.map(b => b.trim().replace(/[。.]$/u, '')).filter(Boolean).slice(-4);
  // Drop complete earlier beats before truncating an oversized last cue.
  while (recent.length > 1 && recent.join('。').length > limit) recent.shift();
  const tail = recent.join('。').replace(/(?:第\s*)?\d{1,3}(?:\.\d+)?秒(?:起|时)(?=开口|发话|说话|接话|发言)/gu, '');
  return [...tail].slice(-limit).join('');
}

// Keep the time slot and the rest of the script intact. Only resolve an
// exact duplicate at the cut, never guess at overlapping prose or a reset.
function continueMotion(tail: string, motion: string) {
  // Grouped shots restart the action clock in each section. Never consume a
  // cue from the next section as evidence of a second beat in this one.
  const header = sectionHeader.exec(motion);
  const offset = header?.index === 0 ? header[0].length : 0;
  const body = motion.slice(offset);
  const opening = body.slice(0, sectionHeader.exec(body)?.index);
  const [first, second] = opening.matchAll(actionCue);
  if (!first || first.index !== 0 || !second || !/^\s*(?:第\s*)?0(?:\.0+)?(?![\d.])/.test(first[0])) return motion;
  const cue = opening.slice(first[0].length, second.index).trim().replace(/[。.]$/u, '');
  if (!cue || (tail !== cue && !tail.endsWith('。' + cue)) || /再次|又一次|重新|重复|\bagain\b/iu.test(cue)) return motion;
  return motion.slice(0, offset) + first[0] + '承接上一动作的落点，顺着余势进入下一拍，不再从头演一遍。' + body.slice(second.index);
}

interface MotionSection {
  sceneId?: string;
  timeJump?: boolean;
  handoff?: 'continue' | 'reverse' | 'reset';
  lines?: { text: string }[];
  motionPrompt?: string;
}

export function sameMoment(prev: MotionSection | undefined, next: MotionSection) {
  return !!prev && !!next.sceneId && next.sceneId === prev.sceneId && !next.timeJump &&
    (next.handoff === 'continue' || next.handoff === 'reverse');
}

// Apply the same boundary rule whether the two shots share a render or not.
export function motionAtCut(prev: MotionSection | undefined, next: MotionSection) {
  if (!prev || !sameMoment(prev, next)) return;
  const tail = endingContext(prev.motionPrompt, prev.lines?.map(line => line.text));
  return { tail, motion: tail && next.motionPrompt ? continueMotion(tail, next.motionPrompt) : next.motionPrompt };
}
