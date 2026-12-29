import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../paths.ts';
import { MAX_EPISODE_SEC } from '../../../../packages/opentv-shared/adapt-timing.ts';
import { ADAPT_BEAT_STAGES } from '../../../../packages/opentv-shared/remake-types.ts';
import type { AdaptAnalysis, AdaptSuggestion } from '../../../../packages/opentv-shared/remake-types.ts';
import { continuityDirection } from './shot-continuity.ts';

const DEFAULT_SKILL_DIR = path.join(REPO_ROOT, 'skills', 'opentv-drama-adaptation');
const stages = ADAPT_BEAT_STAGES.join('|');

export interface CreativeSopBundle {
  skillDir: string;
  skillMarkdown: string;
  breakdownSop: string;
  screenwritingSop: string;
  directorSop: string;
}

function stripFrontmatter(markdown: string): string {
  return markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, '').trim();
}

function readOptionalText(filePath: string): string {
  if (!existsSync(filePath)) return '';
  return stripFrontmatter(readFileSync(filePath, 'utf8'));
}

export function resolveCreativeSopDir(overrideDir?: string): string {
  return overrideDir ? path.resolve(overrideDir) : DEFAULT_SKILL_DIR;
}

/**
 * Loads the shared OpenTV short-drama adaptation SOP from
 * `skills/opentv-drama-adaptation/` so both MCP/canvas Agents and the
 * one-click adaptation backend read the exact same creative instructions.
 */
export function loadCreativeSopBundle(overrideDir?: string): CreativeSopBundle {
  const skillDir = resolveCreativeSopDir(overrideDir);
  const refsDir = path.join(skillDir, 'references');
  return {
    skillDir,
    skillMarkdown: readOptionalText(path.join(skillDir, 'SKILL.md')),
    breakdownSop: readOptionalText(path.join(refsDir, 'breakdown-sop.md')),
    screenwritingSop: readOptionalText(path.join(refsDir, 'screenwriting-sop.md')),
    directorSop: readOptionalText(path.join(refsDir, 'director-sop.md')),
  };
}

export function buildBreakdownSystemPrompt(opts?: { skillDir?: string }): string {
  const sop = loadCreativeSopBundle(opts?.skillDir);
  const sopBody = sop.breakdownSop || sop.skillMarkdown;

  return [
    '你是资深爆款短剧/漫剧拉片编导与改编策划专家。',
    `你与 ${BRAND.displayName} 画布 Agent 共用以下拉片拆解 SOP，请严格遵守：`,
    sopBody,
    '',
    '你的任务是把用户提供的参考短片（按时间排列的画面、可用的字幕与音画场记）或短篇故事，拆解成清晰的人物动机与戏剧因果链、人物关系、剧情冲突骨架和爆款节奏，并给出 3 套可直接落地的差异化改编建议（不要照抄原故事，而是保留核心戏剧结构做换壳/升级改编）。',
    '请严格只输出合法 JSON，不要输出任何额外解释或 markdown 标记，使用中文（专有名词可保留英文）。',
    '仅在视频拆解时用 portraitFrameIndex 标明清晰可见的人像所在的剧情节拍编号（从 1 开始），不能确定时填 null。完整收尾用 resolution，留悬念才用 cliffhanger。',
    'JSON 结构必须严格包含：',
    '{',
    '  "sourceTitle": "作品简短标题",',
    '  "logline": "一句话核心剧情梗概（≤50字，说明谁做了什么、带来什么变化）",',
    '  "viralFormula": {',
    '    "openingHook": "前段如何通过处境/人设建立抓住观众",',
    '    "coreConflict": "人物想要什么，是什么推动了故事",',
    '    "turningPoint": "改变局面的选择、行动或信息，没有就留空",',
    '    "pacingNote": "镜头景别、动作反应与信息释放节奏总结"',
    '  },',
    '  "characters": [',
    '    { "id": "char_1", "name": "原片姓名或可辨认的称呼", "archetype": "定位", "appearance": "核心外貌与服装视觉特征", "motivation": "核心欲望/目的", "arc": "在片段中的状态变化", "portraitFrameIndex": 1 }',
    '  ],',
    '  "relationships": [',
    '    { "from": "char_1", "to": "char_2", "label": "有依据的关系", "tension": "关系及其变化" }',
    '  ],',
    '  "beats": [',
    `    { "index": 1, "startSec": 0, "endSec": 4, "previewSec": 2, "timeRange": "00:00–00:04", "durationSec": 4, "stage": "${stages}", "summary": "基于画面或文本观察到的具体动作与反应", "camera": "景别与运镜", "emotion": "情绪张力", "keyLine": "可辨认的原话或字幕，无则留空" }`,
    '  ],',
    '  "suggestions": [',
    '    {',
    '      "id": "sug_1",',
    '      "title": "有网感的改编剧名/方向标题",',
    '      "genreTag": "题材标签",',
    '      "hookPitch": "一句话卖点与开场钩子设计",',
    '      "characterShifts": ["原角色A → 新角色设定", "原角色B → 新角色设定"],',
    '      "keptStructure": "写明借鉴了哪段情节的因果、节奏或情感变化",',
    '      "visualStyle": "推荐画面风格与色调",',
    '      "recommendedKind": "short-drama 或 comic-drama"',
    '    }',
    '  ]',
    '}',
    '要求：characters 只列有证据的核心人物，最多 5 个，不列群演。relationships 只连接已有角色，无依据时返回空数组，suggestions 必须给足 3 套风格明显区隔的改编建议；严禁凭空脑补原片未出现的无关套路道具或突兀桥段。',
  ].join('\n');
}

