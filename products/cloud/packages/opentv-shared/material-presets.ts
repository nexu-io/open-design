import type { MaterialCategory, MaterialPreset } from './types.ts';

export const MATERIAL_CATEGORY_TABS: Array<{
  id: MaterialCategory;
  label: string;
  labelEn: string;
}> = [
  { id: 'character', label: '角色', labelEn: 'Characters' },
  { id: 'style', label: '风格', labelEn: 'Styles' },
  { id: 'palette', label: '配色', labelEn: 'Palettes' },
  { id: 'composition', label: '构图', labelEn: 'Composition' },
  { id: 'rhythm', label: '节奏', labelEn: 'Rhythm' },
  { id: 'camera', label: '运镜', labelEn: 'Camera' },
];

export const OFFICIAL_MATERIAL_PRESETS: MaterialPreset[] = [
  // ======================== 角色 (Character) ========================
  {
    id: 'char-linye-detective',
    category: 'character',
    name: '林夜 · 赛博雨夜侦探',
    nameEn: 'Lin Ye · Neon Detective',
    description: '黑风衣、湿发、冷峻眼神，右眉骨微疤，适合都市悬疑/赛博短剧男主。',
    promptSnippet:
      'Chinese young man in his late 20s, sharp jawline, subtle scar above right eyebrow, damp black hair, dark tailored trench coat with glowing cyan collar trim, brooding expression',
    promptSnippetZh:
      '27岁东亚青年男性，轮廓锋利，右眉骨细微旧疤，微湿黑色短发，身穿剪裁利落的深黑色长风衣，领口泛着冷青色微光，神情冷峻克制',
    tags: ['短剧男主', '赛博', '悬疑'],
    source: 'official',
    aspectHint: '9:16',
    characterSheet: {
      appearance: '27岁东亚男性，轮廓锋利，湿润黑发，右眉骨细疤',
      wardrobe: '深黑色长风衣，内搭炭灰高领针织，领口微带冷蓝光条',
      voiceStyle: '低沉克制男声，语速偏慢带磁性',
    },
  },
  {
    id: 'char-suwan-hacker',
    category: 'character',
    name: '苏晚 · 霓虹黑客少女',
    nameEn: 'Su Wan · Neon Hacker',
    description: '银灰短发、机能风透明雨衣、冷静敏锐，适合都市/科幻漫剧女主。',
    promptSnippet:
      'East Asian young woman, sleek silver-ash bob hair, translucent techwear rain jacket over black crop top, luminous holographic visor glasses, calm determined gaze',
    promptSnippetZh:
      '22岁东亚青年女性，利落银灰色齐耳短发，外搭半透明机能风防雨外套与黑色战术内搭，佩戴泛光全息目镜，眼神冷静笃定',
    tags: ['漫剧女主', '机能风', '科幻'],
    source: 'official',
    aspectHint: '9:16',
    characterSheet: {
      appearance: '22岁东亚女性，银灰齐耳短发，目光锐利清冷',
      wardrobe: '半透明机能防雨外套，黑色战术内搭，全息目镜',
      voiceStyle: '清冽知性女声，节奏干脆',
    },
  },
  {
    id: 'char-shenqing-sword',
    category: 'character',
    name: '沈清 · 赛博长安剑客',
    nameEn: 'Shen Qing · Cyber ChangAn Swordsman',
    description: '玄墨刺绣唐装、机械义臂、青铜光纹佩剑，国风赛博漫剧核心角色。',
    promptSnippet:
      'Chinese martial hero in dark ink embroidered Tang-style robe with subtle gold circuit patterns, sleek obsidian cybernetic left forearm, holding a bronze-glowing jian sword',
    promptSnippetZh:
      '青年国风剑客，身着玄墨刺绣唐制武服并饰以细密流金电路纹样，左小臂为精密墨金机械义体，手持青铜微光长剑，眉目英挺',
    tags: ['国风赛博', '漫剧', '武侠'],
    source: 'official',
    aspectHint: '9:16',
    characterSheet: {
      appearance: '青年剑客，束高马尾，眉目英挺',
      wardrobe: '玄黑金纹唐制武服，左小臂精密墨金机械义体',
      voiceStyle: '沉稳侠气青年音',
    },
  },
  {
    id: 'char-ceo-ceo',
    category: 'character',
    name: '顾沉 · 都市高冷总裁',
    nameEn: 'Gu Chen · Urban Drama Lead',
    description: '深灰高定西装、金丝眼镜、压迫感十足，适合都市情感反转短剧。',
    promptSnippet:
      'Handsome East Asian man in early 30s, tailored charcoal three-piece suit, thin gold-rimmed glasses, sleek swept-back dark hair, composed commanding aura',
    promptSnippetZh:
      '30岁都市精英男性，利落大背头，佩戴金丝细框眼镜，身着深炭灰高定三件套西装与深酒红真丝领带，神情沉稳极具压迫感',
    tags: ['都市情感', '反转短剧', '现代'],
    source: 'official',
    aspectHint: '9:16',
    characterSheet: {
      appearance: '30岁都市男性，背头，金丝细框眼镜',
      wardrobe: '深炭灰定制西装，深酒红真丝领带',
      voiceStyle: '磁性沉稳低音',
    },
  },

  // ======================== 风格 (Style) ========================
  {
    id: 'style-cinematic-neon',
    category: 'style',
    name: '王家卫霓虹电影感',
    nameEn: 'Cinematic Neon Noir',
    description: '潮湿反光柏油路、35mm胶片颗粒、迷离散景霓虹、强烈情感张力。',
    promptSnippet:
      'cinematic live-action film still, 35mm anamorphic lens, wet asphalt reflections, atmospheric rain mist, subtle film grain, dramatic chiaroscuro lighting',
    promptSnippetZh:
      '电影级真人实拍质感，35mm变形宽银幕镜头，潮湿柏油路面霓虹倒影，细腻雨雾氛围与胶片颗粒，强烈明暗光影对比',
    tags: ['真人短剧', '电影感', '夜景'],
    source: 'official',
  },
  {
    id: 'style-guofeng-cyber-comic',
    category: 'style',
    name: '国风赛博漫剧',
    nameEn: 'Cyber Guofeng Motion Comic',
    description: '锐利工笔线条、玄幻建筑霓虹灯笼、厚涂赛博光影、高辨识漫剧画风。',
    promptSnippet:
      'high-detail Chinese donghua / motion comic illustration, crisp ink linework, Tang dynasty architecture fused with glowing holographic lanterns, dramatic rim light, ultra detailed',
    promptSnippetZh:
      '高精度国风赛博漫剧插画，锐利工笔墨线，唐风飞檐建筑与全息霓虹灯笼交融，强烈轮廓逆光与厚涂细节',
    tags: ['漫剧', '国风', '赛博'],
    source: 'official',
  },
  {
    id: 'style-urban-glossy',
    category: 'style',
    name: '高定都市爽剧质感',
    nameEn: 'Glossy Urban Drama',
    description: '通透皮肤质感、落地窗都市天际线、高级柔光，适合竖屏热播短剧。',
    promptSnippet:
      'high-end modern urban TV drama photography, clean studio softbox key light, luxury penthouse glass backdrop, crisp focus, natural skin texture',
    promptSnippetZh:
      '高定现代都市影视剧摄影质感，干净柔光主灯，落地窗都市天际线背景，通透自然肤质与锐利焦段',
    tags: ['都市短剧', '写实', '竖屏'],
    source: 'official',
  },
  {
    id: 'style-korean-webtoon',
    category: 'style',
    name: '精品条漫厚涂',
    nameEn: 'Premium Webtoon Paint',
    description: '细腻赛璐璐混合厚涂，强高光眼眸与发丝表现，适合恋爱/奇幻漫剧。',
    promptSnippet:
      'premium Korean/Chinese webtoon key art, luminous cel-shaded painterly finish, expressive eyes, flowing hair strands, dramatic bloom highlights',
    promptSnippetZh:
      '精品条漫厚涂主视觉，赛璐璐与细腻厚涂融合，高光眼眸与飘逸发丝细节，唯美光晕高光',
    tags: ['漫剧', '二次元', '唯美'],
    source: 'official',
  },

  // ======================== 配色 (Palette) ========================
  {
    id: 'palette-teal-amber',
    category: 'palette',
    name: '青橙霓虹冷暖撞色',
    nameEn: 'Teal & Amber Neon',
    description: '冷青蓝雨夜基调搭配琥珀暖橙霓虹点缀，极具戏剧冲突。',
    promptSnippet:
      'color palette of deep midnight teal, electric cyan, and warm amber-orange neon accents, high cinematic contrast',
    promptSnippetZh:
      '深邃午夜青蓝与电光青为主调，搭配琥珀暖橙霓虹撞色点缀，高电影感反差色调',
    tags: ['冷暖撞色', '悬疑', '赛博'],
    source: 'official',
    swatchColors: ['#0b1d26', '#16c2d5', '#ff8c38', '#ffd29d'],
  },
  {
    id: 'palette-ink-crimson-gold',
    category: 'palette',
    name: '玄墨赤金',
    nameEn: 'Obsidian Crimson & Gold',
    description: '玄墨黑底衬朱砂红与流金纹路，国风史诗与赛博长安首选配色。',
    promptSnippet:
      'color palette of obsidian ink black, vermilion crimson, and burnished antique gold highlights, rich ceremonial atmosphere',
    promptSnippetZh:
      '玄墨黑底色配朱砂赤红与古铜流金高光，厚重典雅的国风史诗配色',
    tags: ['国风', '漫剧', '史诗'],
    source: 'official',
    swatchColors: ['#111015', '#b8292f', '#e0a94f', '#f4dec2'],
  },
  {
    id: 'palette-champagne-slate',
    category: 'palette',
    name: '香槟冷灰高级感',
    nameEn: 'Champagne & Slate',
    description: '低饱和高级灰与暖香槟金高光，适合都市商战与情感短剧。',
    promptSnippet:
      'sophisticated muted slate gray and warm champagne gold color grading, clean editorial look',
    promptSnippetZh:
      '低饱和冷石板灰与暖香槟金调色，克制干净的杂志级高级质感',
    tags: ['都市', '高级感', '写实'],
    source: 'official',
    swatchColors: ['#1e2229', '#4a5260', '#c7b299', '#f2e8dc'],
  },
  {
    id: 'palette-violet-magenta',
    category: 'palette',
    name: '电光紫夜',
    nameEn: 'Electric Violet Dusk',
    description: '深紫与洋红霓虹营造梦幻悬疑或末世浪漫氛围。',
    promptSnippet:
      'vivid deep violet, ultraviolet mist, and magenta neon edge lighting, dreamy nocturnal palette',
    promptSnippetZh:
      '深紫与紫外光雾交织洋红霓虹边缘光，梦幻而冷冽的午夜氛围色调',
    tags: ['夜景', '幻想', '霓虹'],
    source: 'official',
    swatchColors: ['#160f29', '#5a2ca0', '#e040fb', '#98e2ff'],
  },

  // ======================== 构图 (Composition) ========================
  {
    id: 'comp-vertical-rule-thirds',
    category: 'composition',
    name: '9:16 竖屏三分构图',
    nameEn: '9:16 Vertical Rule of Thirds',
    description: '人物居上三分之一视觉焦点，底部预留字幕安全区，短剧黄金构图。',
    promptSnippet:
      'vertical 9:16 framing, subject positioned in upper-third rule-of-thirds intersection, clean headroom, lower quarter uncluttered for dialogue subtitles',
    promptSnippetZh:
      '9:16 竖屏三分法构图，人物主体居画面上三分之一视觉焦点，顶部留白舒展，底部四分之一干净简洁预留字幕安全区',
    tags: ['竖屏短剧', '字幕安全区'],
    source: 'official',
    aspectHint: '9:16',
  },
  {
    id: 'comp-ots-confrontation',
    category: 'composition',
    name: '过肩对峙镜头',
    nameEn: 'Over-the-Shoulder Confrontation',
    description: '前景虚化肩膀引入对话压迫感，聚焦对手微表情反转。',
    promptSnippet:
      'over-the-shoulder two-shot composition, blurred foreground silhouette framing the speaker in sharp focus, intense dramatic tension',
    promptSnippetZh:
      '过肩双人对峙构图，前景虚化肩部轮廓框住清晰对焦的说话者，强化对话压迫感与戏剧张力',
    tags: ['对话', '冲突', '反转'],
    source: 'official',
  },
  {
    id: 'comp-dutch-suspense',
    category: 'composition',
    name: '荷兰角斜构图',
    nameEn: 'Dutch Angle Suspense',
    description: '12度倾斜地平线制造危机感、失衡感与心理压迫。',
    promptSnippet:
      'subtle 12-degree Dutch tilt composition, diagonal leading lines, psychological tension and urgency',
    promptSnippetZh:
      '12度荷兰角微倾构图，斜向视觉引导线强化失衡感、紧迫感与心理压迫',
    tags: ['悬疑', '高潮', '危机'],
    source: 'official',
  },
  {
    id: 'comp-low-angle-hero',
    category: 'composition',
    name: '低机位仰拍气场',
    nameEn: 'Low-Angle Heroic Frame',
    description: '低角度仰视放大人物气场与高耸建筑纵深，适合打脸/觉醒名场面。',
    promptSnippet:
      'dramatic low-angle upward framing, towering architectural background converging overhead, heroic dominant presence',
    promptSnippetZh:
      '低机位戏剧性仰拍构图，高耸建筑纵深向画面上方汇聚，放大人物强大气场',
    tags: ['爽剧名场面', '气场', '动作'],
    source: 'official',
  },

  // ======================== 节奏 (Rhythm) ========================
  {
    id: 'rhythm-hook-3s',
    category: 'rhythm',
    name: '3秒黄金钩子快剪',
    nameEn: '3s Viral Hook Pacing',
    description: '强动作起手+瞬间定格眼神特写，前3秒锁定完播率。',
    promptSnippet:
      'snappy kinetic motion, sudden dramatic eye-contact pause at climax, high-retention 3-second short-drama hook pacing',
    promptSnippetZh:
      '利落高能快节奏动态，高潮瞬间切入定格眼神对视，黄金3秒强钩子短剧剪辑节奏',
    tags: ['黄金3秒', '开场', '快节奏'],
    source: 'official',
  },
  {
    id: 'rhythm-slow-tension',
    category: 'rhythm',
    name: '慢镜头情绪拉满',
    nameEn: 'Slow-Motion Emotional Beat',
    description: '雨滴/发丝/衣袂缓动，配合内心独白或眼神揭秘。',
    promptSnippet:
      'graceful slow-motion movement, drifting rain droplets and subtle fabric motion, lingering emotional suspense',
    promptSnippetZh:
      '舒缓电影级慢镜头动态，雨滴悬浮飘落、发丝与衣袂轻缓拂动，情绪悬念层层递进',
    tags: ['情感', '独白', '慢动作'],
    source: 'official',
  },
  {
    id: 'rhythm-action-impact',
    category: 'rhythm',
    name: '动作打击顿挫感',
    nameEn: 'Action Impact Beat',
    description: '起势蓄力后骤然爆发，适合武侠/漫剧打斗与追逐场面。',
    promptSnippet:
      'explosive kinetic burst with crisp motion blur, sharp anticipation pose followed by decisive strike',
    promptSnippetZh:
      '凌厉起势蓄力后骤然爆发，伴随干净的动态模糊与果断打击顿挫感',
    tags: ['动作', '漫剧打斗', '爆发'],
    source: 'official',
  },

  // ======================== 相机 (Camera) ========================
  {
    id: 'cam-dolly-in-closeup',
    category: 'camera',
    name: '推近特写 (Dolly In)',
    nameEn: 'Slow Dolly-In Close-up',
    description: '稳定缓慢推进至人物眼部特写，放大微表情与心理震动。',
    promptSnippet:
      'smooth slow dolly-in camera movement closing into an expressive medium close-up, shallow 85mm f/1.4 depth of field',
    promptSnippetZh:
      '稳定缓慢推镜至人物眼部中近景特写，85mm f/1.4 浅景深虚化背景，放大微表情变化',
    tags: ['推镜', '微表情', '特写'],
    source: 'official',
  },
  {
    id: 'cam-orbit-hero',
    category: 'camera',
    name: '环绕弧线运镜 (Orbit)',
    nameEn: 'Dramatic Orbit Arc',
    description: '半环绕人物旋转展示周遭环境变化与觉醒时刻。',
    promptSnippet:
      'cinematic 90-degree orbital camera arc around the subject, parallax background lights sweeping past',
    promptSnippetZh:
      '围绕人物90度弧线环绕运镜，背景光影视差流畅掠过，定格觉醒名场面',
    tags: ['环绕', '觉醒', '名场面'],
    source: 'official',
  },
  {
    id: 'cam-handheld-chase',
    category: 'camera',
    name: '手持呼吸跟拍',
    nameEn: 'Handheld Tracking Follow',
    description: '轻微真实呼吸抖动跟拍主角奔跑或潜行，代入感极强。',
    promptSnippet:
      'immersive handheld tracking shot following closely behind/beside the character, dynamic 35mm wide-angle energy',
    promptSnippetZh:
      '沉浸式手持呼吸跟拍镜头，35mm广角紧随人物奔跑或潜行，临场张力十足',
    tags: ['跟拍', '追逐', '临场感'],
    source: 'official',
  },
  {
    id: 'cam-crane-reveal',
    category: 'camera',
    name: '升降大景揭示 (Crane Up)',
    nameEn: 'Crane Up Establishing Reveal',
    description: '从局部细节拉升展现整座霓虹都市或赛博长安城全貌。',
    promptSnippet:
      'sweeping crane-up camera reveal rising from street-level subject to panoramic glowing skyline',
    promptSnippetZh:
      '大摇臂平稳拉升运镜，从街头人物细节缓缓揭示整座霓虹天际线全景',
    tags: ['空镜', '开篇', '大场面'],
    source: 'official',
  },
];

