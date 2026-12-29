import type { CuratedAdTemplate } from './curatedAdTemplates';
import suiteAuraDetailArt from './ad-templates/suite-aura-detail.webp';
import suiteAuraFilmArt from './ad-templates/suite-aura-film.webp';
import suiteAuraPageArt from './ad-templates/suite-aura-page.webp';
import suiteBiomeDetailArt from './ad-templates/suite-biome-detail.webp';
import suiteBiomeFilmArt from './ad-templates/suite-biome-film.webp';
import suiteBiomePageArt from './ad-templates/suite-biome-page.webp';
import suiteSolisDetailArt from './ad-templates/suite-solis-detail.webp';
import suiteSolisFilmArt from './ad-templates/suite-solis-film.webp';
import suiteSolisPageArt from './ad-templates/suite-solis-page.webp';
import sEspressoPourArt from './ad-templates/curated-s-espresso-pour.webp';
import sLinenEditorialArt from './ad-templates/curated-s-linen-editorial.webp';
import sPetCarryArt from './ad-templates/curated-s-pet-carry.webp';
import sPourOverArt from './ad-templates/curated-s-pour-over.webp';
import sCourtToteArt from './ad-templates/curated-s-court-tote.webp';
import sCameraMacroArt from './ad-templates/curated-s-camera-macro.webp';
import sTitaniumFlaskArt from './ad-templates/curated-s-titanium-flask.webp';
import sPeptideCreamArt from './ad-templates/curated-s-peptide-cream.webp';
import sSmartRingArt from './ad-templates/curated-s-smart-ring.webp';
import sOliveOilArt from './ad-templates/curated-s-olive-oil.webp';
import sCandleTrioArt from './ad-templates/curated-s-candle-trio.webp';
import sAluminumLuggageArt from './ad-templates/curated-s-aluminum-luggage.webp';
import sMatchaKitArt from './ad-templates/curated-s-matcha-kit.webp';
import sEyewearCaseArt from './ad-templates/curated-s-eyewear-case.webp';
import sFragranceDuoArt from './ad-templates/curated-s-fragrance-duo.webp';
import sLampPageArt from './ad-templates/curated-s-lamp-page.webp';
import sPerfumeFilmArt from './ad-templates/curated-s-perfume-film.webp';
import sCoffeePageArt from './ad-templates/curated-s-coffee-page.webp';
import sSpeakerFilmArt from './ad-templates/curated-s-speaker-film.webp';
import sEyewearFilmArt from './ad-templates/curated-s-eyewear-film.webp';

export type MarketingStageId = 'acquire' | 'convert' | 'promo' | 'launch';

