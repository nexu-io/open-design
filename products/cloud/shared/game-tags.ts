// One tag vocabulary for game templates, leaderboards and community posts, so search and the MCP tools can
// filter all three the same way. Every tag has a stable lower-case hyphenated id made of its dimension and a
// value (`platform-wechat`, `stage-launch`), plus an English, Simplified Chinese, and 9-locale localized name.
// The names are content, like the community topic names: they travel with MCP results and are not Studio interface copy.
//
// Ids are a public contract: add tags freely, never rename or reuse one.

export type GameTagDimensionId =
  | 'type' | 'platform' | 'region' | 'genre' | 'mechanic' | 'format' | 'monetization' | 'build' | 'stage' | 'signal';

export type GameTagSurface = 'game-template' | 'community-game' | 'leaderboard' | 'community-post';
export type GameTagExtraLocale = 'ja' | 'ko' | 'de' | 'fr' | 'ru' | 'es' | 'pt-br' | 'it' | 'tr';
export const GAME_TAG_EXTRA_LOCALES: readonly GameTagExtraLocale[] = ['ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt-br', 'it', 'tr'];

export type GameTagI18n = Record<GameTagExtraLocale, string>;
export type GameTagLabel = { en: string; 'zh-CN': string; i18n?: Partial<GameTagI18n> };
export type GameTagDimension = GameTagLabel & {
  id: GameTagDimensionId;
  description: string;
  appliesTo?: readonly GameTagSurface[];
};
export type GameTag = GameTagLabel & { id: string; dimension: GameTagDimensionId };

export type GameBadgeId = 'hot' | 'new' | 'top-earning' | 'featured' | 'ai-remake';
export type GameBadgeMode = 'editorial' | 'hybrid';
export type GameBadge = GameTagLabel & {
  id: GameBadgeId;
  description: string;
  mode: GameBadgeMode;
};

export const gameTagDimensions: GameTagDimension[] = [
  {
    id: "type", en: "Content type", 'zh-CN': "内容类型",
    description: "What kind of community post it is.",
    appliesTo: ["community-post"],
    i18n: { ja: "コンテンツ種別", ko: "콘텐츠 유형", de: "Inhaltstyp", fr: "Type de contenu", ru: "Тип контента", es: "Tipo de contenido", "pt-br": "Tipo de conteúdo", it: "Tipo di contenuto", tr: "İçerik türü" },
  },
  {
    id: "platform", en: "Game platform", 'zh-CN': "游戏平台",
    description: "Where the game is played or published.",
    appliesTo: ["game-template", "community-game", "leaderboard", "community-post"],
    i18n: { ja: "ゲームプラットフォーム", ko: "게임 플랫폼", de: "Spielplattform", fr: "Plateforme de jeu", ru: "Игровая платформа", es: "Plataforma de juego", "pt-br": "Plataforma do jogo", it: "Piattaforma di gioco", tr: "Oyun platformu" },
  },
  {
    id: "region", en: "Region", 'zh-CN': "地区",
    description: "Where the author, programme or audience is based.",
    appliesTo: ["game-template", "community-game", "leaderboard", "community-post"],
    i18n: { ja: "地域", ko: "지역", de: "Region", fr: "Région", ru: "Регион", es: "Región", "pt-br": "Região", it: "Regione", tr: "Bölge" },
  },
  {
    id: "genre", en: "Genre", 'zh-CN': "品类",
    description: "Broad genre; the first seven match the template genres.",
    appliesTo: ["game-template", "community-game", "leaderboard", "community-post"],
    i18n: { ja: "ジャンル", ko: "장르", de: "Genre", fr: "Genre", ru: "Жанр", es: "Género", "pt-br": "Gênero", it: "Genere", tr: "Tür" },
  },
  {
    id: "mechanic", en: "Core mechanic", 'zh-CN': "玩法",
    description: "Specific loop; ids match the gameplay trend boards.",
    appliesTo: ["game-template", "community-game", "leaderboard", "community-post"],
    i18n: { ja: "コアメカニクス", ko: "핵심 메커니즘", de: "Kernmechanik", fr: "Mécanique principale", ru: "Ключевая механика", es: "Mecánica principal", "pt-br": "Mecânica principal", it: "Meccanica principale", tr: "Temel mekanik" },
  },
  {
    id: "format", en: "Format & visuals", 'zh-CN': "形态与画面",
    description: "Visual style, screen orientation, and reskin capability for creators.",
    appliesTo: ["game-template", "community-game", "leaderboard"],
    i18n: { ja: "フォーマット・表現", ko: "포맷 및 비주얼", de: "Format & Grafik", fr: "Format et visuels", ru: "Формат и графика", es: "Formato y gráficos", "pt-br": "Formato e visual", it: "Formato e grafica", tr: "Biçim ve görsel stil" },
  },
  {
    id: "monetization", en: "Monetization", 'zh-CN': "变现方式",
    description: "How the game or programme pays.",
    appliesTo: ["game-template", "community-game", "leaderboard", "community-post"],
    i18n: { ja: "マネタイズ", ko: "수익화 방식", de: "Monetarisierung", fr: "Monétisation", ru: "Монетизация", es: "Monetización", "pt-br": "Monetização", it: "Monetizzazione", tr: "Gelir modeli" },
  },
  {
    id: "build", en: "How it was made", 'zh-CN': "制作方式",
    description: "Tools and format used to make the game.",
    appliesTo: ["game-template", "community-game", "leaderboard", "community-post"],
    i18n: { ja: "制作手法", ko: "제작 방식", de: "Erstellungsweise", fr: "Mode de création", ru: "Способ создания", es: "Cómo se creó", "pt-br": "Como foi feito", it: "Come è stato realizzato", tr: "Nasıl yapıldı" },
  },
  {
    id: "stage", en: "Stage", 'zh-CN': "阶段",
    description: "The step of making a game the content helps with.",
    appliesTo: ["community-post"],
    i18n: { ja: "ステージ", ko: "단계", de: "Phase", fr: "Étape", ru: "Этап", es: "Etapa", "pt-br": "Etapa", it: "Fase", tr: "Aşama" },
  },
  {
    id: "signal", en: "Signal", 'zh-CN': "信号",
    description: "Why it is worth reading and how far to trust it.",
    appliesTo: ["game-template", "community-game", "leaderboard", "community-post"],
    i18n: { ja: "シグナル", ko: "시그널", de: "Signal", fr: "Signal", ru: "Сигнал", es: "Señal", "pt-br": "Sinal", it: "Segnale", tr: "Sinyal" },
  },
];

