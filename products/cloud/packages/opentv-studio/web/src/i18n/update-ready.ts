import { BRAND } from '../../../../../packages/opentv-shared/brand.ts';
import { withLocaleFallback, type Locale } from './locale';

const text = withLocaleFallback({
  'zh-CN': {
    title: (version: string) => `${BRAND.displayName} ${version} 新版本已就绪`,
    body: '重启即可完成更新。重启前会保存画布；有生成或 Agent 任务在运行时会先提示你。',
    restart: '立即重启更新',
    later: '稍后',
    status: (version: string) => `新版本 ${version} 已就绪`,
    region: '应用更新',
  },
  'en-US': {
    title: (version: string) => `${BRAND.displayName} ${version} is ready`,
    body: 'Restart to finish updating. Your canvas is saved first, and you are asked to wait if generations or agents are running.',
    restart: 'Restart to Update',
    later: 'Later',
    status: (version: string) => `Version ${version} is ready to install`,
    region: 'App update',
  },
  'ja-JP': {
    title: (version: string) => `${BRAND.displayName} ${version} の準備ができました`,
    body: '再起動すると更新が完了します。キャンバスは先に保存され、生成やエージェントの実行中は待つよう案内されます。',
    restart: '再起動して更新',
    later: '後で',
    status: (version: string) => `新しいバージョン ${version} の準備ができました`,
    region: 'アプリの更新',
  },
  'ko-KR': {
    title: (version: string) => `${BRAND.displayName} ${version} 준비 완료`,
    body: '다시 시작하면 업데이트가 완료됩니다. 캔버스는 먼저 저장되며, 생성이나 에이전트가 실행 중이면 기다리도록 안내합니다.',
    restart: '다시 시작하여 업데이트',
    later: '나중에',
    status: (version: string) => `새 버전 ${version} 준비 완료`,
    region: '앱 업데이트',
  },
});

export function updateReadyText(locale: string) {
  return text[locale as Locale] ?? text['en-US'];
}