/** Newly crafted S-tier flagship templates (widescreen landing pages, cinema frames & macro callouts). */
export const flagshipSuiteTemplates: readonly CuratedAdTemplate[] = [
  {
    id: 'suite-solis-page',
    brand: 'SOLIS',
    category: 'brand-launch',
    badgeZh: '独立站首屏',
    badgeEn: 'LANDING PAGE',
    funnelStageZh: '护肤品牌官网 · 首屏转化布局',
    funnelStageEn: 'Skincare DTC hero page',
    titleZh: 'SOLIS · 暖石光影独立站首屏',
    titleEn: 'SOLIS · Warm Stone DTC Hero Page',
    subZh: '大牌编辑感留白 + 价格锚点与三步护肤图标，兼顾高级审美与高转化。',
    subEn: 'Editorial warm beige DTC landing page pairing frosted glass hero bottles with clean pricing.',
    poster: suiteSolisPageArt,
    aspect: '3:4',
    scenarioId: 'black-friday',
    createModality: 'image',
    promptZh: '奢侈极简护肤品牌独立站首屏网页视觉，暖米色洞石光影背景，左侧清晰主标与价格转化按钮，右侧磨砂玻璃精华套装静物大片。',
    promptEn: 'Minimalist luxury skincare DTC website hero in warm champagne beige and sunlit travertine with frosted glass bottles.',
  },
  {
    id: 'suite-solis-detail',
    brand: 'SOLIS',
    category: 'product-ads',
    badgeZh: '成分精修',
    badgeEn: 'DETAIL MACRO',
    funnelStageZh: '质感微距 · 成分卖点直出',
    funnelStageEn: 'Texture macro & actives callout',
    titleZh: 'SOLIS · 滴管精华质感与成分引线',
    titleEn: 'SOLIS · Serum Dropper & Actives Callout',
    subZh: '珍珠精华滴落微距 + 克制极细引线，让核心成分与肤感一眼可信。',
    subEn: 'Frosted dropper bottle with pearlescent serum drop and crisp editorial ingredient callouts.',
    poster: suiteSolisDetailArt,
    aspect: '3:4',
    scenarioId: 'black-friday',
    createModality: 'image',
    promptZh: '暖阳洞石上的磨砂玻璃滴管精华静物特写，旁配珠光凝露质地与极简细引线标注核心成分。',
    promptEn: 'Warm sunlit travertine macro of frosted glass serum dropper with pearlescent texture and thin editorial callouts.',
  },
  {
    id: 'suite-solis-film',
    brand: 'SOLIS',
    category: 'brand-launch',
    badgeZh: '商业短片',
    badgeEn: 'BRAND FILM',
    funnelStageZh: '16:9 品牌短片 · 晨间光影氛围',
    funnelStageEn: '16:9 sunlit skincare commercial',
    titleZh: 'SOLIS · 晨间护肤仪式电影帧',
    titleEn: 'SOLIS · Morning Ritual Film Still',
    subZh: '电影宽银幕构图 + 暖窗阴影与水波微光，适合官网头图与品牌 TCV。',
    subEn: 'Widescreen 16:9 skincare film still on travertine vanity tray with golden-hour shadows.',
    poster: suiteSolisFilmArt,
    aspect: '3:4',
    scenarioId: 'motion-full-chain',
    createModality: 'video',
    promptZh: '16:9 奢侈美妆商业广告短片画面，暖金色晨窗光影洒在洞石托盘的磨砂玻璃护肤瓶上，克制衬线体片名。',
    promptEn: 'Cinematic 16:9 luxury skincare commercial frame with golden-hour shadows on frosted glass bottles.',
  },
  {
    id: 'suite-biome-page',
    brand: 'BIOME',
    category: 'brand-launch',
    badgeZh: '独立站首屏',
    badgeEn: 'LANDING PAGE',
    funnelStageZh: '北欧极简官网 · 实测订阅转化',
    funnelStageEn: 'Clinical wellness DTC page',
    titleZh: 'BIOME · 北欧极简健康品独立站',
    titleEn: 'BIOME · Scandinavian Wellness DTC Page',
    subZh: '暖象牙白 + 森林墨绿视觉系统，用克制衬线大标与订阅切卡建立专业信任。',
    subEn: 'Scandinavian ivory and forest-green wellness storefront with subscription pricing and apothecary hero.',
    poster: suiteBiomePageArt,
    aspect: '3:4',
    scenarioId: 'design-full-chain',
    createModality: 'image',
    promptZh: '北欧极简健康消费品独立站首屏，暖象牙白背景配深森林绿字体与订阅按钮，右侧深绿磨砂药瓶静物大片。',
    promptEn: 'Scandinavian clinical wellness website hero on warm ivory with deep forest green typography and dark glass jar.',
  },
  {
    id: 'suite-biome-detail',
    brand: 'BIOME',
    category: 'product-ads',
    badgeZh: '专业背书',
    badgeEn: 'CLINICAL SPEC',
    funnelStageZh: '成分拆解 · 临床信任感主图',
    funnelStageEn: 'Clinical detail & capsule proof',
    titleZh: 'BIOME · 墨绿药瓶与胶囊卖点解剖',
    titleEn: 'BIOME · Apothecary Jar & Capsule Detail',
    subZh: '高质感瓶身 + 真实半透胶囊微距 + 极简深绿引线，告别廉价塑料图表。',
    subEn: 'Matte forest-green apothecary jar with translucent botanical capsules and refined clinical callouts.',
    poster: suiteBiomeDetailArt,
    aspect: '3:4',
    scenarioId: 'design-full-chain',
    createModality: 'image',
    promptZh: '暖象牙白石面上的深森林绿磨砂药瓶与两粒半透植物胶囊，搭配极简深绿临床卖点引线。',
    promptEn: 'Warm ivory limestone flat-lay of matte dark green apothecary jar, botanical capsules, and minimal forest-green callouts.',
  },
  {
    id: 'suite-biome-film',
    brand: 'BIOME',
    category: 'brand-launch',
    badgeZh: '商业短片',
    badgeEn: 'BRAND FILM',
    funnelStageZh: '16:9 晨间仪式 · 生活方式短片',
    funnelStageEn: '16:9 morning ritual film frame',
    titleZh: 'BIOME · 晨光厨房仪式感短片',
    titleEn: 'BIOME · Morning Ritual Commercial Still',
    subZh: '自然窗光与水杯焦散光斑，轻松塑造高客单健康品牌日常联想。',
    subEn: 'Sunlit travertine counter with dark green jar, ribbed water glass, and serene morning shadows.',
    poster: suiteBiomeFilmArt,
    aspect: '3:4',
    scenarioId: 'motion-full-chain',
    createModality: 'video',
    promptZh: '16:9 北欧晨光厨房短片画面，深绿磨砂药瓶静置在洞石台面与波纹玻璃水杯旁，克制极简排版。',
    promptEn: '16:9 Scandinavian morning commercial frame of dark green apothecary jar beside ribbed water glass on travertine.',
  },
  {
    id: 'suite-aura-page',
    brand: 'AURA PRO',
    category: 'brand-launch',
    badgeZh: '发布会官网',
    badgeEn: 'LAUNCH PAGE',
    funnelStageZh: '深色旗舰官网 · 3C 硬件首发',
    funnelStageEn: 'Dark flagship 3C launch page',
    titleZh: 'AURA PRO · 深色工业旗舰首发官网',
    titleEn: 'AURA PRO · Dark Flagship Launch Page',
    subZh: 'Apple / Nothing 级深黑工业官网首屏，精准参数胶囊 + 金属轮廓光主图。',
    subEn: 'Obsidian dark flagship hardware launch webpage with crisp spec pills and rim-lit aluminum headphones.',
    poster: suiteAuraPageArt,
    aspect: '3:4',
    scenarioId: 'design-full-chain',
    createModality: 'image',
    promptZh: '极简深色 3C 旗舰耳机官网首发页，左侧大标题、核心参数胶囊与纯白预购按钮，右侧金属拉丝耳机轮廓光大片。',
    promptEn: 'Obsidian dark-mode 3C flagship product launch website featuring brushed silver headphones and crisp white CTA.',
  },
  {
    id: 'suite-aura-detail',
    brand: 'AURA PRO',
    category: 'product-ads',
    badgeZh: '工艺微距',
    badgeEn: 'CNC MACRO',
    funnelStageZh: '工业设计特写 · 高客单质感',
    funnelStageEn: 'Industrial CNC craft macro',
    titleZh: 'AURA PRO · CNC 铝材声学结构特写',
    titleEn: 'AURA PRO · CNC Aluminum Acoustic Macro',
    subZh: '超微距金属拉丝铰链与声学网罩，用 Apple 级工业摄影撑起高定价。',
    subEn: 'Macro industrial photography of CNC brushed aluminum hinge, acoustic mesh, and minimal white callouts.',
    poster: suiteAuraDetailArt,
    aspect: '3:4',
    scenarioId: 'design-full-chain',
    createModality: 'image',
    promptZh: '深黑影棚冷光下的高端头戴耳机超微距工业特写，展示 CNC 拉丝铝合金铰链、声学网罩与极细白色参数引线。',
    promptEn: 'Obsidian studio macro of CNC brushed aluminum headphone hinge and acoustic mesh with thin white callouts.',
  },
  {
    id: 'suite-aura-film',
    brand: 'AURA PRO',
    category: 'brand-launch',
    badgeZh: '商业大片',
    badgeEn: 'HERO FILM',
    funnelStageZh: '16:9 暗调桌搭 · 旗舰宣传片',
    funnelStageEn: '16:9 flagship commercial still',
    titleZh: 'AURA PRO · 暗调专注桌搭宣传片',
    titleEn: 'AURA PRO · Engineered For Focus Film',
    subZh: '胡桃木桌面 + 冷调暮色轮廓光，3C 旗舰发布会主视频标准画质。',
    subEn: 'Anamorphic widescreen dark walnut desk commercial frame with cool metallic rim lighting.',
    poster: suiteAuraFilmArt,
    aspect: '3:4',
    scenarioId: 'motion-full-chain',
    createModality: 'video',
    promptZh: '16:9 旗舰无线耳机暗调商业广告电影帧，金属拉丝耳机静置在胡桃木极简桌面，冷调轮廓光与克制白色标题。',
    promptEn: 'Anamorphic 16:9 dark commercial film frame of brushed silver headphones on walnut architectural desk.',
  },
  // --- 20 Newly Commissioned S-Tier Editorial Masterpieces ---
  {
    id: 'curated-s-espresso-pour',
    brand: 'CREMA',
    category: 'talking-head',
    badgeZh: '生活方式',
    badgeEn: 'LIFESTYLE',
    funnelStageZh: '晨间意式萃取 · 家电氛围种草',
    funnelStageEn: 'Milanese morning espresso ritual',
    titleZh: 'CREMA · 暖阳洞石浓缩萃取大片',
    titleEn: 'CREMA · Milanese Morning Espresso',
    subZh: '米兰极简公寓晨光与拉丝不锈钢咖啡机萃取瞬间，家电高客单种草标杆。',
    subEn: 'Sunlit travertine Milanese counter with brushed steel espresso machine pulling golden crema.',
    poster: sEspressoPourArt,
    aspect: '3:4',
    scenarioId: 'black-friday',
    createModality: 'image',
    promptZh: '米兰极简洞石厨房晨光中，拉丝不锈钢意式咖啡机萃出金黄油脂浓缩咖啡流入双层玻璃杯，Kinfolk 杂志静物摄影。',
    promptEn: 'Kinfolk-style editorial shot of brushed stainless espresso machine pulling golden crema on sunlit travertine.',
  },
  {
    id: 'curated-s-linen-editorial',
    brand: 'SORA',
    category: 'talking-head',
    badgeZh: '服饰画报',
    badgeEn: 'LOOKBOOK',
    funnelStageZh: '地中海亚麻造型 · 轻奢服饰种草',
    funnelStageEn: 'Quiet-luxury linen lookbook',
    titleZh: 'SORA · 地中海灰泥墙亚麻画报',
    titleEn: 'SORA · Mallorca Sunlit Linen Editorial',
    subZh: 'The Row / Toteme 级松弛剪裁与棕榈叶自然投影，适合设计师服饰上新。',
    subEn: 'Tailored ivory heavyweight linen overshirt against sunlit Mallorca limewash wall and palm shadows.',
    poster: sLinenEditorialArt,
    aspect: '3:4',
    scenarioId: 'motion-full-chain',
    createModality: 'image',
    promptZh: '静奢极简服饰画报，模特身着重磅米白亚麻衬衫立于马略卡暖阳灰泥墙前，柔和棕榈叶光影与胶片颗粒。',
    promptEn: 'Quiet-luxury fashion editorial of heavyweight ivory linen shirt against sunlit limewash wall with palm shadows.',
  },
  {
    id: 'curated-s-pet-carry',
    brand: 'MONDO',
    category: 'talking-head',
    badgeZh: '萌宠奢护',
    badgeEn: 'PET LUXURY',
    funnelStageZh: '巴黎街拍遛宠 · 宠物轻奢种草',
    funnelStageEn: 'Parisian luxury pet editorial',
    titleZh: 'MONDO · 巴黎石板路皮质项圈街拍',
    titleEn: 'MONDO · Parisian Leather Pet Carry',
    subZh: '意式灵缇 + 鞍棕色头层牛皮项圈与黄铜牵引，用时装街拍质感重塑宠物类目。',
    subEn: 'Italian greyhound in saddle-tan full-grain leather collar and brass leash on sunlit Paris cobblestones.',
    poster: sPetCarryArt,
    aspect: '3:4',
    scenarioId: 'black-friday',
    createModality: 'image',
    promptZh: '午后巴黎石板路胶片感街拍，灵缇犬佩戴鞍棕色头层皮项圈与黄铜牵引绳，旁配深灰羊毛西裤与黑乐福鞋。',
    promptEn: 'Warm 35mm Parisian street editorial of Italian greyhound in saddle-tan leather collar and brass leash.',
  },
  {
    id: 'curated-s-pour-over',
    brand: 'KILN',
    category: 'talking-head',
    badgeZh: '手冲美学',
    badgeEn: 'CRAFT RITUAL',
    funnelStageZh: '第一视角手冲 · 器物情绪种草',
    funnelStageEn: 'First-person ceramic pour-over',
    titleZh: 'KILN · 晨光粗陶手冲咖啡仪式',
    titleEn: 'KILN · Handcrafted Pour-Over Morning',
    subZh: '哑光黑手冲壶注水与热气氤氲特写，器物、咖啡豆与家居品牌极佳种草图。',
    subEn: 'Overhead morning light pouring from matte-black kettle into speckled cream ceramic dripper on oak.',
    poster: sPourOverArt,
    aspect: '3:4',
    scenarioId: 'black-friday',
    createModality: 'image',
    promptZh: '日式 Kinfolk 俯拍手冲咖啡场景，哑光黑细嘴壶向米白粗陶滤杯注水，橡木台面晨光与细腻蒸汽。',
    promptEn: 'Japanese Kinfolk overhead pour-over scene with matte-black kettle, speckled ceramic dripper, and morning steam.',
  },
  {
    id: 'curated-s-court-tote',
    brand: 'COURT 04',
    category: 'talking-head',
    badgeZh: '网球老钱风',
    badgeEn: 'COURT CLUB',
    funnelStageZh: '红土球场静物 · 运动轻奢种草',
    funnelStageEn: 'Clay court lifestyle seeding',
    titleZh: 'COURT 04 · 红土球场帆布皮质托特',
    titleEn: 'COURT 04 · Golden Hour Tennis Club Tote',
    subZh: 'Aimé Leon Dore 式复古网球俱乐部光影，把帆布包与运动装备拍出溢价感。',
    subEn: 'Structured cream canvas and forest-green leather club tote beside vintage racquet on terracotta clay court.',
    poster: sCourtToteArt,
    aspect: '3:4',
    scenarioId: 'black-friday',
    createModality: 'image',
    promptZh: '落日红土网球场长椅静物大片，米白重磅帆布配墨绿皮边托特包、哑光黑球拍与华夫格白毛巾，复古高级光影。',
    promptEn: 'Golden-hour clay tennis court lifestyle still of cream canvas and forest-green leather club tote.',
  },
  {
    id: 'curated-s-camera-macro',
    brand: 'M-01',
    category: 'product-ads',
    badgeZh: '工业微距',
    badgeEn: 'OPTICAL CNC',
    funnelStageZh: '精密工艺剖析 · 旗舰 3C 转化',
    funnelStageEn: 'Precision optical hardware macro',
    titleZh: 'M-01 · 银铝旁轴与黄铜拨盘特写',
    titleEn: 'M-01 · Rangefinder CNC & Brass Macro',
    subZh: '深黑影棚冷光 + 35mm 镜头刻度与滚花黄铜拨盘引线，高客单影像器材标杆。',
    subEn: 'Obsidian macro of milled silver rangefinder lens barrel and knurled brass dial with ultra-thin callouts.',
    poster: sCameraMacroArt,
    aspect: '3:4',
    scenarioId: 'design-full-chain',
    createModality: 'image',
    promptZh: '深黑影棚冷光下的极简银色旁轴相机超微距特写，清晰呈现滚花黄铜拨盘、镜头刻度与极细白色参数引线。',
    promptEn: 'Obsidian studio macro of milled silver rangefinder camera and brass dial with razor-thin white technical callouts.',
  },
  {
    id: 'curated-s-titanium-flask',
    brand: 'VESSL',
    category: 'product-ads',
    badgeZh: '材质背书',
    badgeEn: 'MATERIAL SPEC',
    funnelStageZh: '五级纯钛微距 · 户外器物转化',
    funnelStageEn: 'Grade-5 titanium spec hero',
    titleZh: 'VESSL · 火山岩纯钛保温瓶参数图',
    titleEn: 'VESSL · Grade-5 Titanium Vessel Macro',
    subZh: '湿润黑火山岩 + 拉丝纯钛水珠与克制三行规格，高端水杯/户外硬件直出高转化。',
    subEn: 'Raw brushed titanium flask on wet volcanic slate with fine condensation and thin editorial spec lines.',
    poster: sTitaniumFlaskArt,
    aspect: '3:4',
    scenarioId: 'design-full-chain',
    createModality: 'image',
    promptZh: '湿润暗黑火山岩上的拉丝五级纯钛圆柱水瓶，表面细密冷露水珠，建筑感冷轮廓光配极简白色三行参数引线。',
    promptEn: 'Brushed Grade-5 titanium cylindrical flask on wet volcanic slate with rim lighting and thin white spec callouts.',
  },
  {
    id: 'curated-s-peptide-cream',
    brand: 'LUMIÈRE',
    category: 'product-ads',
    badgeZh: '质地微距',
    badgeEn: 'TEXTURE MACRO',
    funnelStageZh: '丝绒面霜肌理 · 贵妇护肤转化',
    funnelStageEn: 'Whipped peptide cream texture',
    titleZh: 'LUMIÈRE · 雪花石霜瓶与胜肽质地',
    titleEn: 'LUMIÈRE · Whipped Peptide Cream Macro',
    subZh: '1:1 极简方图，磨砂玻璃面霜罐配雕塑感珠光膏体，让贵妇护肤质地触手可及。',
    subEn: 'Square sunlit travertine macro of frosted alabaster cream jar beside sculptural pearl-white peptide swirl.',
    poster: sPeptideCreamArt,
    aspect: '3:4',
    scenarioId: 'black-friday',
    createModality: 'image',
    promptZh: '1:1 阳光洞石微距大片，打开的雪花石磨砂玻璃面霜罐旁配雕塑感丝绒珠光膏体抹痕与极简成分引线。',
    promptEn: 'Square travertine macro of open frosted alabaster cream jar with sculptural pearl cream swirl and minimal callouts.',
  },
  {
    id: 'curated-s-smart-ring',
    brand: 'HALO ONE',
    category: 'product-ads',
    badgeZh: '穿戴硬件',
    badgeEn: 'WEARABLE CNC',
    funnelStageZh: '2.6g 钛金指环 · 传感器微距转化',
    funnelStageEn: 'Titanium smart ring sensor macro',
    titleZh: 'HALO ONE · 黑曜石台座钛金智能戒',
    titleEn: 'HALO ONE · Brushed Titanium Smart Ring',
    subZh: '1:1 暗黑棱镜台座 + 戒指内壁蓝宝石光学传感器细节，科技穿戴质感拉满。',
    subEn: 'Square obsidian plinth macro of brushed titanium smart ring revealing inner sapphire optical sensor and crisp callouts.',
    poster: sSmartRingArt,
    aspect: '3:4',
    scenarioId: 'design-full-chain',
    createModality: 'image',
    promptZh: '1:1 暗黑黑曜石镜面台座上的拉丝钛金智能戒指直立微距，露出内侧蓝宝石光学传感器微光与极细白色参数标注。',
    promptEn: 'Square obsidian glass plinth macro of brushed titanium smart ring with inner optical sensor glint and white callouts.',
  },
  {
    id: 'curated-s-olive-oil',
    brand: 'OLEA',
    category: 'product-ads',
    badgeZh: '庄园食品',
    badgeEn: 'ARTISANAL FOOD',
    funnelStageZh: '冷榨流光倾倒 · 精品食饮转化',
    funnelStageEn: 'Estate harvest culinary hero',
    titleZh: 'OLEA · 橄榄陶瓶早摘冷榨倾倒大片',
    titleEn: 'OLEA · Single-Estate Olive Oil Pour',
    subZh: 'Flamingo Estate 级地中海阳光与金黄油光弧线，让精品食品与调味品溢价翻倍。',
    subEn: 'Sunlit limestone tabletop with matte forest-green ceramic bottle pouring luminous golden olive oil onto sourdough.',
    poster: sOliveOilArt,
    aspect: '3:4',
    scenarioId: 'black-friday',
    createModality: 'image',
    promptZh: '地中海阳光石灰岩桌面，哑光深橄榄绿陶瓶倾倒出通透金黄特级初榨橄榄油淋在酸面包上，克制深绿细引线标注早摘冷榨。',
    promptEn: 'Sunlit Mediterranean limestone editorial of matte olive stoneware bottle pouring golden olive oil onto sourdough.',
  },
  {
    id: 'curated-s-candle-trio',
    brand: 'CINDER',
    category: 'ecommerce',
    badgeZh: '节日礼盒',
    badgeEn: 'GIFT EDITION',
    funnelStageZh: '三支装香薰礼盒 · 高客单礼赠逼单',
    funnelStageEn: 'Architectural 3-candle gift box',
    titleZh: 'CINDER · 洞石三支琥珀香薰礼盒',
    titleEn: 'CINDER · Smoked-Amber Candle Trio Box',
    subZh: 'Diptyque / Byredo 级磁吸象牙白礼盒 + 丝带窗影，节日礼赠与限时大促核心主图。',
    subEn: 'Open matte-ivory magnetic box on sunlit travertine holding three smoked-amber glass candles with silk ribbon.',
    poster: sCandleTrioArt,
    aspect: '3:4',
    scenarioId: 'black-friday',
    createModality: 'image',
    promptZh: '阳光洞石上的敞开式象牙白磁吸礼盒，内含三支烟熏琥珀玻璃香薰蜡烛与米色真丝飘带，顶部极简衬线标 CINDER SET OF 3。',
    promptEn: 'Sunlit travertine luxury gift box holding three smoked-amber glass candles with sand silk ribbon.',
  },
  {
    id: 'curated-s-aluminum-luggage',
    brand: 'AERO 01',
    category: 'ecommerce',
    badgeZh: '奢旅单品',
    badgeEn: 'LUXURY TRAVEL',
    funnelStageZh: '铝镁登机箱 · 建筑光影大促主图',
    funnelStageEn: 'Architectural aluminum carry-on',
    titleZh: 'AERO 01 · 洞石阶梯铝镁登机箱大片',
    titleEn: 'AERO 01 · Grooved Aluminum Carry-On',
    subZh: 'Rimowa 式建筑阶梯晨光与拉丝金属沟槽质感，直接拉高箱包出行品牌档次。',
    subEn: 'Grooved brushed-silver anodized aluminum carry-on on travertine marble steps in crisp golden morning light.',
    poster: sAluminumLuggageArt,
    aspect: '3:4',
    scenarioId: 'black-friday',
    createModality: 'image',
    promptZh: '金色晨光下的洞石建筑阶梯上静置一只拉丝银色条纹铝镁合金登机箱，清晰斜角投影，顶部克制衬线体 AERO 01 ARCHIVE EDITION。',
    promptEn: 'Grooved brushed-silver aluminum carry-on suitcase on sunlit travertine steps with crisp diagonal shadow.',
  },
  {
    id: 'curated-s-matcha-kit',
    brand: 'UJI NO.4',
    category: 'ecommerce',
    badgeZh: '茶道礼组',
    badgeEn: 'RITUAL SET',
    funnelStageZh: '1:1 茶道套装 · 礼赠高转化主图',
    funnelStageEn: 'Ceremonial matcha gifting flat-lay',
    titleZh: 'UJI NO.4 · 京都抹茶茶道礼盒平铺',
    titleEn: 'UJI NO.4 · Ceremonial Matcha Gift Set',
    subZh: '1:1 暖砂岩俯拍，哑光黑茶罐、手削茶筅与翡翠抹茶沫，高端茶饮套组标准构图。',
    subEn: 'Square sandstone overhead flat-lay of matte-black matcha tin, bamboo chasen whisk, ceramic bowl, and brass scoop.',
    poster: sMatchaKitArt,
    aspect: '3:4',
    scenarioId: 'black-friday',
    createModality: 'image',
    promptZh: '1:1 暖砂岩台面俯拍京都抹茶礼盒套装，哑光黑圆柱茶罐、手工竹茶筅、黑陶茶碗内翡翠色绵密抹茶沫与黄铜茶勺。',
    promptEn: 'Square warm sandstone flat-lay of matte-black matcha tin, bamboo whisk, ceramic chawan with frothy jade matcha, and brass scoop.',
  },
  {
    id: 'curated-s-eyewear-case',
    brand: 'VERA',
    category: 'ecommerce',
    badgeZh: '配饰礼袋',
    badgeEn: 'ACCESSORIES',
    funnelStageZh: '玳瑁镜与皮套 · 轻奢配饰转化图',
    funnelStageEn: 'Acetate eyewear & leather pouch',
    titleZh: 'VERA · 玳瑁墨镜与荔枝纹皮套静物',
    titleEn: 'VERA · Tortoiseshell Eyewear & Pouch',
    subZh: 'Celine 式洞石窗影静物构图，兼顾墨镜本体与配套皮套礼赠价值呈现。',
    subEn: 'Sculpted dark tortoiseshell acetate sunglasses resting half-out of tan pebbled leather pouch on sunlit travertine.',
    poster: sEyewearCaseArt,
    aspect: '3:4',
    scenarioId: 'black-friday',
    createModality: 'image',
    promptZh: '阳光洞石台面静物，复古玳瑁板材墨镜半露于焦糖棕荔枝纹软皮收纳袋中，清晰窗框光影，顶部克制衬线标 VERA SUMMER EDIT。',
    promptEn: 'Sunlit travertine still life of dark tortoiseshell sunglasses emerging from tan pebble leather pouch with architectural shadow.',
  },
  {
    id: 'curated-s-fragrance-duo',
    brand: 'SABLE',
    category: 'ecommerce',
    badgeZh: '日夜双支装',
    badgeEn: 'DUO OFFER',
    funnelStageZh: '日夜香氛组合 · 客单价翻倍套组',
    funnelStageEn: 'Day & night fragrance duo bundle',
    titleZh: 'SABLE · 日夜双瓶石灰岩香氛套组',
    titleEn: 'SABLE · 08:00 & 22:00 Fragrance Duo',
    subZh: '用「08:00 晨光 + 22:00 暮色」双瓶组合自然拉升连带客单，极简高级零廉价感。',
    subEn: 'Two thick-glass minimalist perfume bottles (pale amber 08:00 and smoky cognac 22:00) on stepped limestone plinths.',
    poster: sFragranceDuoArt,
    aspect: '3:4',
    scenarioId: 'black-friday',
    createModality: 'image',
    promptZh: '错落暖石灰岩石阶上陈列两瓶厚底极简玻璃香水，浅琥珀 08:00 与深烟熏 22:00，黄金侧光投影与极简标题 SABLE THE DUO。',
    promptEn: 'Two thick-glass minimalist perfume bottles (08:00 pale amber and 22:00 smoky cognac) on stepped sunlit limestone plinths.',
  },
  {
    id: 'curated-s-lamp-page',
    brand: 'LUMA',
    category: 'brand-launch',
    badgeZh: '独立站首屏',
    badgeEn: 'LANDING PAGE',
    funnelStageZh: '16:9 工业灯具官网 · 极简独立站',
    funnelStageEn: '16:9 architectural lamp DTC site',
    titleZh: 'LUMA · 包豪斯台灯 16:9 官网首屏',
    titleEn: 'LUMA · Architectural Lamp DTC Hero',
    subZh: 'Dieter Rams / Framer 级暖灰极简官网布局，工业设计与家居品牌首发标杆。',
    subEn: 'Minimalist Scandinavian desktop browser mockup featuring cantilevered aluminum task lamp on concrete.',
    poster: sLampPageArt,
    aspect: '3:4',
    scenarioId: 'design-full-chain',
    createModality: 'image',
    promptZh: '16:9 北欧极简工业设计官网首屏截图，浅暖灰界面左侧清晰主标 LUMA 02 与黑色订购按钮，右侧银铝悬臂台灯暖光静物。',
    promptEn: 'Minimalist 16:9 Scandinavian desktop website mockup for brushed aluminum cantilevered desk lamp on pale concrete.',
  },
  {
    id: 'curated-s-perfume-film',
    brand: 'AMBRE NOIR',
    category: 'brand-launch',
    badgeZh: '电影大片',
    badgeEn: 'CINEMA FILM',
    funnelStageZh: '16:9 暗黑玄武岩 · 奢华香氛短片',
    funnelStageEn: '16:9 dark basalt fragrance film',
    titleZh: 'AMBRE NOIR · 玄武岩金雾香氛电影帧',
    titleEn: 'AMBRE NOIR · Volcanic Mist Film Still',
    subZh: '戛纳商业广告级暗黑明暗对比与逆光金雾，适合高端香氛/酒类品牌 TCV。',
    subEn: 'Anamorphic 16:9 commercial still of faceted dark amber flacon on wet basalt stone in backlit golden mist.',
    poster: sPerfumeFilmArt,
    aspect: '3:4',
    scenarioId: 'motion-full-chain',
    createModality: 'video',
    promptZh: '16:9 宽银幕奢侈香氛电影广告帧，深琥珀棱面玻璃香水瓶立于湿润黑玄武岩上，逆光金色轻雾缭绕，左侧优雅衬线片名 AMBRE NOIR。',
    promptEn: 'Anamorphic 16:9 luxury fragrance commercial still on wet basalt stone with backlit golden mist and serif title.',
  },
  {
    id: 'curated-s-coffee-page',
    brand: 'ROASTERY 09',
    category: 'brand-launch',
    badgeZh: '订阅官网',
    badgeEn: 'SUBSCRIPTION DTC',
    funnelStageZh: '16:9 精品咖啡官网 · 订阅转化页',
    funnelStageEn: '16:9 specialty coffee DTC page',
    titleZh: 'ROASTERY 09 · 精品咖啡订阅官网首屏',
    titleEn: 'ROASTERY 09 · Single Origin DTC Page',
    subZh: 'Blue Bottle / Fellow 级骨白与浓缩棕独立站首屏，突出风味笔记与周期订阅转化。',
    subEn: 'Warm bone-white and espresso-brown desktop website mockup for single-origin coffee bean subscription.',
    poster: sCoffeePageArt,
    aspect: '3:4',
    scenarioId: 'design-full-chain',
    createModality: 'image',
    promptZh: '16:9 精品咖啡独立站订阅官网首屏，骨白底色配浓缩深棕大标题与订阅按钮，右侧暖阳橡木上的极简黑白咖啡豆袋实拍。',
    promptEn: 'Minimalist 16:9 specialty coffee subscription website mockup in bone-white and espresso-brown with coffee bags on oak.',
  },
  {
    id: 'curated-s-speaker-film',
    brand: 'SONIC 01',
    category: 'brand-launch',
    badgeZh: '建筑声学片',
    badgeEn: 'HIFI FILM',
    funnelStageZh: '16:9 空间声学 · 高端音响商业片',
    funnelStageEn: '16:9 sculptural Hi-Fi film still',
    titleZh: 'SONIC 01 · 银铝橡木雕塑音响短片',
    titleEn: 'SONIC 01 · Architectural Hi-Fi Film',
    subZh: 'Bang & Olufsen 级午后极简客厅光影，将消费电子拍成建筑艺术品。',
    subEn: 'Anamorphic 16:9 sunlit minimalist living room still featuring brushed aluminum and oak slatted sculptural speaker.',
    poster: sSpeakerFilmArt,
    aspect: '3:4',
    scenarioId: 'motion-full-chain',
    createModality: 'video',
    promptZh: '16:9 建筑美学高端音响商业广告画面，拉丝银铝配竖条暖橡木雕塑音响立于洞石边柜上，午后金色窗影与极简白色片名。',
    promptEn: 'Anamorphic 16:9 sunlit living room commercial still of brushed silver and vertical oak slatted Hi-Fi speaker.',
  },
  {
    id: 'curated-s-eyewear-film',
    brand: 'SOLARIS',
    category: 'brand-launch',
    badgeZh: '时装短片',
    badgeEn: 'FASHION FILM',
    funnelStageZh: '16:9 清水混凝土 · 太阳镜品牌片',
    funnelStageEn: '16:9 luxury eyewear campaign film',
    titleZh: 'SOLARIS · 清水混凝土太阳镜电影帧',
    titleEn: 'SOLARIS · Architectural Eyewear Film',
    subZh: 'Celine / Gentle Monster 级 50mm 电影浅景深，时尚配饰与品牌形象大片标杆。',
    subEn: 'Widescreen 16:9 fashion campaign frame of model in sculptural tortoiseshell sunglasses against sunlit raw concrete.',
    poster: sEyewearFilmArt,
    aspect: '3:4',
    scenarioId: 'motion-full-chain',
    createModality: 'video',
    promptZh: '16:9 奢侈太阳镜时装电影广告帧，高级感模特佩戴雕塑感深玳瑁墨镜立于金色落日清水混凝土建筑前，浅景深与极简标题 SOLARIS 26。',
    promptEn: 'Widescreen 16:9 luxury fashion campaign still of model in sculptural tortoiseshell sunglasses against sunlit concrete.',
  },
];

