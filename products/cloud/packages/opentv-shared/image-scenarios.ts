import type { AspectRatio } from './types.ts';

export type ImageScenarioCategory = 'storyboard' | 'lighting' | 'space' | 'sheet';

export type ImageScenarioIconKey =
  | 'storyboard-blocking'
  | 'storyboard'
  | 'grid-25'
  | 'grid-4'
  | 'clock-3'
  | 'clock-5'
  | 'portrait-texture'
  | 'cinema-lighting'
  | 'panorama-720'
  | 'grid-9'
  | 'char-3view'
  | 'face-3view'
  | 'char-sheet'
  | 'scene-sheet'
  | 'product-sheet';

export interface ImageScenarioPreset {
  id: string;
  category: ImageScenarioCategory;
  icon: ImageScenarioIconKey;
  labelZh: string;
  labelEn: string;
  descriptionZh: string;
  descriptionEn: string;
  promptDirective: string;
  recommendedMode: 'text-to-image' | 'image-to-image';
  recommendedAspectRatio?: AspectRatio;
  isNew?: boolean;
}

export const IMAGE_SCENARIO_SECTIONS: ReadonlyArray<{
  category: ImageScenarioCategory;
  column: 1 | 2;
  labelZh: string;
  labelEn: string;
}> = [
  { category: 'storyboard', column: 1, labelZh: '分镜叙事', labelEn: 'Storyboard & Narrative' },
  { category: 'lighting', column: 1, labelZh: '质感调节', labelEn: 'Texture & Lighting' },
  { category: 'space', column: 2, labelZh: '空间与机位', labelEn: 'Space & Camera Angles' },
  { category: 'sheet', column: 2, labelZh: '设定图', labelEn: 'Design Sheets' },
];

