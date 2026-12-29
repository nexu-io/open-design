import type { AspectRatio, NodeType } from '../../../packages/opentv-shared/types.ts';

export interface OptimizePromptInput {
  prompt: string;
  nodeType: NodeType;
  mode?: string;
  aspectRatio?: AspectRatio;
  locale?: string;
  styleHints?: string[];
}

export interface OptimizePromptResult {
  optimizedPrompt: string;
  source: 'llm' | 'local';
  model?: string;
}

export interface TextGeneratorLike {
  generateText(input: {
    model?: string;
    providerId?: string;
    prompt: string;
    systemPrompt?: string;
    temperature?: number;
    maxTokens?: number;
    signal?: AbortSignal;
  }): Promise<{
    text: string;
    model: string;
    providerId?: string;
  }>;
}

const MENTION_PATTERN = /@\[[^\]\r\n]+\]|@[^\s@，。！？、,;；:：()（）\[\]【】]+/g;

function extractMentions(text: string): string[] {
  const matches = text.match(MENTION_PATTERN) ?? [];
  return Array.from(new Set(matches));
}

function preserveMentions(original: string, optimized: string): string {
  const originalMentions = extractMentions(original);
  if (originalMentions.length === 0) return optimized;
  const missing = originalMentions.filter((m) => !optimized.includes(m));
  if (missing.length === 0) return optimized;
  return `${missing.join(' ')} ${optimized}`.trim();
}

function stripWrappingQuotes(text: string): string {
  let out = text.trim();
  // Remove markdown code fences if the model wrapped its output
  out = out.replace(/^```(?:text|markdown|prompt)?\s*/i, '').replace(/\s*```$/i, '').trim();
  if (
    (out.startsWith('"') && out.endsWith('"')) ||
    (out.startsWith('“') && out.endsWith('”')) ||
    (out.startsWith('「') && out.endsWith('」'))
  ) {
    out = out.slice(1, -1).trim();
  }
  return out;
}

function detectZh(prompt: string, locale?: string): boolean {
  if (/[\u4e00-\u9fff]/.test(prompt)) return true;
  if (locale) return locale.toLowerCase().startsWith('zh');
  return false;
}