/** Widescreen 16:9 suite & editorial film/website templates for balanced justified rows. */
export const WIDE_CURATED_SUITE_IDS = new Set([
  'suite-solis-page',
  'suite-solis-film',
  'suite-biome-page',
  'suite-biome-film',
  'suite-aura-page',
  'suite-aura-film',
  'curated-s-lamp-page',
  'curated-s-perfume-film',
  'curated-s-coffee-page',
  'curated-s-speaker-film',
  'curated-s-eyewear-film',
]);

/** Square 1:1 editorial macro & flat-lay templates. */
export const SQUARE_CURATED_SUITE_IDS = new Set([
  'curated-s-peptide-cream',
  'curated-s-smart-ring',
  'curated-s-matcha-kit',
]);

/**
 * Ruthlessly curated S-Tier allowlist (~38 hand-inspected luxury editorial commercial templates).
 * Purges dropshipping charts, harsh white cutouts, pore close-ups, and loud meme subtitles.
 * Order here directly governs editorial pacing on the "全部" wall.
 */
export const S_TIER_ORDERED_STAGES: readonly { id: string; stage: MarketingStageId }[] = [
  // Flagship editorial openers (Row 1 & Row 2 showcase luxury craft immediately)
  { id: 'conv-offer-skincare', stage: 'promo' },       // SOLIS warm champagne 4-piece glow set
  { id: 'curated-s-camera-macro', stage: 'convert' },  // M-01 Leica rangefinder CNC macro
  { id: 'curated-s-lamp-page', stage: 'launch' },      // LUMA 16:9 Bauhaus lamp DTC website
  { id: 'curated-s-perfume-film', stage: 'launch' },   // AMBRE NOIR 16:9 basalt cinema film
  { id: 'curated-s-aluminum-luggage', stage: 'promo' },// AERO 01 Rimowa travertine carry-on
  { id: 'curated-s-smart-ring', stage: 'convert' },    // HALO ONE 1:1 titanium smart ring
  { id: 'curated-s-espresso-pour', stage: 'acquire' }, // CREMA Milanese sunlit espresso pour
  { id: 'curated-s-speaker-film', stage: 'launch' },   // SONIC 01 16:9 Hi-Fi living room film
  { id: 'curated-s-candle-trio', stage: 'promo' },     // CINDER travertine 3-candle gift box
  { id: 'suite-aura-detail', stage: 'convert' },       // AURA PRO CNC brushed aluminum macro
  { id: 'suite-solis-page', stage: 'launch' },         // SOLIS 16:9 DTC hero website
  { id: 'curated-s-linen-editorial', stage: 'acquire' },// SORA Mallorca linen lookbook
  { id: 'curated-s-peptide-cream', stage: 'convert' }, // LUMIÈRE 1:1 whipped peptide cream
  { id: 'curated-s-coffee-page', stage: 'launch' },    // ROASTERY 09 16:9 coffee DTC website
  { id: 'curated-s-matcha-kit', stage: 'promo' },      // UJI NO.4 1:1 ceremonial matcha kit
  { id: 'curated-s-eyewear-film', stage: 'launch' },   // SOLARIS 16:9 concrete eyewear film
  { id: 'curated-s-titanium-flask', stage: 'convert' },// VESSL volcanic slate titanium flask
  { id: 'curated-s-court-tote', stage: 'acquire' },    // COURT 04 clay court club tote
  { id: 'curated-s-fragrance-duo', stage: 'promo' },   // SABLE 08:00 & 22:00 fragrance duo
  { id: 'curated-s-olive-oil', stage: 'convert' },     // OLEA single-estate olive oil pour
  { id: 'curated-s-pour-over', stage: 'acquire' },     // KILN overhead ceramic pour-over
  { id: 'curated-s-eyewear-case', stage: 'promo' },    // VERA tortoiseshell sunglasses & pouch
  { id: 'curated-s-pet-carry', stage: 'acquire' },     // MONDO Paris leather pet carry
  { id: 'suite-biome-page', stage: 'launch' },         // BIOME 16:9 Scandinavian DTC website
  { id: 'curated-ambre-perfume', stage: 'promo' },     // AMBRE sculptural ice cherry cedar perfume
  { id: 'trend-chrome-earbuds', stage: 'convert' },    // NØVA PODS transparent water ripple earbuds
  { id: 'trend-glazed-serum', stage: 'convert' },      // DEW PEPTIDE silky gel macro
  { id: 'suite-aura-film', stage: 'launch' },          // AURA PRO 16:9 focus commercial still
  { id: 'curated-northline-bag', stage: 'promo' },     // NORTHLINE architectural shadow leather tote
  { id: 'trend-ceramic-home', stage: 'promo' },        // Sunlit travertine ceramic diffuser
  { id: 'trend-giant-bag-paris', stage: 'acquire' },   // Jacquemus-style surreal Paris street bag
  { id: 'suite-solis-film', stage: 'launch' },         // SOLIS 16:9 morning glow ritual film
  { id: 'suite-solis-detail', stage: 'convert' },      // SOLIS frosted dropper + actives callouts
  { id: 'suite-biome-detail', stage: 'convert' },      // BIOME dark green jar + capsules callout
  { id: 'curated-noir-gift', stage: 'promo' },         // NOIR ATELIER travertine gift flat-lay
  { id: 'trend-tokyo-trench', stage: 'acquire' },      // KOTO autumn editorial lookbook
  { id: 'suite-aura-page', stage: 'launch' },          // AURA PRO 16:9 dark flagship website
  { id: 'trend-honey-oil-drip', stage: 'convert' },    // AURELIA golden botanical oil drip
  { id: 'trend-butter-blush', stage: 'convert' },      // VELOUR chrome blush swatch on stone
  { id: 'trend-mirror-lip-ugc', stage: 'acquire' },    // Authentic filmic mirror lip gloss UGC
  { id: 'suite-biome-film', stage: 'launch' },         // BIOME 16:9 morning gut ritual film
  { id: 'trend-te-pocket-synth', stage: 'convert' },   // MONO-1 Teenage Engineering pocket hardware
  { id: 'trend-neo-chinese-tea', stage: 'promo' },     // QINGSHAN dark ceramic tea jar & wisp smoke
  { id: 'trend-gym-bottle-ugc', stage: 'acquire' },    // Sunlit pilates studio lifestyle UGC
  { id: 'trend-glass-smartwatch', stage: 'launch' },   // ORBIT S obsidian prism watch
  { id: 'trend-glacier-sneaker', stage: 'launch' },    // TERRAIN X glacial ice trail sneaker
  { id: 'trend-cyber-sunglasses', stage: 'launch' },   // MIRA 09 liquid chrome sunglasses
  { id: 'curated-kaze-tea', stage: 'promo' },          // KAZE Shizuoka sunlit cold-brew tea
  { id: 'trend-seoul-cushion', stage: 'promo' },       // NUDE brushed steel architectural cushion
  { id: 'trend-desk-pov-reel', stage: 'acquire' },     // Sunset minimal architectural desk POV
  { id: 'trend-unboxing-pov', stage: 'acquire' },      // Sunlit desk iridescent mailer unboxing
  { id: 'trend-camp-mug', stage: 'acquire' },          // KAMP steaming alpine titanium mug
  { id: 'trend-gorpcore-shell', stage: 'acquire' },    // APEX 03 alpine technical shell editorial
  { id: 'trend-foam-cloud', stage: 'convert' },        // PURE FOAM sculptural cobalt cleanser
  { id: 'trend-melting-cacao', stage: 'convert' },     // CACAO 80 pistachio artisanal chocolate
  { id: 'trend-keycap-macro', stage: 'launch' },       // PULSE 75 frosted mechanical keyboard
  { id: 'trend-jelly-lamp', stage: 'launch' },         // GLOWY Murano glass mushroom lamp
  { id: 'trend-silk-wind', stage: 'launch' },          // SOIE floating silk scarf editorial
  { id: 'trend-ski-goggles', stage: 'launch' },        // GLACIER alpine snow goggles
  { id: 'trend-trail-pack', stage: 'launch' },         // RIDGE 24 Icelandic rain-beaded pack
  { id: 'trend-matcha-cloud', stage: 'launch' },       // MORI MATCHA glass bottle in sunlit clouds
  { id: 'conv-offer-perfume', stage: 'promo' },        // ATELIER N luxury 5-vial discovery box
  { id: 'conv-proof-blanket', stage: 'acquire' },      // CLOUD9 warm sunlit linen bedroom
  { id: 'trend-spatial-glass-ui', stage: 'launch' },   // VECTRA AI 2.0 dark glass spatial hardware
];

export const S_TIER_STAGE_BY_ID = new Map<string, MarketingStageId>(
  S_TIER_ORDERED_STAGES.map(entry => [entry.id, entry.stage] as const),
);

export const S_TIER_ORDER_INDEX = new Map<string, number>(
  S_TIER_ORDERED_STAGES.map((entry, idx) => [entry.id, idx] as const),
);
