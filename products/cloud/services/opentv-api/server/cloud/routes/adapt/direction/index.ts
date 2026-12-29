import { z } from 'zod';
import { MAX_EPISODE_SEC } from '../../../../../../../packages/opentv-shared/adapt-timing.ts';
import { continuousTakes, parseScenes, scenePrompt, sceneRepair } from './scene-plan.ts';
import { directWithTools, inlineDraft, type DirectorRequest } from './director.ts';
import { repairDialogue } from './dialogue-repair.ts';
import { reviewScript } from './script-review.ts';
import { durationMismatch, durationPlan, durationTarget, durationUnsupported, fitsDuration } from './duration.ts';
import type { videoOptions } from '../shots.ts';

type Options = ReturnType<typeof videoOptions>;
type Ask = (phase: 'write' | 'repair' | 'review', system: string, user: string) => Promise<Record<string, unknown>>;
const text = (value: unknown) => typeof value === 'string' ? value : '';
const contextSchema = z.object({
  analysis: z.looseObject({ suggestions: z.array(z.looseObject({ id: z.string() })).default([]) }),
  storyText: z.string().nullish(), draft: z.unknown().optional(),
});

export function chooseProfile(options: Options, ratio: string, fixed?: string, target?: number, count?: number) {
  const id = fixed?.replace(/^opendesign:/, '').replace(/^(alibaba|bytedance)\/([^/]+)\/.*$/, '$2');
  const rank = (option: Options[number]) => option.model === 'wan3.0-video-prime' ? 0
    : option.model === 'wan-2.7' ? 1 : option.audio ? 2 : 3;
  const available = options.filter(o => o.ratios.includes(ratio) && (!fixed || o.model === fixed || o.model === id))
    .sort((a, b) => rank(a) - rank(b));
  for (const { model, durations } of available) {
    const supported = [...new Set(durations.filter(s => Number.isInteger(s) && s > 0 && s <= (target ?? MAX_EPISODE_SEC)))].sort((a,b) => a-b);
    if (!supported.length) continue;
    const typical = supported.filter(s => s <= 24);
    if (!target) return { model, times: typical.length ? typical : supported };
    // Prefer the usual short-take range, but keep longer exact profiles when
    // a fixed count or a sparse duration catalog needs them.
    const preferred = durationPlan(typical, target, count);
    const plan = preferred ?? durationPlan(supported, target, count);
    if (plan) return { model, times: preferred ? typical : supported, plan };
  }
  throw new Error(target ? durationUnsupported : 'Video model unavailable for selected aspect ratio');
}