const tag = (dimension: GameTagDimensionId, value: string, en: string, zh: string, i18n: GameTagI18n): GameTag =>
  ({ id: `${dimension}-${value}`, dimension, en, 'zh-CN': zh, i18n });

export const gameTags: GameTag[] = [
  // Content type: the four community feed types.
  tag("type", "earnings", "Who earned what", "谁赚了多少", { ja: "収益レポート", ko: "수익 사례", de: "Einnahmenberichte", fr: "Qui a gagné combien", ru: "Кто сколько заработал", es: "Quién ganó cuánto", "pt-br": "Quem ganhou quanto", it: "Chi ha guadagnato quanto", tr: "Kim ne kadar kazandı" }),
  tag("type", "platform", "Platform programs", "平台激励与规则", { ja: "プラットフォーム施策・規約", ko: "플랫폼 지원 및 정책", de: "Plattform-Programme", fr: "Programmes des plateformes", ru: "Программы платформ", es: "Programas de plataformas", "pt-br": "Programas de plataforma", it: "Programmi delle piattaforme", tr: "Platform programları" }),
  tag("type", "howto", "Publishing how-tos", "上架与过审经验", { ja: "公開・審査ノウハウ", ko: "출시 및 심사 노하우", de: "Veröffentlichungs-Guides", fr: "Guides de publication", ru: "Гайды по публикации", es: "Guías de publicación", "pt-br": "Guias de publicação", it: "Guide alla pubblicazione", tr: "Yayınlama rehberleri" }),
  tag("type", "trend", "Trending now", "最近在火", { ja: "最新トレンド", ko: "최신 트렌드", de: "Aktuelle Trends", fr: "Tendances du moment", ru: "Сейчас в тренде", es: "En tendencia ahora", "pt-br": "Em alta agora", it: "Di tendenza ora", tr: "Şu an trend olanlar" }),

  // Game platform: community feed platforms, publish targets, and embed sources.
  tag("platform", "wechat", "WeChat Mini Games", "微信小游戏", { ja: "WeChat ミニゲーム", ko: "위챗 미니게임", de: "WeChat Mini Games", fr: "Mini-jeux WeChat", ru: "Мини-игры WeChat", es: "Minijuegos de WeChat", "pt-br": "WeChat Mini Games", it: "WeChat Mini Games", tr: "WeChat Mini Games" }),
  tag("platform", "douyin", "Douyin Mini Games", "抖音小游戏", { ja: "Douyin ミニゲーム", ko: "도우인 미니게임", de: "Douyin Mini Games", fr: "Mini-jeux Douyin", ru: "Мини-игры Douyin", es: "Minijuegos de Douyin", "pt-br": "Douyin Mini Games", it: "Douyin Mini Games", tr: "Douyin Mini Games" }),
  tag("platform", "douyin-interactive", "Douyin Interactive Space", "抖音互动空间", { ja: "Douyin インタラクティブ空間", ko: "도우인 인터랙티브 스페이스", de: "Douyin Interactive Space", fr: "Douyin Interactive Space", ru: "Интерактивное пространство Douyin", es: "Espacio interactivo de Douyin", "pt-br": "Douyin Interactive Space", it: "Douyin Interactive Space", tr: "Douyin Interactive Space" }),
  tag("platform", "qq", "QQ Mini Games", "QQ 小游戏", { ja: "QQ ミニゲーム", ko: "QQ 미니게임", de: "QQ Mini Games", fr: "Mini-jeux QQ", ru: "Мини-игры QQ", es: "Minijuegos de QQ", "pt-br": "QQ Mini Games", it: "QQ Mini Games", tr: "QQ Mini Games" }),
  tag("platform", "xiaohongshu", "Xiaohongshu", "小红书", { ja: "Xiaohongshu（小紅書）", ko: "샤오홍슈", de: "Xiaohongshu", fr: "Xiaohongshu", ru: "Xiaohongshu", es: "Xiaohongshu", "pt-br": "Xiaohongshu", it: "Xiaohongshu", tr: "Xiaohongshu" }),
  tag("platform", "taptap", "TapTap", "TapTap", { ja: "TapTap", ko: "TapTap", de: "TapTap", fr: "TapTap", ru: "TapTap", es: "TapTap", "pt-br": "TapTap", it: "TapTap", tr: "TapTap" }),
  tag("platform", "telegram", "Telegram", "Telegram", { ja: "Telegram", ko: "Telegram", de: "Telegram", fr: "Telegram", ru: "Telegram", es: "Telegram", "pt-br": "Telegram", it: "Telegram", tr: "Telegram" }),
  tag("platform", "itch", "itch.io", "itch.io", { ja: "itch.io", ko: "itch.io", de: "itch.io", fr: "itch.io", ru: "itch.io", es: "itch.io", "pt-br": "itch.io", it: "itch.io", tr: "itch.io" }),
  tag("platform", "steam", "Steam", "Steam", { ja: "Steam", ko: "Steam", de: "Steam", fr: "Steam", ru: "Steam", es: "Steam", "pt-br": "Steam", it: "Steam", tr: "Steam" }),
  tag("platform", "web", "Web", "网页游戏", { ja: "Web ゲーム", ko: "웹 게임", de: "Web", fr: "Web", ru: "Веб", es: "Web", "pt-br": "Web", it: "Web", tr: "Web" }),
  tag("platform", "roblox", "Roblox", "Roblox", { ja: "Roblox", ko: "Roblox", de: "Roblox", fr: "Roblox", ru: "Roblox", es: "Roblox", "pt-br": "Roblox", it: "Roblox", tr: "Roblox" }),
  tag("platform", "poki", "Poki", "Poki", { ja: "Poki", ko: "Poki", de: "Poki", fr: "Poki", ru: "Poki", es: "Poki", "pt-br": "Poki", it: "Poki", tr: "Poki" }),
  tag("platform", "crazygames", "CrazyGames", "CrazyGames", { ja: "CrazyGames", ko: "CrazyGames", de: "CrazyGames", fr: "CrazyGames", ru: "CrazyGames", es: "CrazyGames", "pt-br": "CrazyGames", it: "CrazyGames", tr: "CrazyGames" }),
  tag("platform", "youtube", "YouTube Playables", "YouTube Playables", { ja: "YouTube Playables", ko: "YouTube Playables", de: "YouTube Playables", fr: "YouTube Playables", ru: "YouTube Playables", es: "YouTube Playables", "pt-br": "YouTube Playables", it: "YouTube Playables", tr: "YouTube Playables" }),
  tag("platform", "discord", "Discord Activities", "Discord Activities", { ja: "Discord Activities", ko: "Discord Activities", de: "Discord Activities", fr: "Discord Activities", ru: "Discord Activities", es: "Discord Activities", "pt-br": "Discord Activities", it: "Discord Activities", tr: "Discord Activities" }),
  tag("platform", "reddit", "Reddit", "Reddit", { ja: "Reddit", ko: "Reddit", de: "Reddit", fr: "Reddit", ru: "Reddit", es: "Reddit", "pt-br": "Reddit", it: "Reddit", tr: "Reddit" }),
  tag("platform", "tiktok", "TikTok", "TikTok", { ja: "TikTok", ko: "TikTok", de: "TikTok", fr: "TikTok", ru: "TikTok", es: "TikTok", "pt-br": "TikTok", it: "TikTok", tr: "TikTok" }),
  tag("platform", "mobile", "App stores", "手机应用商店", { ja: "アプリストア", ko: "앱 스토어", de: "App-Stores", fr: "Boutiques d'applications", ru: "Магазины приложений", es: "Tiendas de aplicaciones", "pt-br": "Lojas de aplicativos", it: "Store di app", tr: "Uygulama mağazaları" }),
  tag("platform", "playable-ad", "Playable ads", "可玩广告", { ja: "プレイアブル広告", ko: "플레이어블 광고", de: "Playable Ads", fr: "Publicités jouables", ru: "Играбельная реклама", es: "Anuncios jugables", "pt-br": "Anúncios jogáveis", it: "Annunci giocabili", tr: "Oynanabilir reklamlar" }),
  tag("platform", "multi", "Several platforms", "多个平台", { ja: "マルチプラットフォーム", ko: "멀티 플랫폼", de: "Mehrere Plattformen", fr: "Multiplateforme", ru: "Несколько платформ", es: "Varias plataformas", "pt-br": "Várias plataformas", it: "Più piattaforme", tr: "Birden fazla platform" }),
  tag("platform", "playgama", "Playgama", "Playgama", { ja: "Playgama", ko: "Playgama", de: "Playgama", fr: "Playgama", ru: "Playgama", es: "Playgama", "pt-br": "Playgama", it: "Playgama", tr: "Playgama" }),
  tag("platform", "onlinegames", "OnlineGames.io", "OnlineGames.io", { ja: "OnlineGames.io", ko: "OnlineGames.io", de: "OnlineGames.io", fr: "OnlineGames.io", ru: "OnlineGames.io", es: "OnlineGames.io", "pt-br": "OnlineGames.io", it: "OnlineGames.io", tr: "OnlineGames.io" }),
  tag("platform", "gamedistribution", "GameDistribution", "GameDistribution", { ja: "GameDistribution", ko: "GameDistribution", de: "GameDistribution", fr: "GameDistribution", ru: "GameDistribution", es: "GameDistribution", "pt-br": "GameDistribution", it: "GameDistribution", tr: "GameDistribution" }),
  tag("platform", "htmlgames", "HTMLGames", "HTMLGames", { ja: "HTMLGames", ko: "HTMLGames", de: "HTMLGames", fr: "HTMLGames", ru: "HTMLGames", es: "HTMLGames", "pt-br": "HTMLGames", it: "HTMLGames", tr: "HTMLGames" }),

  // Region: the community feed region codes.
  tag("region", "global", "Global", "全球", { ja: "グローバル", ko: "글로벌", de: "Global", fr: "Monde", ru: "Весь мир", es: "Global", "pt-br": "Global", it: "Globale", tr: "Küresel" }),
  tag("region", "cn", "China", "中国", { ja: "中国", ko: "중국", de: "China", fr: "Chine", ru: "Китай", es: "China", "pt-br": "China", it: "Cina", tr: "Çin" }),
  tag("region", "us", "United States", "美国", { ja: "アメリカ", ko: "미국", de: "USA", fr: "États-Unis", ru: "США", es: "Estados Unidos", "pt-br": "Estados Unidos", it: "Stati Uniti", tr: "Amerika Birleşik Devletleri" }),
  tag("region", "jp", "Japan", "日本", { ja: "日本", ko: "일본", de: "Japan", fr: "Japon", ru: "Япония", es: "Japón", "pt-br": "Japão", it: "Giappone", tr: "Japonya" }),
  tag("region", "kr", "South Korea", "韩国", { ja: "韓国", ko: "한국", de: "Südkorea", fr: "Corée du Sud", ru: "Южная Корея", es: "Corea del Sur", "pt-br": "Coreia do Sul", it: "Corea del Sud", tr: "Güney Kore" }),
  tag("region", "sea", "Southeast Asia", "东南亚", { ja: "東南アジア", ko: "동남아시아", de: "Südostasien", fr: "Asie du Sud-Est", ru: "Юго-Восточная Азия", es: "Sudeste Asiático", "pt-br": "Sudeste Asiático", it: "Sud-est asiatico", tr: "Güneydoğu Asya" }),
  tag("region", "tr", "Türkiye", "土耳其", { ja: "トルコ", ko: "튀르키예", de: "Türkei", fr: "Turquie", ru: "Турция", es: "Turquía", "pt-br": "Turquia", it: "Turchia", tr: "Türkiye" }),
  tag("region", "eu", "Europe", "欧洲", { ja: "ヨーロッパ", ko: "유럽", de: "Europa", fr: "Europe", ru: "Европа", es: "Europa", "pt-br": "Europa", it: "Europa", tr: "Avrupa" }),
  tag("region", "in", "India", "印度", { ja: "インド", ko: "인도", de: "Indien", fr: "Inde", ru: "Индия", es: "India", "pt-br": "Índia", it: "India", tr: "Hindistan" }),
  tag("region", "br", "Brazil", "巴西", { ja: "ブラジル", ko: "브라질", de: "Brasilien", fr: "Brésil", ru: "Бразилия", es: "Brasil", "pt-br": "Brasil", it: "Brasile", tr: "Brezilya" }),
  tag("region", "uk", "United Kingdom", "英国", { ja: "イギリス", ko: "영국", de: "Vereinigtes Königreich", fr: "Royaume-Uni", ru: "Великобритания", es: "Reino Unido", "pt-br": "Reino Unido", it: "Regno Unito", tr: "Birleşik Krallık" }),
  tag("region", "ng", "Nigeria", "尼日利亚", { ja: "ナイジェリア", ko: "나이지리아", de: "Nigeria", fr: "Nigeria", ru: "Нигерия", es: "Nigeria", "pt-br": "Nigéria", it: "Nigeria", tr: "Nijerya" }),

  // Genre: the seven template genres first, then the broader catalog genres.
  tag("genre", "shooter", "Shooter", "射击", { ja: "シューティング", ko: "슈팅", de: "Shooter", fr: "Jeu de tir", ru: "Шутер", es: "Disparos", "pt-br": "Tiro", it: "Sparatutto", tr: "Nişancı" }),
  tag("genre", "platformer", "Platformer", "平台跳跃", { ja: "プラットフォーマー", ko: "플랫포머", de: "Plattformer", fr: "Jeu de plateforme", ru: "Платформер", es: "Plataformas", "pt-br": "Plataforma", it: "Platform", tr: "Platform" }),
  tag("genre", "story", "Visual novel", "视觉小说", { ja: "ビジュアルノベル", ko: "비주얼 노벨", de: "Visual Novel", fr: "Roman visuel", ru: "Визуальная новелла", es: "Novela visual", "pt-br": "Visual novel", it: "Visual novel", tr: "Görsel roman" }),
  tag("genre", "casual", "Casual", "超休闲", { ja: "カジュアル", ko: "캐주얼", de: "Casual", fr: "Hyper-casual", ru: "Гиперказуальная", es: "Hipercasual", "pt-br": "Casual", it: "Casual", tr: "Basit eğlence" }),
  tag("genre", "racing", "Racing", "竞速", { ja: "レーシング", ko: "레이싱", de: "Rennspiel", fr: "Course", ru: "Гонки", es: "Carreras", "pt-br": "Corrida", it: "Corse", tr: "Yarış" }),
  tag("genre", "horror", "Horror", "恐怖", { ja: "ホラー", ko: "호러", de: "Horror", fr: "Horreur", ru: "Хоррор", es: "Terror", "pt-br": "Terror", it: "Horror", tr: "Korku" }),
  tag("genre", "strategy", "Strategy", "策略塔防", { ja: "ストラテジー", ko: "전략", de: "Strategie", fr: "Stratégie", ru: "Стратегия", es: "Estrategia", "pt-br": "Estratégia", it: "Strategia", tr: "Strateji" }),
  tag("genre", "puzzle", "Puzzle", "益智解谜", { ja: "パズル", ko: "퍼즐", de: "Puzzle", fr: "Réflexion", ru: "Головоломка", es: "Puzles", "pt-br": "Quebra-cabeça", it: "Rompicapo", tr: "Bulmaca" }),
  tag("genre", "simulation", "Simulation", "模拟经营", { ja: "シミュレーション", ko: "시뮬레이션", de: "Simulation", fr: "Simulation", ru: "Симулятор", es: "Simulación", "pt-br": "Simulação", it: "Simulazione", tr: "Simülasyon" }),
  tag("genre", "arcade", "Arcade", "街机", { ja: "アーケード", ko: "아케이드", de: "Arcade", fr: "Arcade", ru: "Аркада", es: "Arcade", "pt-br": "Arcade", it: "Arcade", tr: "Arcade" }),
  tag("genre", "rpg", "RPG", "角色扮演", { ja: "RPG", ko: "RPG", de: "RPG", fr: "RPG", ru: "RPG", es: "RPG", "pt-br": "RPG", it: "RPG", tr: "RPG" }),
  tag("genre", "roguelike", "Roguelike", "肉鸽", { ja: "ローグライク", ko: "로그라이크", de: "Roguelike", fr: "Roguelike", ru: "Рогалик", es: "Roguelike", "pt-br": "Roguelike", it: "Roguelike", tr: "Roguelike" }),

  // Core mechanic: gameplay trend ids plus common game loops.
  tag("mechanic", "match-merge", "Match & Merge Puzzle", "消除合成闯关", { ja: "マッチ＆マージパズル", ko: "매치 & 머지 퍼즐", de: "Match- & Merge-Puzzle", fr: "Match & Fusion", ru: "Три в ряд и слияние", es: "Emparejar y fusionar", "pt-br": "Combinar e fundir", it: "Abbina e fondi", tr: "Eşleştirme ve Birleştirme" }),
  tag("mechanic", "screw-puzzle", "Physics Screw Puzzle", "物理拆螺丝", { ja: "物理ネジ外しパズル", ko: "물리 나사 풀기 퍼즐", de: "Physik-Schraubenpuzzle", fr: "Casse-tête de vis physique", ru: "Физическая головоломка с винтами", es: "Puzle físico de tornillos", "pt-br": "Quebra-cabeça de parafusos", it: "Rompicapo a viti con fisica", tr: "Fizik Tabanlı Vida Bulmacası" }),
  tag("mechanic", "parking-sort", "Traffic & Arrow Sort", "挪车箭头消除", { ja: "車移動・矢印ソート", ko: "주차 & 화살표 정렬 퍼즐", de: "Verkehrs- & Pfeil-Sortierpuzzle", fr: "Tri de trafic et flèches", ru: "Сортировка машин и стрелок", es: "Ordenar tráfico y flechas", "pt-br": "Organização de trânsito e setas", it: "Incastri traffico e frecce", tr: "Trafik ve Ok Sıralama" }),
  tag("mechanic", "roguelike-td", "Roguelike Tower Defense", "肉鸽塔防割草", { ja: "ローグライクタワーディフェンス", ko: "로그라이크 타워 디펜스", de: "Roguelike-Tower-Defense", fr: "Tower Defense Roguelike", ru: "Рогалик Tower Defense", es: "Tower Defense Roguelike", "pt-br": "Defesa de torre roguelike", it: "Tower defense roguelike", tr: "Roguelike Kule Savunması" }),
  tag("mechanic", "organizing-unpack", "Cozy Unpacking & Tidy", "治愈解压收纳", { ja: "癒やし系整理・片付け", ko: "힐링 정리·수납", de: "Entspanntes Auspacken & Aufräumen", fr: "Rangement et déballage détente", ru: "Уютная распаковка и порядок", es: "Ordenar y desempacar relajante", "pt-br": "Organização relaxante", it: "Riordino e unpack rilassante", tr: "Rahatlatıcı Düzenleme ve Paket Açma" }),
  tag("mechanic", "simulation", "Shop & Kitchen Tycoon", "模拟经营开店", { ja: "ショップ＆キッチン経営", ko: "가게 & 주방 타이쿤", de: "Laden- & Küchen-Tycoon", fr: "Gestion de boutique et cuisine", ru: "Магазин и кухня-тайкун", es: "Gestión de tienda y cocina", "pt-br": "Tycoon de loja e cozinha", it: "Gestionale negozio e cucina", tr: "Dükkan ve Mutfak İşletme" }),
  tag("mechanic", "puzzle-casual", "Block & Logic Puzzle", "益智方块解谜", { ja: "ブロック＆ロジックパズル", ko: "블록 & 로직 퍼즐", de: "Block- & Logikpuzzle", fr: "Casse-tête de blocs et logique", ru: "Блоки и логические пазлы", es: "Puzles de bloques y lógica", "pt-br": "Quebra-cabeça de blocos e lógica", it: "Rompicapo a blocchi e logica", tr: "Blok ve Mantık Bulmacası" }),
  tag("mechanic", "action-arcade", "Arcade Drift & Dash", "街机漂移竞速", { ja: "アーケードドリフト＆ダッシュ", ko: "아케이드 드리프트 & 대시", de: "Arcade-Drift & Dash", fr: "Drift et ruée arcade", ru: "Аркадный дрифт и рывок", es: "Derrape y carrera arcade", "pt-br": "Drift e corrida arcade", it: "Drift e scatto arcade", tr: "Arcade Drift ve Hız" }),
  tag("mechanic", "rpg-idle", "Idle Adventure RPG", "放置挂机冒险", { ja: "放置系アドベンチャーRPG", ko: "방치형 어드벤처 RPG", de: "Idle-Abenteuer-RPG", fr: "RPG d'aventure Idle", ru: "Idle-RPG приключение", es: "RPG de aventura Idle", "pt-br": "RPG de aventura ocioso", it: "RPG d'avventura idle", tr: "Idle Macera RPG" }),
  tag("mechanic", "word-trivia", "Word & Trivia Pairing", "文字脑洞益智", { ja: "ワード＆トリビアパズル", ko: "단어 & 퀴즈 매칭", de: "Wort- & Quiz-Zuordnung", fr: "Mots et quiz", ru: "Слова и викторины", es: "Palabras y trivia", "pt-br": "Palavras e quiz", it: "Parole e quiz", tr: "Kelime ve Bilgi Yarışması" }),
  tag("mechanic", "slg-sim", "Squad Tactics SLG", "轻策略 SLG", { ja: "部隊タクティクス SLG", ko: "부대 전술 SLG", de: "Trupp-Taktik-SLG", fr: "SLG tactique d'escouade", ru: "Тактическая SLG отряда", es: "SLG táctico de escuadrón", "pt-br": "SLG tático de esquadrão", it: "SLG tattico a squadre", tr: "Takım Taktiği SLG" }),
  tag("mechanic", "stone-gacha", "Gem Appraisal & Blind Box", "开石鉴宝盲盒", { ja: "原石鑑定＆ブラインドボックス", ko: "원석 감정 & 랜덤박스", de: "Edelstein-Schätzung & Blind Box", fr: "Expertise de gemmes et boîtes mystères", ru: "Оценка камней и лутбоксы", es: "Tasación de gemas y cajas sorpresa", "pt-br": "Avaliação de gemas e caixa surpresa", it: "Valutazione gemme e blind box", tr: "Değerli Taş Analizi ve Sürpriz Kutu" }),
  tag("mechanic", "ai-native", "AI as the gameplay", "AI 原生玩法", { ja: "AI ネイティブゲームプレイ", ko: "AI 네이티브 게임플레이", de: "KI als Spielprinzip", fr: "L'IA au cœur du gameplay", ru: "ИИ как основа геймплея", es: "La IA como mecánica de juego", "pt-br": "IA como jogabilidade", it: "IA come gameplay", tr: "Oynanış Olarak Yapay Zekâ" }),
  tag("mechanic", "typing", "Typing", "打字", { ja: "タイピング", ko: "타이핑", de: "Tippspiel", fr: "Dactylographie", ru: "Печать на скорость", es: "Mecanografía", "pt-br": "Digitação", it: "Dattilografia", tr: "Hızlı Yazma" }),
  tag("mechanic", "runner-parkour", "Runner & Parkour", "跑酷跳跃冲刺", { ja: "ランナー＆パルクール", ko: "러너 & 파쿠르", de: "Runner & Parkour", fr: "Runner et parkour", ru: "Раннер и паркур", es: "Runner y parkour", "pt-br": "Corrida infinita e parkour", it: "Runner e parkour", tr: "Koşu ve Parkur" }),
  tag("mechanic", "shooting-fps", "Shooting & Bullet Hell", "射击弹幕", { ja: "シューティング＆弾幕", ko: "슈팅 & 탄막", de: "Shooter & Bullet Hell", fr: "Tir et bullet hell", ru: "Шутер и буллет-хелл", es: "Disparos y bullet hell", "pt-br": "Tiro e bullet hell", it: "Sparatutto e bullet hell", tr: "Nişancı ve Bullet Hell" }),
  tag("mechanic", "sports-ball", "Sports & Ball", "球类竞技", { ja: "スポーツ＆ボール", ko: "스포츠 & 구기", de: "Sport & Ballspiele", fr: "Sports et jeux de balle", ru: "Спорт и игры с мячом", es: "Deportes y pelota", "pt-br": "Esportes e jogos de bola", it: "Sport e giochi con la palla", tr: "Spor ve Top Oyunları" }),
  tag("mechanic", "board-card", "Board & Card", "棋牌麻将", { ja: "ボード＆カード", ko: "보드 & 카드", de: "Brett- & Kartenspiele", fr: "Jeux de plateau et cartes", ru: "Настольные и карточные", es: "Mesa y cartas", "pt-br": "Tabuleiro e cartas", it: "Giochi da tavolo e carte", tr: "Masa ve Kart Oyunları" }),

  // Format & visuals: visual style, screen orientation, and reskin capability.
  tag("format", "3d", "3D", "3D 场景", { ja: "3D", ko: "3D", de: "3D", fr: "3D", ru: "3D", es: "3D", "pt-br": "3D", it: "3D", tr: "3D" }),
  tag("format", "2d", "2D", "2D 平面", { ja: "2D", ko: "2D", de: "2D", fr: "2D", ru: "2D", es: "2D", "pt-br": "2D", it: "2D", tr: "2D" }),
  tag("format", "pixel", "Pixel art", "像素风", { ja: "ドット絵", ko: "픽셀 아트", de: "Pixel-Art", fr: "Pixel art", ru: "Пиксель-арт", es: "Pixel art", "pt-br": "Pixel art", it: "Pixel art", tr: "Piksel sanat" }),
  tag("format", "anime", "Anime", "动漫二次元", { ja: "アニメ調", ko: "애니메이션풍", de: "Anime", fr: "Anime", ru: "Аниме", es: "Anime", "pt-br": "Anime", it: "Anime", tr: "Anime" }),
  tag("format", "voxel", "Voxel", "体素方块", { ja: "ボクセル", ko: "복셀", de: "Voxel", fr: "Voxel", ru: "Воксель", es: "Vóxel", "pt-br": "Voxel", it: "Voxel", tr: "Voksel" }),
  tag("format", "portrait", "9:16 Portrait", "9:16 竖屏", { ja: "9:16 縦画面", ko: "9:16 세로형", de: "9:16 Hochformat", fr: "Portrait 9:16", ru: "Вертикальный 9:16", es: "Vertical 9:16", "pt-br": "Retrato 9:16", it: "Verticale 9:16", tr: "9:16 Dikey" }),
  tag("format", "landscape", "16:9 Landscape", "16:9 横屏", { ja: "16:9 横画面", ko: "16:9 가로형", de: "16:9 Querformat", fr: "Paysage 16:9", ru: "Горизонтальный 16:9", es: "Horizontal 16:9", "pt-br": "Paisagem 16:9", it: "Orizzontale 16:9", tr: "16:9 Yatay" }),
  tag("format", "reskinnable", "One-click reskin", "支持一键换肤", { ja: "ワンクリック着せ替え対応", ko: "원클릭 리스킨 지원", de: "Ein-Klick-Reskin", fr: "Reskin en un clic", ru: "Рескин в один клик", es: "Reskin en un clic", "pt-br": "Reskin em um clique", it: "Reskin con un clic", tr: "Tek Tıkla Yeniden Giydirme" }),

  // Monetization.
  tag("monetization", "ads", "Ads", "广告", { ja: "広告", ko: "광고", de: "Werbung", fr: "Publicités", ru: "Реклама", es: "Anuncios", "pt-br": "Anúncios", it: "Pubblicità", tr: "Reklamlar" }),
  tag("monetization", "iap", "In-app purchases", "内购", { ja: "アプリ内課金", ko: "인앱 결제", de: "In-App-Käufe", fr: "Achats intégrés", ru: "Внутриигровые покупки", es: "Compras dentro de la app", "pt-br": "Compras no app", it: "Acquisti in-app", tr: "Uygulama içi satın alımlar" }),
  tag("monetization", "premium", "Paid upfront", "买断", { ja: "買い切り", ko: "유료 구매", de: "Einmalkauf", fr: "Achat unique", ru: "Разовая покупка", es: "Pago único", "pt-br": "Pago antecipadamente", it: "A pagamento", tr: "Peşin ücretli" }),
  tag("monetization", "subscription", "Subscription", "订阅", { ja: "サブスクリプション", ko: "구독", de: "Abo-Modell", fr: "Abonnement", ru: "Подписка", es: "Suscripción", "pt-br": "Assinatura", it: "Abbonamento", tr: "Abonelik" }),
  tag("monetization", "sponsorship", "Sponsorship", "赞助", { ja: "スポンサーシップ", ko: "스폰서십", de: "Sponsoring", fr: "Sponsoring", ru: "Спонсорство", es: "Patrocinio", "pt-br": "Patrocínio", it: "Sponsorizzazione", tr: "Sponsorluk" }),
  tag("monetization", "revenue-share", "Platform revenue share", "平台分成", { ja: "プラットフォーム収益分配", ko: "플랫폼 수익 배분", de: "Plattform-Umsatzbeteiligung", fr: "Partage de revenus plateforme", ru: "Доля дохода платформы", es: "Reparto de ingresos de plataforma", "pt-br": "Participação na receita", it: "Condivisione ricavi", tr: "Platform gelir paylaşımı" }),
  tag("monetization", "creator-fund", "Creator fund or incentive", "平台基金与激励", { ja: "クリエイターファンド・報奨金", ko: "크리에이터 펀드·인센티브", de: "Creator-Fonds oder Prämie", fr: "Fonds créateurs ou prime", ru: "Фонд или программа для авторов", es: "Fondo o incentivo para creadores", "pt-br": "Fundo ou incentivo para criadores", it: "Fondo o incentivi per creator", tr: "İçerik üreticisi fonu veya teşviki" }),
  tag("monetization", "prize", "Contest prize", "活动奖金", { ja: "コンテスト賞金", ko: "공모전 상금", de: "Wettbewerbspreis", fr: "Prix de concours", ru: "Призовые конкурса", es: "Premio de concurso", "pt-br": "Prêmio de concurso", it: "Premio di concorso", tr: "Yarışma ödülü" }),
  tag("monetization", "donation", "Tips and donations", "打赏", { ja: "投げ銭・寄付", ko: "후원 및 기부", de: "Trinkgeld & Spenden", fr: "Pourboires et dons", ru: "Чаевые и донаты", es: "Propinas y donaciones", "pt-br": "Gorjetas e doações", it: "Mance e donazioni", tr: "Bahşiş ve bağışlar" }),
  tag("monetization", "none-yet", "No revenue yet", "尚无收入", { ja: "収益化前", ko: "수익 없음", de: "Noch keine Einnahmen", fr: "Pas encore de revenus", ru: "Пока без дохода", es: "Sin ingresos aún", "pt-br": "Ainda sem receita", it: "Ancora nessun ricavo", tr: "Henüz gelir yok" }),

  // How it was made.
  tag("build", "ai-generated", "Built with AI", "AI 生成", { ja: "AI 生成", ko: "AI 제작", de: "Mit KI erstellt", fr: "Créé avec l'IA", ru: "Создано с ИИ", es: "Creado con IA", "pt-br": "Criado com IA", it: "Creato con IA", tr: "Yapay zekâ ile üretildi" }),
  tag("build", "game-engine", "Game engine", "游戏引擎", { ja: "ゲームエンジン", ko: "게임 엔진", de: "Spiel-Engine", fr: "Moteur de jeu", ru: "Игровой движок", es: "Motor de juego", "pt-br": "Motor de jogo", it: "Motore di gioco", tr: "Oyun motoru" }),
  tag("build", "web-framework", "Web framework", "Web 框架", { ja: "Web フレームワーク", ko: "웹 프레임워크", de: "Web-Framework", fr: "Framework web", ru: "Веб-фреймворк", es: "Framework web", "pt-br": "Framework web", it: "Framework web", tr: "Web çatısı" }),
  tag("build", "single-file-html", "Single-file HTML", "单文件 HTML", { ja: "単一 HTML ファイル", ko: "단일 HTML 파일", de: "Einzelne HTML-Datei", fr: "HTML en fichier unique", ru: "Один HTML-файл", es: "HTML de archivo único", "pt-br": "HTML de arquivo único", it: "HTML a file singolo", tr: "Tek dosya HTML" }),
  tag("build", "platform-editor", "Platform editor", "平台编辑器", { ja: "プラットフォームエディタ", ko: "플랫폼 에디터", de: "Plattform-Editor", fr: "Éditeur de plateforme", ru: "Редактор платформы", es: "Editor de plataforma", "pt-br": "Editor da plataforma", it: "Editor della piattaforma", tr: "Platform editörü" }),
  tag("build", "solo-dev", "Solo developer", "个人开发", { ja: "個人開発", ko: "1인 개발", de: "Solo-Entwickler", fr: "Développeur solo", ru: "Соло-разработчик", es: "Desarrollador en solitario", "pt-br": "Desenvolvedor solo", it: "Sviluppatore solista", tr: "Tek geliştirici" }),

  // Stage.
  tag("stage", "build", "Make", "做", { ja: "制作", ko: "제작", de: "Entwickeln", fr: "Créer", ru: "Создание", es: "Crear", "pt-br": "Criar", it: "Creazione", tr: "Geliştirme" }),
  tag("stage", "launch", "Publish and pass review", "上架过审", { ja: "公開・審査通過", ko: "출시 및 심사 통과", de: "Veröffentlichen & Prüfen", fr: "Publier et passer la validation", ru: "Публикация и модерация", es: "Publicar y pasar revisión", "pt-br": "Publicar e passar na revisão", it: "Pubblicazione e revisione", tr: "Yayınlama ve incelemeden geçme" }),
  tag("stage", "growth", "Grow", "增长", { ja: "グロース", ko: "성장", de: "Wachstum", fr: "Croissance", ru: "Рост", es: "Crecer", "pt-br": "Crescer", it: "Crescita", tr: "Büyüme" }),
  tag("stage", "monetize", "Monetize", "变现", { ja: "マネタイズ", ko: "수익화", de: "Monetarisieren", fr: "Monétiser", ru: "Монетизация", es: "Monetizar", "pt-br": "Monetizar", it: "Monetizzazione", tr: "Gelir elde etme" }),

  // Signal.
  tag("signal", "hot", "Hot where it was posted", "原帖热议", { ja: "投稿元で話題", ko: "원글 화제", de: "Im Original-Beitrag beliebt", fr: "Populaire à la source", ru: "Популярно на источнике", es: "Popular donde se publicó", "pt-br": "Em alta na fonte original", it: "Popolare nella fonte originale", tr: "Paylaşıldığı yerde popüler" }),
  tag("signal", "official", "Published by the platform", "平台官方发布", { ja: "プラットフォーム公式発表", ko: "플랫폼 공식 발표", de: "Offiziell von der Plattform", fr: "Publié par la plateforme", ru: "Опубликовано платформой", es: "Publicado por la plataforma", "pt-br": "Publicado pela plataforma", it: "Pubblicato dalla piattaforma", tr: "Platform tarafından yayınlandı" }),
  tag("signal", "evergreen", "Long-cited reference", "长期参考", { ja: "定番リファレンス", ko: "장기 레퍼런스", de: "Langzeit-Referenz", fr: "Référence durable", ru: "Долгосрочный ориентир", es: "Referencia duradera", "pt-br": "Referência recorrente", it: "Riferimento evergreen", tr: "Uzun süredir referans gösterilen" }),
  tag("signal", "self-reported", "Author's own claim", "作者自述", { ja: "作者の自己申告", ko: "작성자 자체 보고", de: "Eigenangabe des Autors", fr: "Déclaré par l'auteur", ru: "Со слов автора", es: "Declarado por el autor", "pt-br": "Relato do próprio autor", it: "Dichiarato dall'autore", tr: "Geliştiricinin kendi beyanı" }),
  tag("signal", "top-earning", "Top earning", "真赚钱精选", { ja: "高収益ピックアップ", ko: "고수익 추천", de: "Umsatzstark", fr: "Meilleurs revenus", ru: "Высокий доход", es: "Mayores ingresos", "pt-br": "Maior faturamento", it: "Tra i più redditizi", tr: "En çok kazandıranlar" }),
  tag("signal", "playable-embed", "Playable embed", "外链可试玩", { ja: "埋め込み試遊可", ko: "바로 플레이 가능", de: "Direkt spielbar (Embed)", fr: "Jouable en intégré", ru: "Встроенный запуск", es: "Jugable integrado", "pt-br": "Jogável incorporado", it: "Giocabile in pagina", tr: "Sayfa içi oynanabilir" }),
  tag("signal", "ai-remake", "AI original remake", "热点原创复刻", { ja: "AI オリジナルリメイク", ko: "AI 오리지널 리메이크", de: "KI-Original-Remake", fr: "Remake original par IA", ru: "Оригинальный ИИ-ремейк", es: "Remake original con IA", "pt-br": "Recriação original por IA", it: "Remake originale con IA", tr: "Yapay zekâ ile özgün yeniden yapım" }),

];