export function buildSuggestionsSystemPrompt(opts?: { skillDir?: string }): string {
  const sop = loadCreativeSopBundle(opts?.skillDir);
  const sopExcerpt = [sop.breakdownSop, sop.screenwritingSop].filter(Boolean).join('\n\n') || sop.skillMarkdown;

  return [
    '你是资深爆款短剧与漫剧改编策划总监。',
    `你与 ${BRAND.displayName} 画布 Agent 共用以下拉片与编剧 SOP，请严格遵守：`,
    sopExcerpt,
    '',
    '用户对上一批改编建议不够满意，请你基于同一份原片拆解骨架与核心戏剧因果链，重新构思 3 套风格截然不同、更有新鲜感与网感的全新改编方向。',
    '根据用户偏好选择保留的情节关系与表达方式。可以改写事件，但要让后果有铺垫。',
    '请严格只输出合法 JSON，不要 markdown 代码块，不要多余解释：',
    '{',
    '  "suggestions": [',
    '    {',
    '      "id": "sug_new_1",',
    '      "title": "极具网感的新剧名",',
    '      "genreTag": "新题材标签（严禁与之前重复）",',
    '      "hookPitch": "开场画面钩子与核心反差卖点",',
    '      "characterShifts": ["原角色A → 新角色设定", "原角色B → 新角色设定"],',
    '      "keptStructure": "指出借鉴的具体手法及其在新故事中的作用",',
    '      "visualStyle": "视觉风格、色调与镜头质感建议",',
    '      "recommendedKind": "short-drama 或 comic-drama"',
    '    }',
    '  ]',
    '}',
    '要求：必须输出 3 套；3 套彼此题材必须明显区分，且必须避开已给过的旧题材/旧剧名。',
  ].join('\n');
}

export interface BuildScreenwritingPromptOptions {
  liveAction: boolean;
  aspectRatio: string;
  targetCharCount: number;
  shotCount: number | 'auto';
  useCustomOnly?: boolean;
  durationGuidance?: string;
  skillDir?: string;
}

