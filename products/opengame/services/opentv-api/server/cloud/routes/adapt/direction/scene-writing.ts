import { MAX_EPISODE_SEC } from '../../../../../../../packages/opentv-shared/adapt-timing.ts';
import { dialogueText, lineProblem, prepareSceneDialogue, speechUnits, type SceneLine } from '../../../../../../../packages/opentv-shared/scene-dialogue.ts';

// A generation segment may contain several camera setups and speaking turns.
export function sceneWritingDirection(maxSeconds: number, target?: number): string {
  const limit = Number.isFinite(maxSeconds) && maxSeconds > 0
    ? `每段最多 ${Math.min(maxSeconds, MAX_EPISODE_SEC)} 秒`
    : '每段按当前模型可拍时长安排';
  const runtime = target ? '全片合计恰好 ' + target + ' 秒' : '全片合计不超过 ' + MAX_EPISODE_SEC + ' 秒，讲完即收';
  return `真人整场拍摄。先推演一场完整的戏，再按表演需要决定生成几段、各拍多久。${limit}，${runtime}。换景要有动机。
按用户方向找到最值得演的矛盾和观众最后应感到的变化。从角色正在做的事切入，用阻力迫使他选择。让人看清触发行动、谁看见或听见了什么、因此怎样回应，最后让决定的后果落到画面上。删去不改变局面的支线。
先按角色走一遍，再沿摄影机的视线看一遍。核对人物掌握的信息、道具去向和动作后果，关键变化需让观众看见或听见。同场跨段保持演员面貌、服装、声线和空间方位。多人互动时写明谁向谁说话、谁把物品交给谁，切镜后保持对象一致。关键数字或文字影响因果时，用人物自然反应或对白传达其含义，避免仅靠道具小字交代反转。跟拍、转焦或切换机位要跟上表演。
比较合拍和独立拍。相互依赖的动作、交接或对话反应尽量连续拍。若遮挡会丢失关键信息、调度难兼顾或需要独立节奏，允许同场分拍。切点接住上一动作的速度、视线和持物状态，避免重演。
场景表只描述稳定的空间、光线和材质。每镜的 visualPrompt 都要独立写明当前机位可见的固定布景、光线和材质，续拍和反打也一样。开合、遮盖、交接等会变化的状态写进分镜，在切镜前明确道具最后的位置和状态，反打从这个结果接起。靠实物揭示真相时，留出看得清关键细节的近景，再切人物反应。
同段可有多句对白、多人轮流说话。按段内相对时间安排每句话的起止、说话人和同时发生的动作。可声音先行或用内心独白，区分画内与画外，只有正在当面说话的人对口型。
按角色口吻试排。让下一句接住对方刚说的话或刚做的事。台词只写说出口的话，表演括注移入动作，听筒、画外等声源放在说话人名后。
按真实语速和动作耗时核对整段，允许边说边做。能排下就保留原词、称呼、语气词、生活细节和触发行动的原因。太赶先调时间，仍说不完才删重复解释。保留关键选择和收束。让未看原片的观众也能理解变化。`;
}

// A new voice needs room to come in over the preceding reaction. Longer
// sentences are also more sensitive to model drift at the end of the take.
export function speechTail(lines: SceneLine[]) {
  const last = lines.at(-1);
  if (!last || speechUnits(last.text) < 8) return 0.4;
  const enters = lines.length > 1 && !lines.slice(0, -1).some(l => l.speakerName === last.speakerName);
  return enters ? 1 : 0.8;
}

export function speechLimit(line: SceneLine) {
  return 6 * (line.endSec - line.startSec) + 1;
}

// Timed exchanges have an actual speech window for every line. Use the same
// feasibility check in the writer and the director instead of estimating twice.
export function sceneDialogueProblem(lines: SceneLine[], durationSec: number) {
  const issue = lineProblem(lines, durationSec);
  if (issue) return issue;
  for (const [j, l] of lines.entries()) {
    if (speechUnits(l.text) > speechLimit(l)) {
      return `第${j + 1}句台词过长，请先给原句留足发声时间，必要时拆到相邻镜头，保留原意与口吻。`;
    }
  }
}

// Parentheses can also contain spoken asides, literal names and voice sources.
// Only move recognizable performance cues, never parts of the speaker label.
const delivery = /^(?:低声|轻声|小声|压低声音|哽咽|停顿|沉默|叹气|苦笑|笑着|冷笑|咬牙|抽泣|喘气|点头|摇头|皱眉|抬头|低头|转头|回头|转身|起身|撑起身|抬手|伸手|收回手)(?:说|问|道|一[下笑]|半秒|[一二两三四五\d]秒)?(?:$|[，,。])/u;
const gesture = /^(?:一把|轻轻|猛地|缓缓)?(?:按住|握住|抓住|推开|递出|拿起|放下|掏出|看向|盯着|把.{1,16}(?:放|塞|推|递|扔|举|藏|拉|摔|收))/u;
const voiceSource = /画外|旁白|独白|心声|听筒|电话里|电话中|扩音器|广播/u;