export async function directDraft(context: object, input: Record<string, unknown>, options: Options,
  writer: string, replan: boolean, ask: Ask, director?: DirectorRequest) {
  const { analysis, storyText, draft } = contextSchema.parse(context);
  const { suggestions, ...source } = analysis;
  const selected = input.useCustomOnly ? undefined : suggestions.find(s => s.id === input.suggestionId);
  const ratio = text(input.aspectRatio) || text(analysis.aspectRatio) || '9:16';
  const fixed = input.videoModelMode === 'fixed' ? text(input.videoModel) : undefined;
  const target = durationTarget.optional().parse(input.targetDurationSec);
  const count = typeof input.shotCount === 'number' ? input.shotCount : undefined;
  const { model, times, plan: budget } = chooseProfile(options, ratio, fixed, target, count);
  const visualStyle = text(input.targetStyle) || text(selected?.visualStyle);
  const direction = { selected, customDirection: input.customDirection, visualStyle, aspectRatio: ratio, shotCount: count, targetDurationSec: target };
  const user = JSON.stringify({ direction, referenceAnalysis: source, storyText,
    productionBudget: { allowedTakeSeconds: times, maxTotalSeconds: target ?? MAX_EPISODE_SEC,
      targetDurationSec: target, suggestedTakeSeconds: budget }, ...(replan && { draft: input.draft ?? draft }) });
  const system = [
    scenePrompt(times, ratio, replan ? 'replan' : 'draft', target),
    '所选方向和用户指定风格优先。保持同一场戏的外貌、位置、持物和动作连续。以自然对白、真实反应和具体选择推动故事，短故事演完就收。',
    ...(target && target > 30 && !replan ? ['紧凑输出 JSON。每段只写一遍动作和反应，外观、机位和动作各归其字段，避免在多处重复。每秒预留约四到五个汉字，短句优先，写足结尾和最后一个动作。'] : []),
    '按日常对话速度试读。先安排台词和对手当下的反应，能边说边做就同时发生。不要为等切镜把称呼和回答断成两句。沉默只留给观众正在看到的新信息。收尾反应一落即切，不要重复转身、擦桌、凝视等动作拖时。',
    target && budget
      ? '用户指定全片严格合计 ' + target + ' 秒。优先按 ' + budget.map((sec, i) => 't' + (i + 1) + '=' + sec + '秒').join('，') +
        ' 写作，每组一项。其他排法也要逐项验算总和等于 ' + target + ' 秒。按此精简情节、自然对白和动作，保留转折与结尾，不能加速、填充空镜或只改数字。'
      : '单场单反转的小故事通常 20–35 秒即可完整讲清，情节复杂或用户明确要求再延长。核对每个动作用时是否符合常识，去掉没必要的空等。',
    '对每个引发误会的反常行为，核对观众能否知道当事人为何这么做、为何偏偏是现在。保留能解释这个选择的事实，少一句重复表态也不要丢掉原因。刻意留给下集的悬念除外。',
    '把所有画内小字遮住，把标题、梗概和人物简介拿掉，观众仍须从可见行为和自然对话中明白谁改变了决定、被什么打动。关键事实让当事人说给对方听或用行动证实，别靠念人名、展示刻字或旁白解释。道具只留必要的，交接写明谁递、谁接。',
    '每个演员固定发型、年龄、上衣颜色和一个易辨认特征。连续切镜前的最后一个节拍和下一镜的第一帧，核对手中物品、地面物品、身体姿势和相对位置。交接、开合、拾起要拍完再切，不在两段之间省略移动。换机位也要保持同一瞬间。',
    ...(count ? ['合并同号后必须正好有 ' + count + ' 个拍摄组。'] : []),
    ...(replan ? ['保留用户已编辑的剧情、角色编号、台词与顺序，仅重新安排时长、动作和镜头。'] : []),
  ].join('\n');
  const check = (data: unknown) => {
    const result = parseScenes(data, times, { alignTiming: true, targetDurationSec: target });
    const takeCount = result.value?.shots.length ?? result.takeCount;
    if (count && takeCount !== undefined && takeCount !== count) return { error: '拍摄组数量应为' + count, durationMismatch: !!target };
    return result;
  };
  const prepare = (data: Record<string, unknown>) => replan ? data : inlineDraft(data);
  let raw = prepare(await ask('write', system, user));
  let plan = check(raw);
  if (!replan && 'shorten' in plan && plan.shorten?.length) {
    raw = await repairDialogue(raw, plan.shorten, (system, user) => ask('repair', system, user));
    plan = check(raw);
  } else if (!plan.value) {
    const repair = sceneRepair(plan.error!, times) + (target && budget
      ? '请重写完整剧本，严格采用 ' + budget.join('+') + '=' + target + ' 秒，每个加数单独一个 takeId，逐段重写动作、对白、起止时间。'
      : '');
    raw = prepare(await ask('repair', system + '\n' + repair, user + '\n初稿\n' + JSON.stringify(raw)));
    plan = check(raw);
  }
  if (!plan.value) {
    if ('timingConflict' in plan && plan.timingConflict) throw new Error('ADAPT_DIALOGUE_TIMING_CONFLICT');
    throw new Error(plan.durationMismatch ? durationMismatch : 'Invalid shooting plan: ' + plan.error);
  }
  // Creative changes are allowed only before the user's first edit. Both
  // paths finish with the same independent review and validation.
  const directed = director && !replan && raw.screenplay === 'inline'
    ? await directWithTools(raw, plan.value, direction, check, director)
    : undefined;
  const chosen = directed?.plan ?? plan.value;
  const { adaptedTitle, logline } = chosen;
  const characters = chosen.characters.map(({ id, name, role, description, visualPrompt, voiceStyle }) =>
    ({ id, name, role: text(role), description: text(description), visualPrompt, voiceStyle: text(voiceStyle) }));
  const scenes = chosen.scenes.map(({ id, name, description, visualPrompt }) =>
    ({ id, name, description: text(description), visualPrompt }));
  const shots = chosen.shots.map((s, i) => ({ ...s, index: i + 1 }));
  const review = await reviewScript({
    adaptedTitle, logline, characters, scenes, shots, stageOpenings: true, models: [writer],
    userPrompt: JSON.stringify({ ...direction, referenceAnalysis: source }),
    generate: async messages => ({ data: await ask('review', messages[0].content, messages[1].content) }),
  });
  const continuous = !replan && !count && raw.screenplay === 'inline' && Array.isArray(raw.shots) &&
    !raw.shots.some(s => s.castChanges?.length) ? continuousTakes(shots, times) : undefined;
  const finalShots = continuous?.shots ?? shots;
  if (!fitsDuration(finalShots, target, times)) throw new Error(durationMismatch);
  const changes = review.status === 'revised' ? review.changes.map(change => ({
    ...change, index: continuous?.index.get(change.index) ?? change.index,
  })) : [];
  return {
    adaptedTitle: review.status === 'revised' ? review.adaptedTitle ?? adaptedTitle : adaptedTitle, logline, characters, scenes, shots: finalShots, aspectRatio: ratio,
    ...(target && { targetDurationSec: target, allowedTakeSeconds: times }),
    visualStyle, genreTag: text(selected?.genreTag), suggestionId: selected?.id, recommendedVideoModel: model,
    videoModelMode: fixed ? 'fixed' : 'auto', recommendedKind: selected?.recommendedKind === 'comic-drama' ? 'comic-drama' : 'short-drama',
    ...(directed && { directorStatus: directed.status }),
    initialReview: review.status, initialReviewReason: review.reason,
    ...(review.status === 'invalid' && review.shotIndex && {
      initialReviewShot: continuous?.index.get(review.shotIndex) ?? review.shotIndex,
    }),
    reviewChanges: changes, modelUsed: writer,
  };
}
