import { withLocaleFallback } from './locale.ts';

export const connectionLabels = withLocaleFallback({
  'en-US': {
    offline: 'Offline. Cloud features are unavailable.',
    slow: 'Slow connection. Uploads and generation may take longer.',
    service: 'Local service offline. Press {shortcut} to retry.', close: 'Close' },
  'zh-CN': {
    offline: '网络已断开，云端功能暂不可用。',
    slow: '网络较慢，上传和生成可能需要更长时间。',
    service: '本地服务已离线，按 {shortcut} 重试。', close: '关闭' },
  'ja-JP': { offline: 'オフラインです。クラウド機能は利用できません。', slow: '通信速度が低下しています。アップロードや生成に時間がかかる場合があります。', service: 'ローカルサービスがオフラインです。{shortcut} で再試行してください。', close: '閉じる' },
  'ko-KR': { offline: '오프라인입니다. 클라우드 기능을 사용할 수 없습니다.', slow: '연결이 느립니다. 업로드와 생성에 시간이 더 걸릴 수 있습니다.', service: '로컬 서비스가 오프라인입니다. {shortcut} 키로 다시 시도하세요.', close: '닫기' },
});