function spokenText(text: string, cues: string[]) {
  return text.replace(/（[^（）()\r\n]+）|\([^（）()\r\n]+\)/gu, part => {
    const cue = part.slice(1, -1).trim();
    if (voiceSource.test(cue) || !(delivery.test(cue) || gesture.test(cue))) return part;
    cues.push(cue);
    return '';
  }).trim();
}

type TimedScene = { lines: SceneLine[]; durationSec: number };
type StagedScene = TimedScene & { motionPrompt: string };

function withAction(prompt: string, line: SceneLine, cues: string[]) {
  const action = line.speakerName + cues.join('，');
  const timed = `${line.startSec}–${line.endSec}秒：${action}。`;
  if (prompt.includes(timed) || (!/\d\s*[-–—~～到至]/u.test(prompt) && prompt.includes(action))) return prompt;
  return prompt + '\n' + timed;
}

// The screenplay can carry cues absent from the timed lines. Attach these
// only to the matching turn in order. Silent rows have no speech clock.
export function cleanScreenplay(screenplay: string, shots: StagedScene[] = []): string {
  const timed = shots.flatMap(shot => shot.lines.map(line => ({ shot, line })));
  const spoken: string[] = [];
  for (const row of screenplay.split(/\r?\n/)) {
    if (!row.trim()) continue;
    const turn = /^([^:：]+)([:：])(.*)$/.exec(row);
    if (!turn) {
      spoken.push(row);
      continue;
    }
    const cues: string[] = [];
    const text = spokenText(turn[3], cues);
    if (cues.length && !text) continue;
    const match = timed[spoken.length];
    if (cues.length && match && match.line.speakerName === turn[1].trim() && match.line.text === text) {
      match.shot.motionPrompt = withAction(match.shot.motionPrompt, match.line, cues);
    }
    spoken.push(cues.length ? turn[1] + turn[2] + text : row);
  }
  return spoken.join('\n');
}

// A trial schedule is feedback for the existing repair turn only. Applying it
// blindly would move voices relative to actions, lip movements and reactions.
function timingFeedback(lines: SceneLine[], durationSec: number): string | undefined {
  if (!sceneDialogueProblem(lines, durationSec)) return;
  if (lines.some(line => /[\r\n]/.test(line.text + line.speakerName))) return;
  const trial = prepareSceneDialogue(dialogueText(lines), [], durationSec);
  if (!trial.ok) {
    return '原句按常规停顿试排仍偏紧。优先给对白更多时间或跨段承接，仍说不完才局部删重复解释，保留称呼、接话和行动原因。';
  }
  if (sceneDialogueProblem(trial.lines, durationSec)) return;
  const windows = trial.lines.map(line => line.startSec + '–' + line.endSec).join('、');
  return `原句可排入。按顺序试排参考（秒）${windows}。保留原词，调整发声时间与对应动作，可边说边做，短句不必拖满。`;
}

export function rehearseScene(shot: StagedScene) {
  let motionPrompt = shot.motionPrompt;
  const lines: SceneLine[] = [];
  for (const line of shot.lines) {
    const cues: string[] = [];
    const text = spokenText(line.text, cues);
    if (!cues.length || (!text && lineProblem([line], shot.durationSec))) {
      lines.push(line);
      continue;
    }
    motionPrompt = withAction(motionPrompt, line, cues);
    if (text) lines.push({ ...line, text });
  }
  return { lines, motionPrompt, feedback: timingFeedback(lines, shot.durationSec) };
}

export function rehearsalSummary(shots: TimedScene[]): string {
  const pacing = shots.flatMap(({ lines, durationSec }, i) => {
    if (!lines.length) return [];
    const units = lines.map(line => speechUnits(line.text));
    const rates = lines.map((line, j) => units[j] / (line.endSec - line.startSec));
    const peak = Math.max(...rates);
    const mean = units.reduce((sum, n) => sum + n, 0) / durationSec;
    return [`第${i + 1}段平均${mean.toFixed(1)}，最快第${rates.indexOf(peak) + 1}句${peak.toFixed(1)}`];
  });
  return pacing.length ? `试排（发音单位/秒）${pacing.join('。')}。语速上限不是目标。动作可与对白同时发生。` : '';
}

