import updateCacheText from './update-cache-text.json' with { type: 'json' };

export { storageGroups, type StorageGroup, type StorageRow, type StorageCommand, type StorageAction } from './storage-contract.ts';

export function formatStorage(bytes: number, locale: string, partial = false) {
  if (partial && !bytes) return '—';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let unit = 0;
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024;
    unit++;
  }
  const known = partial ? Math.floor(bytes * 10) / 10 : bytes;
  return (partial ? '≥ ' : '') + known.toLocaleString(locale, { maximumFractionDigits: 1 }) + ' ' + units[unit];
}

export const storageText = {
  'zh-CN': {
    ...updateCacheText['zh-CN'],
    title: '存储与缓存', projects: '项目与媒体', models: 'MiniMax H3 和 OpenSkydive 本地权重', templates: '模板包缓存',
    vision: '人脸识别缓存', logs: '应用与 H3 日志', crashes: '崩溃转储',
    refresh: '刷新', open: '打开目录', cancel: '取消', clean: '清理', remove: '删除权重', scanning: '正在计算占用空间…',
    partial: '部分文件无法读取或受保护', failure: '操作未完成。请确认本地模型已停止运行，刷新后重试。',
    hint: '项目仅统计本机项目目录。只清理已识别的文件，不跟随符号链接。',
    warning: '此操作无法撤销。', modelWarning: '将删除 MiniMax H3 和 OpenSkydive 的本地模型文件。再次使用时需重新下载。外接盘链接和自定义模型目录会保留。',
  },
  'en-US': {
    ...updateCacheText['en-US'],
    title: 'Storage and cache', projects: 'Projects and media', models: 'Local MiniMax H3 and OpenSkydive weights', templates: 'Template bundles',
    vision: 'Face detection cache', logs: 'App and H3 logs', crashes: 'Crash dumps',
    refresh: 'Refresh', open: 'Open folder', cancel: 'Cancel', clean: 'Clear', remove: 'Delete weights', scanning: 'Calculating storage…',
    partial: 'Some files are protected or unreadable', failure: 'Operation incomplete. Stop local model tasks, refresh and try again.',
    hint: 'Projects include only the local projects folder. Cleanup skips links and unrecognized files.',
    warning: 'This cannot be undone.', modelWarning: 'This deletes local MiniMax H3 and OpenSkydive model files. Download them again to use them. Linked and custom model folders are preserved.',
  },
  'ja-JP': {
    ...updateCacheText['ja-JP'],
    title: 'ストレージとキャッシュ', projects: 'プロジェクトとメディア', models: 'MiniMax H3 と OpenSkydive のローカル重み', templates: 'テンプレートパッケージ',
    vision: '顔認識キャッシュ', logs: 'アプリと H3 のログ', crashes: 'クラッシュダンプ',
    refresh: '更新', open: 'フォルダを開く', cancel: 'キャンセル', clean: '消去', remove: '重みを削除', scanning: '使用量を計算中…',
    partial: '保護されているか読み込めないファイルがあります', failure: '操作を完了できません。ローカルモデルを停止して更新し、もう一度お試しください。',
    hint: 'ローカルのプロジェクトフォルダのみ集計します。リンクと識別できないファイルは削除しません。',
    warning: 'この操作は取り消せません。', modelWarning: 'MiniMax H3 と OpenSkydive のローカルモデルを削除します。再利用には再ダウンロードが必要です。リンク先とカスタムフォルダは保持されます。',
  },
  'ko-KR': {
    ...updateCacheText['ko-KR'],
    title: '저장 공간 및 캐시', projects: '프로젝트 및 미디어', models: '로컬 MiniMax H3 및 OpenSkydive 가중치', templates: '템플릿 패키지',
    vision: '얼굴 인식 캐시', logs: '앱 및 H3 로그', crashes: '충돌 덤프',
    refresh: '새로고침', open: '폴더 열기', cancel: '취소', clean: '지우기', remove: '가중치 삭제', scanning: '저장 공간 계산 중…',
    partial: '일부 파일은 보호되어 있거나 읽을 수 없습니다', failure: '작업을 완료하지 못했습니다. 로컬 모델 작업을 중지하고 새로고침한 후 다시 시도하세요.',
    hint: '로컬 프로젝트 폴더만 집계합니다. 링크와 식별되지 않은 파일은 삭제하지 않습니다.',
    warning: '이 작업은 취소할 수 없습니다.', modelWarning: '로컬 MiniMax H3 및 OpenSkydive 모델 파일을 삭제합니다. 다시 사용하려면 다시 다운로드해야 합니다. 연결된 폴더와 사용자 지정 폴더는 유지됩니다.',
  },
} as const;

export function getStorageText(locale: string) {
  return storageText[locale as keyof typeof storageText] ?? storageText['en-US'];
}