export function buildOptimizeSystemPrompt(input: OptimizePromptInput): string {
  const isZh = detectZh(input.prompt, input.locale);
  const langRule = isZh
    ? '输出语言必须为简洁、富有画面感的中文。'
    : 'Output must be vivid, concise English.';
  const mentionRule = isZh
    ? '如果原文包含 @引用（如 @图1、@角色A），必须原样保留这些 @引用，不要改写或删除。'
    : 'Preserve any @mention tokens (e.g. @Image1, @ActorA) verbatim without renaming or removing them.';
  const formatRule = isZh
    ? '直接输出优化后的单段提示词正文，不要加标题、引号、前缀说明或列表符号。'
    : 'Return ONLY the refined prompt text as a single clean paragraph with no title, quotes, markdown, or preamble.';

  const mode = (input.mode ?? '').toLowerCase();

  let scenarioGuidance = '';
  switch (input.nodeType) {
    case 'image':
      if (mode === 'image-to-image') {
        scenarioGuidance = isZh
          ? '场景：图生图参考编辑。明确需要保留的主体特征与构图，精准描述需要修改的材质、光影、氛围、色彩与细节质感。'
          : 'Scenario: Image-to-image editing. Clarify what subject identity and composition to preserve, and specify lighting, texture, palette, and atmospheric refinements.';
      } else if (mode === 'upscale') {
        scenarioGuidance = isZh
          ? '场景：图片高清放大精绘。强调清晰锐利的材质细节、皮肤/布料微纹理、自然光影过渡，避免涂抹和伪影。'
          : 'Scenario: High-res image upscale & enhancement. Emphasize crisp micro-textures, clean edges, natural lighting fidelity, and zero artifacts.';
      } else {
        scenarioGuidance = isZh
          ? '场景：影视级文生图。补充清晰的主体细节、镜头景别与构图、电影布光（主光/轮廓光/环境光）、色彩氛围、景深与胶片质感。'
          : 'Scenario: Cinematic text-to-image. Enrich subject details, framing & lens composition, cinematic lighting (key/rim/ambient), color mood, depth of field, and filmic texture.';
      }
      break;

    case 'video':
      if (mode === 'first-last-frame') {
        scenarioGuidance = isZh
          ? '场景：首尾帧运镜生视频。重点描述从首帧到尾帧之间的平滑过渡动作、镜头运动轨迹（推/拉/摇/移/环绕）、主体连续动态与光影变化节奏。'
          : 'Scenario: First-to-last frame video transition. Focus on smooth motion progression between start and end frames, camera trajectory (dolly/pan/orbit), natural subject continuity, and lighting evolution.';
      } else if (mode === 'reference-to-video') {
        scenarioGuidance = isZh
          ? '场景：参考图生视频。强调保持参考主体外观一致性，清晰描述角色动作表演、镜头运动、场景动态元素与节奏感。'
          : 'Scenario: Reference-to-video. Maintain reference subject consistency while detailing character performance, camera movement, environmental motion, and cinematic pacing.';
      } else {
        scenarioGuidance = isZh
          ? '场景：影视级视频生成。突出清晰的动态动作、具体镜头运动（缓慢推镜/跟拍/手持/航拍）、时间演进节奏、环境动态（光影流动、风、雨、粒子）与电影质感。'
          : 'Scenario: Cinematic video generation. Emphasize clear physical motion, explicit camera movement (slow dolly-in, tracking, handheld, crane), temporal progression, ambient dynamics, and filmic realism.';
      }
      break;

    case 'audio':
      if (mode === 'text-to-music') {
        scenarioGuidance = isZh
          ? '场景：背景配乐生成。明确音乐流派、核心乐器编配、情绪起伏、节拍速度（BPM/节奏感）与空间混音质感。'
          : 'Scenario: Background music generation. Specify genre, instrumentation, emotional arc, tempo/rhythm feel, and studio mix atmosphere.';
      } else if (mode === 'text-to-sfx' || mode === 'text-to-sound-effects') {
        scenarioGuidance = isZh
          ? '场景：场景音效生成。精准描述声源材质、触发方式、空间混响（室内/空旷/雨夜）、层次细节与起落包络。'
          : 'Scenario: Sound effects generation. Detail acoustic source material, impact/action texture, spatial reverb, layered ambient cues, and clean attack/decay envelope.';
      } else {
        scenarioGuidance = isZh
          ? '场景：角色配音与旁白台词优化。保留原意，使口语更自然、富有戏剧张力与呼吸停顿感，适合配音演员朗读，不要添加舞台说明括号。'
          : 'Scenario: Voiceover / dialogue script refinement. Preserve the core meaning while improving natural spoken rhythm, emotional subtext, and pacing for voice delivery. Avoid stage-direction brackets.';
      }
      break;

    case 'script':
      scenarioGuidance = isZh
        ? '场景：剧本与分镜拆解提示词。补充清晰的场次环境、人物动作、镜头节奏与精炼对白，使其更易于直接拆解为多镜头分镜表。'
        : 'Scenario: Script & shotlist prompt. Clarify scene setting, visual action beats, dramatic pacing, and crisp dialogue so it breaks down cleanly into storyboard shots.';
      break;

    case 'director':
      scenarioGuidance = isZh
        ? '场景：AI 导演台创意大纲。拓展核心戏剧冲突、视觉世界观、主角设定、氛围基调与三幕/多镜头起承转合，方便一键拆解完整工作流。'
        : 'Scenario: AI Director story brief. Expand the core dramatic hook, visual world-building, character traits, tonal atmosphere, and beat progression for multi-shot workflow breakdown.';
      break;

    case 'stage3d':
      scenarioGuidance = isZh
        ? '场景：3D 虚拟片场布景与机位描述。明确空间格局、前景/中景/背景道具摆放、角色站位关系、布光氛围与推荐镜头机位。'
        : 'Scenario: 3D virtual stage blocking. Specify spatial layout, foreground/midground/background props, actor blocking, lighting setup, and camera vantage points.';
      break;

    case 'text':
    default:
      scenarioGuidance = isZh
        ? '场景：创意文本与设定提示词。提炼核心意象，补充具体的视觉细节、情绪基调与叙事张力，使表达更清晰凝练。'
        : 'Scenario: Creative brief & prompt text. Clarify core imagery, sensory details, emotional tone, and narrative specificity while staying concise.';
      break;
  }

  const extraContext: string[] = [];
  if (input.aspectRatio && (input.nodeType === 'image' || input.nodeType === 'video')) {
    extraContext.push(isZh ? `画幅比例：${input.aspectRatio}` : `Aspect ratio: ${input.aspectRatio}`);
  }
  if (input.styleHints && input.styleHints.length > 0) {
    extraContext.push(
      isZh
        ? `已选风格参考：${input.styleHints.join('、')}`
        : `Selected style hints: ${input.styleHints.join(', ')}`,
    );
  }

  return [
    isZh
      ? '你是顶级影视与 AIGC 创作提示词总监，擅长把简短想法改写为专业、可控、出片率极高的高质量提示词。'
      : 'You are an expert film & AIGC prompt director who refines rough drafts into precise, high-craft production prompts.',
    scenarioGuidance,
    extraContext.length > 0 ? extraContext.join(' | ') : '',
    mentionRule,
    langRule,
    formatRule,
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildFallbackOptimizedPrompt(input: OptimizePromptInput): string {
  const raw = input.prompt.trim();
  const isZh = detectZh(raw, input.locale);
  const mode = (input.mode ?? '').toLowerCase();
  const styleSuffix =
    input.styleHints && input.styleHints.length > 0
      ? isZh
        ? `，融合${input.styleHints.join('、')}视觉风格`
        : `, styled with ${input.styleHints.join(', ')}`
      : '';

  if (input.nodeType === 'image') {
    if (mode === 'upscale') {
      return isZh
        ? `${raw}，超高清细节精绘，锐利真实的材质微纹理，自然细腻的光影过渡，纯净无噪点${styleSuffix}`
        : `${raw}, ultra-high-resolution detail enhancement, crisp micro-textures, natural tonal transitions, clean artifact-free finish${styleSuffix}`;
    }
    return isZh
      ? `${raw}，电影级构图与景深层次，富有质感的自然主光与柔和轮廓光，细腻的色彩氛围与真实材质细节${styleSuffix}`
      : `${raw}, cinematic framing and layered depth of field, sculpted key light with subtle rim lighting, refined color grading and rich material textures${styleSuffix}`;
  }

  if (input.nodeType === 'video') {
    if (mode === 'first-last-frame') {
      return isZh
        ? `${raw}，镜头平滑连贯推轨过渡，主体动作自然流畅，光影随运动柔和变化，保持电影级画面连贯性${styleSuffix}`
        : `${raw}, smooth continuous camera dolly transition, fluid natural subject motion, seamless lighting continuity, cinematic pacing${styleSuffix}`;
    }
    return isZh
      ? `${raw}，电影级缓慢推镜跟拍，自然的肢体与环境动态细节，富有层次的体积光影与稳定流畅的运动节奏${styleSuffix}`
      : `${raw}, cinematic slow tracking camera movement, lifelike subject and environmental dynamics, atmospheric volumetric lighting, smooth fluid motion${styleSuffix}`;
  }

  if (input.nodeType === 'audio') {
    if (mode === 'text-to-music') {
      return isZh
        ? `${raw}，层次丰富的电影配乐编曲，情绪自然递进，清晰温暖的乐器质感与宽广空间混音`
        : `${raw}, layered cinematic score arrangement, expressive dynamic build, warm detailed instrumentation, spacious studio mix`;
    }
    if (mode === 'text-to-sfx' || mode === 'text-to-sound-effects') {
      return isZh
        ? `${raw}，高保真立体声环境音效，声源质感清晰真实，带有自然空间混响与干净利落的起落层次`
        : `${raw}, high-fidelity stereo sound effect, crisp realistic acoustic texture, natural spatial reverb, clean attack and decay`;
    }
    return raw;
  }

  if (input.nodeType === 'stage3d') {
    return isZh
      ? `${raw}，明确前中后景空间层次与角色站位关系，搭配电影主光与轮廓光氛围，预留全景与中近景机位调度`
      : `${raw}, clear foreground-midground-background spatial staging, intentional actor blocking, cinematic key and rim lighting, ready for wide and close-up camera coverage`;
  }

  if (input.nodeType === 'script' || input.nodeType === 'director') {
    return isZh
      ? `${raw}。画面具有鲜明的视觉氛围与戏剧张力，包含清晰的环境交代、主角动作细节与情绪节奏推进，适合拆解为多镜头分镜。`
      : `${raw}. Strong visual atmosphere and dramatic tension with clear setting establishment, expressive character action beats, and rhythmic pacing ready for multi-shot breakdown.`;
  }

  return isZh
    ? `${raw}，画面与情绪表达清晰具体，富有电影质感与叙事细节`
    : `${raw}, vivid and specific visual imagery with cinematic mood and clear narrative detail`;
}

export async function optimizeNodePrompt(
  providers: TextGeneratorLike | null | undefined,
  input: OptimizePromptInput,
  signal?: AbortSignal,
): Promise<OptimizePromptResult> {
  const raw = input.prompt.trim();
  if (!raw) {
    return { optimizedPrompt: '', source: 'local' };
  }

  const systemPrompt = buildOptimizeSystemPrompt(input);
  const userPrompt = detectZh(raw, input.locale)
    ? `请优化以下提示词：\n${raw}`
    : `Optimize the following prompt:\n${raw}`;

  if (providers) {
    try {
      const res = await providers.generateText({
        prompt: userPrompt,
        systemPrompt,
        temperature: 0.7,
        maxTokens: 600,
        signal,
      });
      const cleaned = stripWrappingQuotes(res.text || '');
      if (cleaned.length > 0) {
        return {
          optimizedPrompt: preserveMentions(raw, cleaned),
          source: 'llm',
          model: res.model,
        };
      }
    } catch {
      // Fall back gracefully when no text model/provider is configured or reachable.
    }
  }

  return {
    optimizedPrompt: preserveMentions(raw, buildFallbackOptimizedPrompt(input)),
    source: 'local',
  };
}

export interface TranslatePromptInput {
  prompt: string;
  nodeType?: NodeType;
  targetLang?: 'zh' | 'en';
}

export interface TranslatePromptResult {
  translatedPrompt: string;
  source: 'llm' | 'unavailable';
  targetLang: 'zh' | 'en';
  model?: string;
}

export function resolveTranslateTargetLang(prompt: string, explicit?: 'zh' | 'en'): 'zh' | 'en' {
  if (explicit === 'zh' || explicit === 'en') return explicit;
  return /[\u4e00-\u9fff]/.test(prompt) ? 'en' : 'zh';
}

export function buildTranslateSystemPrompt(input: TranslatePromptInput): string {
  const target = resolveTranslateTargetLang(input.prompt, input.targetLang);
  const direction =
    target === 'en'
      ? 'Translate the prompt into natural, cinematic production English.'
      : '请将这段提示词精准翻译为自然、富有画面感的影视创作中文。';
  const mentionRule =
    target === 'en'
      ? 'Preserve every @mention token (such as @[Image 1] or @Hero) verbatim without translating, renaming, or removing it.'
      : '如果原文包含 @[...] 或 @引用标记，必须原样保留这些标记，不要翻译或删除。';
  const formatRule =
    target === 'en'
      ? 'Return ONLY the translated prompt text with no quotes, markdown, or explanation.'
      : '只输出翻译后的提示词正文，不要加引号、标题或多余说明。';

  return [direction, mentionRule, formatRule].join('\n');
}

export async function translateNodePrompt(
  providers: TextGeneratorLike | null | undefined,
  input: TranslatePromptInput,
  signal?: AbortSignal,
): Promise<TranslatePromptResult> {
  const raw = input.prompt.trim();
  const targetLang = resolveTranslateTargetLang(raw, input.targetLang);
  if (!raw) {
    return { translatedPrompt: '', source: 'unavailable', targetLang };
  }

  if (providers) {
    try {
      const res = await providers.generateText({
        prompt:
          targetLang === 'en'
            ? `Translate to English:\n${raw}`
            : `翻译为中文：\n${raw}`,
        systemPrompt: buildTranslateSystemPrompt(input),
        temperature: 0.3,
        maxTokens: 600,
        signal,
      });
      const cleaned = stripWrappingQuotes(res.text || '');
      if (cleaned.length > 0) {
        return {
          translatedPrompt: preserveMentions(raw, cleaned),
          source: 'llm',
          targetLang,
          model: res.model,
        };
      }
    } catch {
      // Surface unavailable gracefully so the UI does not overwrite the user's draft with an identical string.
    }
  }

  return {
    translatedPrompt: raw,
    source: 'unavailable',
    targetLang,
  };
}