export const gameBadges: GameBadge[] = [
  {
    id: "hot", en: "Hot", 'zh-CN': "热门",
    description: "Trending games by recent 7-day plays and remixes (editorial or algorithmic).", mode: "hybrid",
    i18n: { ja: "人気", ko: "인기", de: "Beliebt", fr: "Populaire", ru: "Хит", es: "Popular", "pt-br": "Em alta", it: "Di tendenza", tr: "Popüler" },
  },
  {
    id: "new", en: "New", 'zh-CN': "新品",
    description: "Recently added or newly promoted original templates.", mode: "hybrid",
    i18n: { ja: "新着", ko: "신규", de: "Neu", fr: "Nouveau", ru: "Новое", es: "Nuevo", "pt-br": "Novo", it: "Novità", tr: "Yeni" },
  },
  {
    id: "top-earning", en: "Top Earning", 'zh-CN': "TOP赚钱",
    description: "Templates with proven monetization reference or strong revenue potential.", mode: "editorial",
    i18n: { ja: "高収益", ko: "고수익", de: "Umsatzstark", fr: "Top revenus", ru: "Топ по доходу", es: "Más rentables", "pt-br": "Maior receita", it: "Più redditizi", tr: "Çok Kazandıran" },
  },
  {
    id: "featured", en: "Featured", 'zh-CN': "编辑精选",
    description: "Editorially curated showcase templates.", mode: "editorial",
    i18n: { ja: "注目", ko: "에디터 추천", de: "Empfohlen", fr: "À la une", ru: "Выбор редакции", es: "Destacado", "pt-br": "Destaque", it: "In evidenza", tr: "Öne Çıkan" },
  },
  {
    id: "ai-remake", en: "Hot Remake", 'zh-CN': "热点复刻",
    description: "Original source templates rebuilt from viral community or market hits.", mode: "editorial",
    i18n: { ja: "話題リメイク", ko: "인기 리메이크", de: "Trend-Remake", fr: "Remake tendance", ru: "Горячий ремейк", es: "Remake popular", "pt-br": "Remake em alta", it: "Remake di tendenza", tr: "Popüler Yeniden Yapım" },
  },
];

