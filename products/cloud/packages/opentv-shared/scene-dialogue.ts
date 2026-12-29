export type SceneLine = { speakerName: string; text: string; startSec: number; endSec: number };

export function dialogueText(lines: SceneLine[]) {
  return lines.map(l => l.speakerName + '：' + l.text).join('\n');
}

// Validate before the draft is committed or a project/paid job is created.
export function lineProblem(lines: SceneLine[], seconds: number): string | undefined {
  let last = 0;
  for (const [i, line] of lines.entries()) {
    if (!line.speakerName.trim() || !line.text.trim() || /[\r\n]/.test(line.speakerName + line.text)) {
      return '第 ' + (i + 1) + ' 句缺少说话人、台词或包含换行。';
    }
    if (!Number.isFinite(line.startSec) || !Number.isFinite(line.endSec) || line.startSec < last ||
        line.endSec > seconds || line.endSec - line.startSec < 0.35) {
      return '第 ' + (i + 1) + ' 句时间超出拍摄范围或与前句重叠。';
    }
    last = line.endSec;
  }
}

export function speechUnits(text: string) {
  return (text.match(/[a-z]+(?:['’][a-z]+)*/gi)?.length ?? 0) * 1.6 +
    (text.replace(/[a-z]+/gi, '').match(/[\p{L}\p{N}]/gu)?.length ?? 0);
}

// Drafts saved before structured timing used a deterministic header for
// each sub-shot. Only accept a complete, gapless sequence of those headers.
export function dialogueSections(shot: { joinedDurations?: number[]; motionPrompt?: string; durationSec?: number }) {
  if (shot.joinedDurations) return shot.joinedDurations;
  if (!shot.motionPrompt?.startsWith('全段第0–')) return;
  const sections = shot.motionPrompt.matchAll(/^全段第(\d+)–(\d+)秒（以下动作从本小节0秒算起）：/gmu);
  const durations: number[] = [];
  let start = 0;
  for (const [,from,to] of sections) {
    const end = Number(to);
    if (Number(from) !== start || end <= start || end > (shot.durationSec ?? 0)) return;
    durations.push(end - start);
    start = end;
  }
  if (durations.length > 1 && start === shot.durationSec) return durations;
}

type Words = Pick<SceneLine, 'speakerName' | 'text'>;

// Keep unchanged turns attached to their original camera setup after an
// insertion or deletion. Unmatched rows replace the closest original turn.
// At a cut, insertions belong to the preceding exchange.
function dialogueOwners(before: Words[], after: Words[], owners: number[]) {
  const n = before.length, m = after.length;
  const cost = Array.from({ length: n + 1 }, () => new Array<number>(m + 1));
  const same = (i: number, j: number) => before[i].speakerName === after[j].speakerName && before[i].text === after[j].text;
  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      cost[i][j] = i === n ? m - j : j === m ? n - i : same(i, j) ? cost[i+1][j+1] :
        1 + Math.min(cost[i+1][j+1], cost[i+1][j], cost[i][j+1]);
    }
  }
  const mapped: number[] = [];
  for (let i = 0, j = 0; j < m;) {
    if (i < n && (same(i, j) || cost[i][j] === 1 + cost[i+1][j+1])) {
      mapped.push(owners[i++]);
      j++;
    } else if (i < n && cost[i][j] === 1 + cost[i+1][j]) i++;
    else {
      mapped.push(owners[Math.max(0, i - 1)] ?? 0);
      j++;
    }
  }
  return mapped;
}

function editJoined(rows: Words[], original: SceneLine[], seconds: number, durations: number[]) {
  if (rows.length > 60 || original.length > 60 || durations.some(d => !Number.isInteger(d) || d <= 0) ||
      durations.reduce((s, d) => s + d, 0) !== seconds || lineProblem(original, seconds)) {
    throw new Error('合拍时长与对白不匹配，请检查分镜。');
  }
  let offset = 0;
  const spans = durations.map(d => {
    const start = offset;
    offset += d;
    return { start, end: offset, seconds: d };
  });
  const owners = original.map(l => spans.findIndex(t => t.start <= l.startSec && l.endSec <= t.end));
  if (owners.includes(-1)) throw new Error('台词不能跨越两个合拍段落。');
  const mapped = dialogueOwners(original, rows, owners);
  return spans.flatMap(({ start, seconds }, k) => {
    const before = original.filter((_, i) => owners[i] === k);
    const after = rows.filter((_, i) => mapped[i] === k);
    if (!after.length) return [];
    if (before.length === after.length && before.every((l,i) =>
      l.speakerName === after[i].speakerName && l.text === after[i].text)) return before;
    const local = before.map(l => ({ ...l, startSec: l.startSec - start, endSec: l.endSec - start }));
    return schedule(after, local, seconds).map(l => ({ ...l, startSec: l.startSec + start, endSec: l.endSec + start }));
  });
}

export function editedLines(dialogue: string, original: SceneLine[], seconds: number, joinedDurations?: number[]) {
  if (!dialogue.trim()) return [];
  const rows = dialogue.split(/\r?\n/).map(t => t.trim()).filter(Boolean).map((line, i) => {
    const fields = /^([^:：]{1,64})[:：]\s*(.+)$/.exec(line);
    const speakerName = fields?.[1].trim() || original[i]?.speakerName;
    if (!speakerName) throw new Error('请按每行“角色：台词”填写。');
    return { speakerName, text: fields?.[2].trim() || line };
  });
  return joinedDurations?.length ? editJoined(rows, original, seconds, joinedDurations) : schedule(rows, original, seconds);
}

function schedule(rows: Words[], original: SceneLine[], seconds: number) {
  const timed = rows.map((line, i) => ({ ...original[i], ...line }));
  if (rows.length === original.length && !lineProblem(timed, seconds) &&
      timed.every((line, i) => line.text === original[i].text ||
        speechUnits(line.text) <= 6 * (line.endSec - line.startSec))) return timed;
  const weights = rows.map(line => Math.max(3, speechUnits(line.text)));
  const total = weights.reduce((s, x) => s + x, 0);
  const window = seconds - 0.5 - 0.15 * (rows.length - 1);
  if (total > window * 5.5) throw new Error('这段对白在当前时长内说不完，请精简台词。');
  let cursor = 0.25;
  return rows.map((row, i) => {
    const startSec = cursor;
    cursor += window * weights[i] / total;
    const endSec = cursor;
    cursor += 0.15;
    return { ...row, startSec: +startSec.toFixed(2), endSec: +endSec.toFixed(2) };
  });
}

type SceneVoice = { name: string; voiceStyle: string; visualPrompt?: string };

export function bareSpeaker(name: string) {
  return name.replace(/(?:（[^（）]+）|\([^()]+\))$/u, '').trim();
}

export function sceneSound(lines: SceneLine[], cast: SceneVoice[] = [], options: { includeSolo?: boolean } = {}) {
  // Keep the speaker cue adjacent to the spoken text, especially on a cut
  // to a listener. Never infer gender or on-screen presence from a name.
  // A stage cue may be part of the display name. Keep it for the model and
  // resolve the underlying actor only if there is no literal cast match.
  const voices = new Map<string, SceneVoice | undefined>();
  for (const actor of cast) {
    const name = actor.name.trim();
    voices.set(name, voices.has(name) ? undefined : actor);
  }
  const multiple = new Set(lines.map(l => l.speakerName)).size > 1;
  return [
    '整段统一现场收音，保留脚步、呼吸、环境底声，不要配乐、叠加字幕或水印。剧本指定的道具文字和数字须按原文及出现顺序呈现。',
    lines.length ? '下面是普通话对白时间表。只说表内原词一次，不念角色标签，停顿处不加称呼、应答或旁白。跟着对手的情绪接话，整句连贯，轻重音有变化，别逐字念或逢逗号停顿。短句不拖尾，动作中可开口，保留有意的沉默。按时间表绑定说话人与声线，画内只有说话人动嘴，内心独白和画外音不动嘴，其余人以动作回应。' : '无对白、无旁白。',
    ...lines.map(l => {
      const name = l.speakerName.trim();
      const bare = bareSpeaker(name);
      const actor = (options.includeSolo || multiple || bare !== name) && voices.get(voices.has(name) ? name : bare);
      const cue = actor ? [actor.visualPrompt?.split(/[，。；,;\n]/, 1)[0]?.trim(), actor.voiceStyle?.trim()]
        .filter(part => part && part.length <= 48).join('，') : '';
      const direction = cue ? `（${cue}）` : '';
      return `${l.startSec}–${l.endSec}秒 ${l.speakerName}${direction}：“${l.text}”`;
    }),
  ].join('\n');
}

// The script editor and compiler must agree before any paid media is queued.
// Timed takes are checked against their individual windows, not a whole-shot
// character count. Return a fresh schedule without changing the saved draft.
export function prepareSceneDialogue(dialogue: string, original: SceneLine[], seconds: number, joinedDurations?: number[]) {
  try {
    const lines = editedLines(dialogue, original, seconds, joinedDurations);
    const problem = lineProblem(lines, seconds);
    if (problem) return { ok: false as const, problem };
    return { ok: true as const, lines };
  } catch (err) {
    return { ok: false as const, problem: err instanceof Error ? err.message : 'Invalid dialogue timing.' };
  }
}