// Move a shared dialogue/action boundary together before requesting a rewrite.
// Keep silence, speakers and words intact. Reject unclear or conflicting
// clocks instead of applying trial timings to the audio track in isolation.
export function alignRehearsal(shot: StagedScene) {
  const { lines, durationSec, motionPrompt } = shot;
  if (lineProblem(lines, durationSec) || !sceneDialogueProblem(lines, durationSec)) return;
  const adjacent = alignAdjacent(shot);
  if (adjacent) return adjacent;
  const trial = prepareSceneDialogue(dialogueText(lines), [], durationSec);
  if (!trial.ok || trial.lines.length !== lines.length) return;
  const total = (list: SceneLine[]) => list.reduce((sum, l) => sum + (l.endSec - l.startSec), 0);
  const scale = total(lines) / total(trial.lines);
  const anchors = new Map<number, number>([[0, 0], [durationSec, durationSec]]);
  const adjusted: SceneLine[] = [];
  let shift = 0;
  for (const [i, old] of lines.entries()) {
    const next = trial.lines[i];
    if (old.text !== next.text || old.speakerName !== next.speakerName) return;
    const startSec = +(old.startSec + shift).toFixed(3);
    shift += (next.endSec - next.startSec) * scale - (old.endSec - old.startSec);
    const endSec = i === lines.length - 1 ? old.endSec : +(old.endSec + shift).toFixed(3);
    anchors.set(old.startSec, startSec);
    anchors.set(old.endSec, endSec);
    adjusted.push({ ...old, startSec, endSec });
  }
  if (sceneDialogueProblem(adjusted, durationSec)) return;
  return alignActions(motionPrompt, durationSec, adjusted, anchors);
}

// A small overrun can borrow time from an immediately adjacent reply.
// Move only an explicit shared action cut, never silence or an unrelated cue.
function alignAdjacent({ lines, motionPrompt, durationSec }: StagedScene) {
  for (let i = 1; i < lines.length; i++) {
    const left = lines[i - 1], right = lines[i];
    if (left.endSec !== right.startSec) continue;
    const a = speechUnits(left.text), b = speechUnits(right.text);
    if (!a || !b || (a <= speechLimit(left) && b <= speechLimit(right))) continue;
    const boundary = +(left.startSec + (right.endSec - left.startSec) * a / (a + b)).toFixed(3);
    if (Math.abs(boundary - left.endSec) > 0.4) continue;
    const adjusted = lines.slice();
    adjusted[i - 1] = { ...left, endSec: boundary };
    adjusted[i] = { ...right, startSec: boundary };
    if (sceneDialogueProblem(adjusted, durationSec)) continue;
    const result = alignActions(motionPrompt, durationSec, adjusted, new Map([[left.endSec, boundary]]), left.endSec);
    if (result) return result;
  }
}

function alignActions(motionPrompt: string, durationSec: number, adjusted: SceneLine[],
  anchors: Map<number, number>, sharedBoundary?: number) {
  // A full retime requires all action boundaries to be mapped. A local
  // edit leaves all other ranges fixed and rejects crossing a camera cut.
  const marker = /(?:^|(?<=[。！？；;\n]))\s*(?:第\s*)?(\d+(?:\.\d+)?)(\s*(?:秒|s)?\s*[-–—~～到至]\s*)(\d+(?:\.\d+)?)\s*(?:秒|s)(?=[：:，,\s])/gu;
  const ranges = [...motionPrompt.matchAll(marker)];
  if (!ranges.length || ranges[0].index !== 0 || /\d\s*(?:秒|s\b|[:：]\d|[-–—~～到至]\s*\d)/u.test(motionPrompt.replace(marker, ''))) return;
  if (sharedBoundary !== undefined && !ranges.some(([, a]) => Number(a) === sharedBoundary)) return;
  let cursor = 0;
  for (const [, a, , b] of ranges) {
    const start = Number(a), end = Number(b);
    if (sharedBoundary !== undefined) {
      if (!anchors.has(start)) anchors.set(start, start);
      if (!anchors.has(end)) anchors.set(end, end);
    }
    if (start !== cursor || end <= start || !anchors.has(end) || anchors.get(start)! >= anchors.get(end)!) return;
    cursor = end;
  }
  if (cursor !== durationSec) return;
  const motion = motionPrompt.replace(marker, (mark, a, sep, b) =>
    mark.replace(a + sep + b, anchors.get(Number(a)) + sep + anchors.get(Number(b))));
  return { lines: adjusted, motionPrompt: motion };
}