const tagsById = new Map(gameTags.map(entry => [entry.id, entry]));
const badgesById = new Map<string, GameBadge>(gameBadges.map(entry => [entry.id, entry]));
const dimensionOrder = new Map(gameTagDimensions.map((dimension, index) => [dimension.id, index]));
const tagOrder = new Map(gameTags.map((entry, index) => [entry.id, index]));
const badgeOrder = new Map<string, number>(gameBadges.map((entry, index) => [entry.id, index]));

export const GAME_TAG_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function gameTag(id: string): GameTag | undefined {
  return tagsById.get(id);
}

export function isGameTagId(id: unknown): id is string {
  return typeof id === 'string' && tagsById.has(id);
}

export function gameBadge(id: string): GameBadge | undefined {
  return badgesById.get(id);
}

export function isGameBadgeId(id: unknown): id is GameBadgeId {
  return typeof id === 'string' && badgesById.has(id);
}

/** Resolve a localized display name for any tag, dimension, or badge with English fallback. */
export function gameTagLabel(entry: GameTagLabel, locale: string): string {
  const normalized = locale.trim().toLowerCase();
  if (normalized === 'zh' || normalized === 'zh-cn') return entry['zh-CN'];
  if (normalized === 'en' || normalized.startsWith('en-')) return entry.en;
  if (normalized === 'pt-br' && entry.i18n?.['pt-br']) return entry.i18n['pt-br'];
  const direct = entry.i18n?.[normalized as GameTagExtraLocale];
  if (direct) return direct;
  const base = normalized.split('-')[0] as GameTagExtraLocale;
  return entry.i18n?.[base] ?? entry.en;
}