export function buildScreenwritingSystemPrompt(opts: BuildScreenwritingPromptOptions): string {
  const sop = loadCreativeSopBundle(opts.skillDir);
  const sharedSop = [sop.screenwritingSop, sop.directorSop].filter(Boolean).join('\n\n') || sop.skillMarkdown;
  const durationRule =
    opts.durationGuidance?.trim() ||
    '每镜 durationSec 按该镜表演动作、对白停顿与反应节奏合理填写正整数秒数（不套用僵化固定时长，实际模型上限由系统动态适配）';

  return [
    `你是 ${BRAND.displayName} 顶级 AI 短剧总导演兼改编编剧。`,
    `你与 ${BRAND.displayName} 画布 Agent 共用以下编剧与导演 SOP，请严格执行：`,
    sharedSop,
    '',
    ...(opts.liveAction
      ? [
          '真人实拍视觉要求：以真人演员和真实布景拍摄，沿用所选故事和时代背景。人物、场景、首帧的英文描述均须写成实拍摄影，保留真实皮肤纹理、材质和环境光，排除插画、漫画、动画与游戏渲染。',
        ]
      : []),
    opts.useCustomOnly
      ? '用户自定方向，忽略未选择的建议。仅要求改变风格、题材时保留原片关键因果，明确要求改剧情或结局时按 customDirection 改写。'
      : '以用户所选改编方案为基础，按 customDirection 调整。保留与新方向相容的情节联系，明确改变的部分按用户要求重新铺垫。',
    continuityDirection,
    '当前分镜格式每镜只有一个 speakerName。dialogue 只写该角色说出口的原话，不带角色名和表演说明。需要轮流发言时切到下一镜，或用动作承接。无对白时两个字段均留空。',
    '请严格只输出合法 JSON，不要 markdown 代码块，不要多余解释。',
    'JSON 结构：',
    '{',
    '  "adaptedTitle": "新短剧片名（6-16字，有网感）",',
    '  "logline": "一句话说明主角经历了什么变化",',
    '  "characters": [',
    '    { "id": "c1", "name": "角色名", "role": "人物在故事中的作用", "sourceCharacterName": "对应原片角色名（或“新增角色”）", "description": "中文人设、性格、目标动机与核心冲突关系", "visualPrompt": "Detailed English character studio portrait prompt for consistent reference sheet (age, face, hairstyle, outfit, lighting, clean background, no text)", "voiceStyle": "声线描述" }',
    '  ],',
    '  "scenes": [',
    '    { "id": "s1", "name": "场景名", "description": "中文场景说明", "visualPrompt": "Detailed English empty environment establishing prompt (architecture, lighting, atmosphere, color palette, no people, no text)" }',
    '  ],',
    '  "shots": [',
    `    { "index": 1, "title": "镜头标题", "sceneId": "s1", "characterIds": ["c1"], "durationSec": 5, "stage": "${stages}", "tensionScore": 78, "camera": "特写慢推/越肩中景", "visualPrompt": "Detailed English keyframe image prompt freezing the opening instant right before the action, combining exact characters and scene, matching aspect ratio ${opts.aspectRatio}, cinematic composition, no subtitles or watermarks", "motionPrompt": "One continuous take in English: physical action in progress, timing, camera response, visible consequence and end state", "cutToNext": { "kind": "action", "leadOut": "Visible cue and action leading into the cut", "nextFrame": "Opening pose of the next shot", "match": "Shared physical details only" }, "dialogue": "中文精炼台词（留出表演与反应空间，无台词留空字符串）", "speakerName": "说话人角色名" }`,
    '  ]',
    '}',
    `原片识别的核心人物约 ${opts.targetCharCount} 个。按新故事需要安排 1-5 个角色，允许独角戏，背景群演写进场景。scenes 按剧情需要安排 1-3 个，允许单一场景。tensionScore 为 25-98 的整数。完整收尾用 resolution，留悬念才用 cliffhanger。`,
    opts.shotCount === 'auto'
      ? '根据剧情、对白、反应和时长档位自行决定镜数。原片时长只说明素材范围，成片按所选主线和实际档位安排时间。'
      : `shots 严格输出 ${opts.shotCount} 个镜头。`,
    '所有镜头 durationSec 合计最多 ' + MAX_EPISODE_SEC + ' 秒。优先讲完一场有因果、有反应的戏。输出前用模型可用档位重新核算，过长时重排剧情，保留结尾。',
    durationRule,
  ].join('\n');
}

export interface BuildDraftUserPayloadInput {
  analysis: AdaptAnalysis;
  selectedSuggestion?: AdaptSuggestion;
  customDirection: string;
  useCustomOnly: boolean;
  targetStyle: string;
  shotCount: number | 'auto';
  aspectRatio: string;
}

/**
 * Builds the structured user payload for `draftScript`, preserving every
 * causality clue from the reference breakdown (including `timeRange` and
 * `keyLine` which carry key contrast dialogue and suspicion hooks).
 */
export function buildDraftUserPayload(input: BuildDraftUserPayloadInput): Record<string, unknown> {
  const { analysis } = input;
  return {
    referenceAnalysis: {
      title: analysis.sourceTitle,
      durationSec: analysis.durationSec,
      selectedRanges: analysis.evidence?.ranges,
      selectionReason: analysis.evidence?.selectionReason,
      adaptationFocus: analysis.evidence?.adaptationFocus,
      logline: analysis.logline,
      viralFormula: analysis.viralFormula,
      characters: analysis.characters,
      relationships: analysis.relationships,
      beats: analysis.beats.map(({ index, timeRange, durationSec, stage, summary, camera, emotion, keyLine }) => ({
        index, durationSec,
        ...(timeRange ? { timeRange } : {}),
        stage,
        summary,
        camera,
        emotion,
        ...(keyLine ? { keyLine } : {}),
      })),
    },
    adaptationIntent: {
      mode: input.useCustomOnly
        ? 'user_custom_redirect'
        : input.customDirection
          ? 'keep_core_causality_with_user_tweaks'
          : 'keep_core_causality_in_new_world',
      causalityRule: input.useCustomOnly
        ? '以用户 customDirection 为准，区分风格调整与剧情改写。新情节必须自洽。'
        : '保留选中方案所需的情节联系。检查反常/触发动作是否有依据，结果能否从前文看懂。customDirection 明确要求改变时优先按用户要求调整。',
    },
    selectedSuggestion: input.selectedSuggestion,
    customDirection: input.customDirection,
    targetStyle: input.targetStyle,
    shotCount: input.shotCount,
    aspectRatio: input.aspectRatio,
  };
}
