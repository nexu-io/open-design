import { quoteSpec } from './quote-spec.ts';
import { cloudEn, cloudZh, unconfirmedResult } from './cloud.ts';
import { jaStageActors, koStageActors } from './stage3d.ts';
import { en as enBase } from './en.ts';
import { zh as zhBase } from './zh.ts';
import { enCanvasDraft, zhCanvasDraft } from './canvas-draft.ts';
import { openskydiveJa, voiceCompanionKo, voiceCompanionJa, openskydiveKo } from './openskydive.ts';
import {
  enSeedanceBanner,
  jaSeedanceBanner,
  koSeedanceBanner,
  zhSeedanceBanner,
} from './seedance-banner.ts';
import { extraHomeOverlays, featuredWallCopy } from './home-locales.ts';
import { locales, type Locale } from './locale.ts';
export type { Locale } from './locale.ts';
export { featuredWallCopy } from './home-locales.ts';

const en = { ...enBase, cloud: cloudEn, canvasDraft: enCanvasDraft, seedanceBanner: enSeedanceBanner, featuredWall: featuredWallCopy['en-US'] };
const zh = { ...zhBase, cloud: cloudZh, canvasDraft: zhCanvasDraft, seedanceBanner: zhSeedanceBanner, featuredWall: featuredWallCopy['zh-CN'] };
export type TranslationDict = typeof zh;

const jaNavigation = {
  cloudBalanceLabel: 'クラウド残高', apiBalanceLabel: 'API 残高',
  home: 'ホーム', projects: 'プロジェクト', assets: '素材', plugins: 'プラグイン',
  community: 'コミュニティ', academy: 'アカデミー', featured: 'おすすめ', challenge: 'クリエイターチャレンジ',
  language: '言語', feedback: 'フィードバック', settings: '設定', signIn: 'OpenDesign でログイン',
  signOut: 'ログアウト', byokMode: 'ローカル API キー', help: 'ヘルプ', shortcuts: 'ショートカット',
  darkMode: 'ダークモード', lightMode: 'ライトモード', newProject: '新規プロジェクト', projectSwitcher: 'プロジェクトを切り替える',
} satisfies Partial<Record<keyof typeof en.app, string>>;
const koNavigation = {
  cloudBalanceLabel: '클라우드 잔액', apiBalanceLabel: 'API 잔액',
  home: '홈', projects: '프로젝트', assets: '에셋', plugins: '플러그인',
  community: '커뮤니티', academy: '아카데미', featured: '추천', challenge: '크리에이터 챌린지',
  language: '언어', feedback: '피드백', settings: '설정', signIn: 'OpenDesign으로 로그인',
  signOut: '로그아웃', byokMode: '로컬 API 키', help: '도움말', shortcuts: '단축키',
  darkMode: '다크 모드', lightMode: '라이트 모드', newProject: '새 프로젝트', projectSwitcher: '프로젝트 전환',
} satisfies Partial<Record<keyof typeof en.app, string>>;

export const navigationOverrides = { 'ja-JP': jaNavigation, 'ko-KR': koNavigation };

function applyHomeOverlay(
  base: { app: Record<string, unknown>; home: Record<string, unknown>; community: Record<string, unknown> } & Record<string, unknown>,
  locale: Locale,
): TranslationDict {
  const overlay = extraHomeOverlays[locale];
  return {
    ...base,
    quoteSpec: quoteSpec[locale],
    cloud: { ...cloudEn, confirmUncertain: unconfirmedResult[locale] },
    featuredWall: featuredWallCopy[locale],
    ...(overlay?.seedanceBanner ? { seedanceBanner: overlay.seedanceBanner } : {}),
    ...(overlay?.agentStatus ? { agentStatus: overlay.agentStatus } : {}),
    ...(overlay?.app ? { app: { ...base.app, ...overlay.app } } : {}),
    ...(overlay?.home ? { home: { ...base.home, ...overlay.home } } : {}),
    ...(overlay?.community ? { community: { ...base.community, ...overlay.community } } : {}),
  } as unknown as TranslationDict;
}

const jaBase = { ...en,
  plugins: { ...en.plugins, repair: '修復', staleSession: 'HTTP セッションの認証情報またはアドレスが無効です。「修復」を選んでこのアプリに再接続してください。' },
  desktopControls: { projects: '開いているプロジェクト', model: 'モデル名', script: 'モデリングスクリプト' },
  openskydive: openskydiveJa,
  voiceCompanion: voiceCompanionJa,
  stageActors: jaStageActors,
  seedanceBanner: jaSeedanceBanner,
  review: { captions: '字幕', version: 'バージョン', download: 'ダウンロード' },
  agentStatus: {
    step: '毎回確認', auto: '自動承認', change: '承認方法を変更',
    unread: (count: number) => `未読 ${count} 件`,
  },
  app: { ...en.app,
  mediaPreview: { original: 'オリジナルをプレビュー', insertHint: 'キャンバスにドラッグするか、＋をクリックして追加', add: 'キャンバスに追加', saved: '保存しました', failed: 'ファイルを保存できませんでした。もう一度お試しください。' },
  ...jaNavigation,
} };
const koBase = { ...en,
  plugins: { ...en.plugins, repair: '복구', staleSession: 'HTTP 세션 인증 정보 또는 주소가 유효하지 않습니다. ‘복구’를 선택해 이 앱에 다시 연결하세요.' },
  desktopControls: { projects: '열린 프로젝트', model: '모델 이름', script: '모델링 스크립트' },
  openskydive: openskydiveKo,
  voiceCompanion: voiceCompanionKo,
  stageActors: koStageActors,
  seedanceBanner: koSeedanceBanner,
  review: { captions: '자막', version: '버전', download: '다운로드' },
  agentStatus: {
    step: '단계별 확인', auto: '자동 승인', change: '승인 방식 변경',
    unread: (count: number) => `읽지 않음 ${count}개`,
  },
  app: { ...en.app,
  mediaPreview: { original: '원본 미리보기', insertHint: '캔버스로 드래그하거나 +를 클릭하여 추가', add: '캔버스에 추가', saved: '저장됨', failed: '파일을 저장하지 못했습니다. 다시 시도해 주세요.' },
  ...koNavigation,
} };

const dictionaries = {} as Record<Locale, TranslationDict>;
for (const loc of locales) {
  if (loc === 'zh-CN') dictionaries[loc] = zh;
  else if (loc === 'en-US') dictionaries[loc] = en as unknown as TranslationDict;
  else if (loc === 'ja-JP') dictionaries[loc] = applyHomeOverlay(jaBase, loc);
  else if (loc === 'ko-KR') dictionaries[loc] = applyHomeOverlay(koBase, loc);
  else dictionaries[loc] = applyHomeOverlay(en, loc);
}

export function getTranslations(locale: Locale): TranslationDict {
  return dictionaries[locale] ?? (en as unknown as TranslationDict);
}
export { zh, en };