/** Known tags only, without duplicates, in table order (dimension first), so the same input always gives the same list. */
export function normalizeGameTags(ids: Iterable<unknown>): string[] {
  const known = new Set<string>();
  for (const id of ids) if (isGameTagId(id)) known.add(id);
  return [...known].sort((a, b) => (tagOrder.get(a) ?? 0) - (tagOrder.get(b) ?? 0));
}

/** Known editorial badges only, without duplicates, in table order. */
export function normalizeGameBadges(ids: Iterable<unknown>): GameBadgeId[] {
  const known = new Set<GameBadgeId>();
  for (const id of ids) if (isGameBadgeId(id)) known.add(id);
  return [...known].sort((a, b) => (badgeOrder.get(a) ?? 0) - (badgeOrder.get(b) ?? 0));
}

export function gameTagsByDimension(): Array<GameTagDimension & { tags: GameTag[] }> {
  return [...gameTagDimensions]
    .sort((a, b) => (dimensionOrder.get(a.id) ?? 0) - (dimensionOrder.get(b.id) ?? 0))
    .map(dimension => ({ ...dimension, tags: gameTags.filter(entry => entry.dimension === dimension.id) }));
}

// How values that already exist elsewhere map onto tags, so templates and boards can be tagged without new data.

/** A template or leaderboard genre (`shared/game-contract.ts`) as a tag id; null for values outside the table. */
export function gameGenreTag(genre: string | null | undefined): string | null {
  const id = `genre-${genre ?? ''}`;
  return tagsById.has(id) ? id : null;
}

/** A gameplay trend mechanic id (`gameMarketTrends.ts`) as a tag id. */
export function gameMechanicTag(mechanic: string | null | undefined): string | null {
  const id = `mechanic-${mechanic ?? ''}`;
  return tagsById.has(id) ? id : null;
}

/** A publish target id (`gamePublish/platforms.ts`) as a tag id; the two Douyin targets keep separate tags. */
export function gamePublishPlatformTag(platform: string | null | undefined): string | null {
  const alias: Record<string, string> = { 'douyin-minigame': 'douyin', douyin: 'douyin-interactive' };
  const id = `platform-${alias[platform ?? ''] ?? platform ?? ''}`;
  return tagsById.has(id) ? id : null;
}

/** A gameplay trend region as tag ids: `jp-kr` is two regions and `h5` is the web platform, not a place. */
export function gameTrendRegionTags(region: string | null | undefined): string[] {
  if (region === 'jp-kr') return ['region-jp', 'region-kr'];
  if (region === 'h5') return ['platform-web'];
  const id = `region-${region ?? ''}`;
  return tagsById.has(id) ? [id] : [];
}