export function getMaterialPresetPromptSnippet(
  preset: Pick<MaterialPreset, 'promptSnippet' | 'promptSnippetZh'>,
  locale?: string | null,
): string {
  const isZh = typeof locale === 'string' && locale.trim().toLowerCase().startsWith('zh');
  if (isZh && typeof preset.promptSnippetZh === 'string' && preset.promptSnippetZh.trim()) {
    return preset.promptSnippetZh.trim();
  }
  return preset.promptSnippet.trim();
}

export function getMaterialPresetAllSnippets(
  preset: Pick<MaterialPreset, 'promptSnippet' | 'promptSnippetZh'>,
): string[] {
  const out: string[] = [];
  if (preset.promptSnippet?.trim()) out.push(preset.promptSnippet.trim());
  if (preset.promptSnippetZh?.trim() && !out.includes(preset.promptSnippetZh.trim())) {
    out.push(preset.promptSnippetZh.trim());
  }
  return out;
}

export const QUICK_PROMPT_TEMPLATES: Array<{
  id: string;
  label: string;
  modality: 'image' | 'video' | 'script' | 'audio';
  prompt: string;
}> = [
  {
    id: 'qp-short-drama-rain',
    label: '雨夜霓虹对峙开场',
    modality: 'image',
    prompt:
      '雨夜霓虹街头，身穿黑色风衣的冷峻侦探撑伞停步回头，潮湿柏油路面反射青蓝与琥珀霓虹光斑，9:16 电影级短剧首帧',
  },
  {
    id: 'qp-comic-changan',
    label: '赛博长安飞檐剑客',
    modality: 'image',
    prompt:
      '赛博长安夜色，朱雀大街上空全息灯笼矩阵闪烁，玄墨唐装剑客立于飞檐之上，左臂墨金机械义体泛起青铜微光，国风赛博漫剧画风',
  },
  {
    id: 'qp-i2v-dolly',
    label: '推镜+雨丝微风动效',
    modality: 'video',
    prompt:
      '镜头缓慢向人物眼部推近，细密雨丝斜落，风衣下摆与湿发随风轻晃，霓虹倒影在水面微微荡漾，神情从警惕转为震惊',
  },
  {
    id: 'qp-tts-suspense',
    label: '悬疑旁白配音',
    modality: 'audio',
    prompt: '“三年前那场雨夜，失踪的并不是一个人，而是整段被抹去的记忆。”',
  },
];