export const IMAGE_SCENARIO_PRESETS: ReadonlyArray<ImageScenarioPreset> = [
  {
    id: 'storyboard-blocking',
    category: 'storyboard',
    icon: 'storyboard-blocking',
    labelZh: '调度故事板',
    labelEn: 'Blocking Storyboard',
    descriptionZh: '包含机位调度箭头与人物站位关系的分镜板',
    descriptionEn: 'Storyboard frames showing actor blocking and camera movement cues',
    promptDirective:
      'multi-panel cinematic blocking storyboard sheet with clear camera movement and actor staging continuity across frames, unified character appearance and lighting',
    recommendedMode: 'image-to-image',
    recommendedAspectRatio: '16:9',
    isNew: true,
  },
  {
    id: 'storyboard-sequence',
    category: 'storyboard',
    icon: 'storyboard',
    labelZh: '故事板',
    labelEn: 'Storyboard',
    descriptionZh: '标准多格叙事分镜，突出镜头景别递进',
    descriptionEn: 'Clean multi-panel narrative storyboard with progressive shot framing',
    promptDirective:
      'clean multi-panel film storyboard grid depicting consecutive narrative beats from wide establishing shot to medium action and expressive close-up',
    recommendedMode: 'text-to-image',
    recommendedAspectRatio: '16:9',
  },
  {
    id: 'storyboard-25-grid',
    category: 'storyboard',
    icon: 'grid-25',
    labelZh: '25宫格连贯分镜',
    labelEn: '25-Grid Sequential Shots',
    descriptionZh: '5×5 高密度连续动作分镜组图，保持角色场景一致',
    descriptionEn: '5x5 high-density continuous shot sequence preserving identity & setting',
    promptDirective:
      '5x5 grid of 25 sequential cinematic film frames showing continuous step-by-step action progression, strict character and environment consistency across every cell',
    recommendedMode: 'image-to-image',
    recommendedAspectRatio: '1:1',
  },
  {
    id: 'storyboard-4-grid',
    category: 'storyboard',
    icon: 'grid-4',
    labelZh: '剧情推演四宫格',
    labelEn: '4-Panel Plot Progression',
    descriptionZh: '2×2 四格剧情起承转合推演画面',
    descriptionEn: '2x2 four-beat narrative progression storyboard',
    promptDirective:
      '2x2 four-panel sequential cinematic storyboard illustrating clear dramatic setup, escalation, turning point, and reaction with consistent character and lighting',
    recommendedMode: 'image-to-image',
    recommendedAspectRatio: '16:9',
  },
  {
    id: 'time-plus-3s',
    category: 'storyboard',
    icon: 'clock-3',
    labelZh: '画面推演 - 3秒后',
    labelEn: 'Scene Progression +3s',
    descriptionZh: '基于当前参考画面自然推演 3 秒后的动作与光影延续',
    descriptionEn: 'Predict the natural action and framing 3 seconds after the reference',
    promptDirective:
      'direct temporal continuation 3 seconds later from the reference frame, maintaining exact subject identity, wardrobe, environment, and lighting while advancing the physical action',
    recommendedMode: 'image-to-image',
  },
  {
    id: 'time-plus-5s',
    category: 'storyboard',
    icon: 'clock-5',
    labelZh: '画面推演 - 5秒后',
    labelEn: 'Scene Progression +5s',
    descriptionZh: '推演 5 秒后的剧情发展与镜头景别变化',
    descriptionEn: 'Predict the dramatic progression and camera shift 5 seconds later',
    promptDirective:
      'cinematic continuation 5 seconds after the reference frame, preserving exact character, outfit, and scene consistency with evolved action, expression, and camera angle',
    recommendedMode: 'image-to-image',
  },
  {
    id: 'portrait-texture',
    category: 'lighting',
    icon: 'portrait-texture',
    labelZh: '人像质感调节',
    labelEn: 'Portrait Skin & Texture',
    descriptionZh: '保留人物特征，增强皮肤微纹理与电影级棚拍质感',
    descriptionEn: 'Refine natural skin pores, micro-textures, and filmic portrait depth',
    promptDirective:
      'editorial cinematic portrait refinement, natural authentic skin micro-texture, subtle specular highlights, fine hair detail, soft directional key light, filmic depth',
    recommendedMode: 'image-to-image',
  },
  {
    id: 'cinema-lighting',
    category: 'lighting',
    icon: 'cinema-lighting',
    labelZh: '电影级光影校正',
    labelEn: 'Cinematic Lighting Grade',
    descriptionZh: '重塑体积光、轮廓逆光与戏剧性明暗对比',
    descriptionEn: 'Re-sculpt volumetric lighting, rim separation, and cinematic contrast',
    promptDirective:
      'cinematic lighting relight, sculpted key and rim light separation, atmospheric volumetric light shafts, balanced shadow roll-off, rich film color grading',
    recommendedMode: 'image-to-image',
  },
  {
    id: 'panorama-720',
    category: 'space',
    icon: 'panorama-720',
    labelZh: '720全景',
    labelEn: '720° Panorama',
    descriptionZh: '生成宽幅全景空间环境图，便于多机位取景',
    descriptionEn: 'Seamless equirectangular / ultra-wide 720° panoramic environment',
    promptDirective:
      'seamless 360-degree equirectangular panoramic environment view, continuous spatial architecture, consistent horizon and ambient lighting across the full panorama',
    recommendedMode: 'text-to-image',
    recommendedAspectRatio: '21:9',
  },
  {
    id: 'multicam-9-grid',
    category: 'space',
    icon: 'grid-9',
    labelZh: '多机位九宫格',
    labelEn: '9-Angle Multi-Cam Grid',
    descriptionZh: '3×3 九宫格同一场景/主体不同机位视角总览',
    descriptionEn: '3x3 multi-camera coverage grid from wide to close-up angles',
    promptDirective:
      '3x3 nine-panel multi-camera coverage sheet of the exact same subject and scene from 9 distinct angles (wide, low angle, high angle, over-the-shoulder, side profile, close-up), strict consistency',
    recommendedMode: 'image-to-image',
    recommendedAspectRatio: '1:1',
  },
  {
    id: 'character-3-view',
    category: 'sheet',
    icon: 'char-3view',
    labelZh: '角色三视图',
    labelEn: 'Character 3-View Turnaround',
    descriptionZh: '正面、侧面、背面标准全身比例三视图',
    descriptionEn: 'Front, side profile, and back full-body turnaround sheet',
    promptDirective:
      'clean character turnaround reference sheet showing full-body front view, side profile view, and back view side-by-side on a neutral studio background, identical proportions and outfit details',
    recommendedMode: 'text-to-image',
    recommendedAspectRatio: '16:9',
  },
  {
    id: 'face-3-view',
    category: 'sheet',
    icon: 'face-3view',
    labelZh: '角色脸部三视图',
    labelEn: 'Face 3-View Sheet',
    descriptionZh: '正面、四分之三侧、正侧面面部特征特写三视图',
    descriptionEn: 'Front, 3/4, and side profile close-up facial reference sheet',
    promptDirective:
      'character facial expression and head turnaround sheet showing close-up front view, 3/4 angle, and side profile on a clean neutral backdrop, consistent facial structure and hair',
    recommendedMode: 'image-to-image',
    recommendedAspectRatio: '16:9',
  },
  {
    id: 'character-concept-sheet',
    category: 'sheet',
    icon: 'char-sheet',
    labelZh: '角色设定图',
    labelEn: 'Character Concept Sheet',
    descriptionZh: '主立绘 + 服装细节 + 表情/配饰拆解设定表',
    descriptionEn: 'Hero pose plus outfit, accessories, and expression callouts',
    promptDirective:
      'production character design concept sheet featuring main standing pose, costume material callouts, close-up expression variants, and signature props on a clean neutral layout',
    recommendedMode: 'text-to-image',
    recommendedAspectRatio: '16:9',
  },
  {
    id: 'scene-concept-sheet',
    category: 'sheet',
    icon: 'scene-sheet',
    labelZh: '场景设定图',
    labelEn: 'Environment Concept Sheet',
    descriptionZh: '建筑结构、氛围主图与关键区域材质设定',
    descriptionEn: 'Establishing environment art with architectural & mood details',
    promptDirective:
      'cinematic environment production design sheet with wide establishing composition, architectural material details, lighting mood key, and spatial depth',
    recommendedMode: 'text-to-image',
    recommendedAspectRatio: '16:9',
  },
  {
    id: 'product-concept-sheet',
    category: 'sheet',
    icon: 'product-sheet',
    labelZh: '产品设定图',
    labelEn: 'Prop / Product Sheet',
    descriptionZh: '核心道具/产品多角度结构与材质拆解图',
    descriptionEn: 'Multi-angle prop & product design breakdown sheet',
    promptDirective:
      'studio product and prop concept design sheet showing hero three-quarter render, orthographic front/side views, and crisp material/surface details on neutral backdrop',
    recommendedMode: 'text-to-image',
    recommendedAspectRatio: '16:9',
  },
];

export function findImageScenario(id?: string): ImageScenarioPreset | undefined {
  if (!id) return undefined;
  return IMAGE_SCENARIO_PRESETS.find((item) => item.id === id);
}

export function applyImageScenarioToPrompt(
  prompt: string,
  scenarioId?: string,
  background?: 'auto' | 'opaque' | 'transparent',
): string {
  const parts: string[] = [];
  const trimmed = prompt.trim();
  const scenario = findImageScenario(scenarioId);

  if (scenario) {
    parts.push(scenario.promptDirective);
  }
  if (trimmed) {
    parts.push(trimmed);
  }
  if (background === 'transparent') {
    const bgNote = 'isolated main subject cleanly on a pure transparent background, no backdrop shadow';
    if (!trimmed.toLowerCase().includes('transparent background')) {
      parts.push(bgNote);
    }
  } else if (background === 'opaque') {
    const bgNote = 'complete cohesive scene background, no transparent cutout';
    if (!trimmed.toLowerCase().includes('cohesive scene background')) {
      parts.push(bgNote);
    }
  }
  return parts.join(', ').trim();
}
