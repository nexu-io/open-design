import { withLocaleFallback, type Locale } from './locale.ts';

export interface TaskQueueCopy {
  title: string;
  statusTabs: {
    all: string;
    active: string;
    completed: string;
    failed: string;
  };
  mediaTypes: {
    all: string;
    image: string;
    video: string;
    audio: string;
    '3d': string;
    other: string;
  };
  failedSectionTitle: (count: number) => string;
  retry: string;
  retryAll: (count: number) => string;
  retrying: string;
  locateNode: string;
  skippedUpstream: string;
  showMore: (remaining: number) => string;
  empty: string;
  emptyFiltered: string;
  resetFilters: string;
  justNow: string;
  secondsAgo: (seconds: number) => string;
  minutesAgo: (minutes: number) => string;
  hoursAgo: (hours: number) => string;
  daysAgo: (days: number) => string;
  eyebrowQueued: string;
  eyebrowFailed: string;
  triggerFailed: (failed: number) => string;
  triggerRunningAndFailed: (running: number, failed: number) => string;
  partialRetrySkipped: (skipped: number) => string;
  noRetryableFailures: string;
  errors: {
    generationFailed: string;
    contentPolicy: string;
    inputPolicy: string;
    invalidResolution: string;
    modelUnpriced: string;
    missingCanvas: string;
    missingAsset: string;
    quoteExpired: string;
    accessLost: string;
    sessionExpired: string;
    stitchFailed: string;
    uploadFailed: string;
    planExpired: string;
  };
}

const zhCN: TaskQueueCopy = {
  title: '任务队列',
  statusTabs: {
    all: '全部',
    active: '进行中',
    completed: '已完成',
    failed: '失败',
  },
  mediaTypes: {
    all: '全部',
    image: '图片',
    video: '视频',
    audio: '音频',
    '3d': '3D',
    other: '其他',
  },
  failedSectionTitle: (count) => `${count} 个失败任务`,
  retry: '重试',
  retryAll: (count) => `一键重试 (${count})`,
  retrying: '提交中…',
  locateNode: '定位到画布节点',
  skippedUpstream: '上游节点失败，已跳过',
  showMore: (remaining) => `展开其余 ${remaining} 条历史记录`,
  empty: '暂无任务记录',
  emptyFiltered: '当前筛选条件下暂无任务',
  resetFilters: '重置筛选',
  justNow: '刚刚',
  secondsAgo: (s) => `${s} 秒前`,
  minutesAgo: (m) => `${m} 分钟前`,
  hoursAgo: (h) => `${h} 小时前`,
  daysAgo: (d) => `${d} 天前`,
  eyebrowQueued: '排队中',
  eyebrowFailed: '失败',
  triggerFailed: (failed) => `${failed} 个任务失败`,
  triggerRunningAndFailed: (running, failed) => `${running} 个进行中 · ${failed} 个失败`,
  partialRetrySkipped: (skipped) => `已跳过 ${skipped} 个缺少必填参数或模型未就绪的节点，请检查后重试`,
  noRetryableFailures: '当前没有可直接重试的失败节点，请先检查节点配置',
  errors: {
    generationFailed: '生成失败，请稍后重试',
    contentPolicy: '内容未通过安全审核，请调整提示词或参考素材后重试',
    inputPolicy: '输入提示词或参考图未通过安全审核，请调整后重试',
    invalidResolution: '所选分辨率与当前模型不兼容，请调整后重试',
    modelUnpriced: '当前模型暂不可用，请切换其他模型后重试',
    missingCanvas: '画布内容已变更，请刷新后重试',
    missingAsset: '上游素材未就绪或已缺失，请先完成上游节点',
    quoteExpired: '报价已过期，请点击重试重新获取报价',
    accessLost: '当前工作区暂无写入权限，请检查权限后重试',
    sessionExpired: 'OpenDesign 登录已过期，请重新登录后重试',
    stitchFailed: '视频合成失败，分镜素材已保留，请点击重试',
    uploadFailed: '参考素材上传失败，请检查网络后重试',
    planExpired: '执行计划已过期，请点击重试重新提交',
  },
};

const enUS: TaskQueueCopy = {
  title: 'Task Queue',
  statusTabs: {
    all: 'All',
    active: 'Active',
    completed: 'Completed',
    failed: 'Failed',
  },
  mediaTypes: {
    all: 'All',
    image: 'Image',
    video: 'Video',
    audio: 'Audio',
    '3d': '3D',
    other: 'Other',
  },
  failedSectionTitle: (count) => `${count} failed`,
  retry: 'Retry',
  retryAll: (count) => `Retry all (${count})`,
  retrying: 'Retrying…',
  locateNode: 'Focus node on canvas',
  skippedUpstream: 'Skipped because an upstream node failed',
  showMore: (remaining) => `Show ${remaining} more`,
  empty: 'No tasks yet',
  emptyFiltered: 'No tasks match the current filter',
  resetFilters: 'Reset filters',
  justNow: 'Just now',
  secondsAgo: (s) => `${s}s ago`,
  minutesAgo: (m) => `${m}m ago`,
  hoursAgo: (h) => `${h}h ago`,
  daysAgo: (d) => `${d}d ago`,
  eyebrowQueued: 'Queued',
  eyebrowFailed: 'Failed',
  triggerFailed: (failed) => `${failed} failed`,
  triggerRunningAndFailed: (running, failed) => `${running} active · ${failed} failed`,
  partialRetrySkipped: (skipped) =>
    `Skipped ${skipped} node(s) with incomplete inputs or unavailable models.`,
  noRetryableFailures: 'No failed nodes are ready to retry. Check node settings first.',
  errors: {
    generationFailed: 'Generation failed. Please try again.',
    contentPolicy: 'Content did not pass safety checks. Adjust your prompt or references.',
    inputPolicy: 'Prompt or reference input did not pass safety checks. Edit and retry.',
    invalidResolution: 'Selected resolution is unsupported by this model. Adjust and retry.',
    modelUnpriced: 'This model is currently unavailable. Switch models and try again.',
    missingCanvas: 'The canvas changed. Refresh and try again.',
    missingAsset: 'Upstream media is missing or incomplete. Generate upstream nodes first.',
    quoteExpired: 'The quote expired. Click Retry to request a fresh quote.',
    accessLost: 'Write access to this workspace is unavailable.',
    sessionExpired: 'OpenDesign session expired. Sign in again to continue.',
    stitchFailed: 'Video stitch failed. Your clips are preserved — click Retry.',
    uploadFailed: 'Reference upload failed. Check your connection and try again.',
    planExpired: 'The generation plan expired. Click Retry to start a new run.',
  },
};

const jaJP: TaskQueueCopy = {
  ...enUS,
  title: 'タスクキュー',
  statusTabs: { all: 'すべて', active: '進行中', completed: '完了', failed: '失敗' },
  mediaTypes: { all: 'すべて', image: '画像', video: '動画', audio: '音声', '3d': '3D', other: 'その他' },
  failedSectionTitle: (count) => `${count} 件の失敗`,
  retry: '再試行',
  retryAll: (count) => `すべて再試行 (${count})`,
  retrying: '送信中…',
  locateNode: 'キャンバス上のノードを表示',
  skippedUpstream: '上流ノードが失敗したためスキップされました',
  showMore: (remaining) => `さらに ${remaining} 件表示`,
  empty: 'タスクはまだありません',
  emptyFiltered: '条件に一致するタスクがありません',
  resetFilters: 'フィルターをリセット',
  justNow: 'たった今',
  secondsAgo: (s) => `${s}秒前`,
  minutesAgo: (m) => `${m}分前`,
  hoursAgo: (h) => `${h}時間前`,
  daysAgo: (d) => `${d}日前`,
  eyebrowQueued: '待機中',
  eyebrowFailed: '失敗',
  triggerFailed: (failed) => `${failed} 件失敗`,
  triggerRunningAndFailed: (running, failed) => `${running} 件進行中 · ${failed} 件失敗`,
};

const koKR: TaskQueueCopy = {
  ...enUS,
  title: '작업 대기열',
  statusTabs: { all: '전체', active: '진행 중', completed: '완료', failed: '실패' },
  mediaTypes: { all: '전체', image: '이미지', video: '비디오', audio: '오디오', '3d': '3D', other: '기타' },
  failedSectionTitle: (count) => `${count}개 실패`,
  retry: '다시 시도',
  retryAll: (count) => `모두 다시 시도 (${count})`,
  retrying: '요청 중…',
  locateNode: '캔버스 노드로 이동',
  skippedUpstream: '상위 노드가 실패하여 건너뛰었습니다',
  showMore: (remaining) => `${remaining}개 더 보기`,
  empty: '작업 기록이 없습니다',
  emptyFiltered: '현재 필터와 일치하는 작업이 없습니다',
  resetFilters: '필터 초기화',
  justNow: '방금 전',
  secondsAgo: (s) => `${s}초 전`,
  minutesAgo: (m) => `${m}분 전`,
  hoursAgo: (h) => `${h}시간 전`,
  daysAgo: (d) => `${d}일 전`,
  eyebrowQueued: '대기 중',
  eyebrowFailed: '실패',
  triggerFailed: (failed) => `${failed}개 실패`,
  triggerRunningAndFailed: (running, failed) => `${running}개 진행 중 · ${failed}개 실패`,
};

const deDE: TaskQueueCopy = {
  ...enUS,
  title: 'Aufgabenwarteschlange',
  statusTabs: { all: 'Alle', active: 'Aktiv', completed: 'Fertig', failed: 'Fehler' },
  mediaTypes: { all: 'Alle', image: 'Bild', video: 'Video', audio: 'Audio', '3d': '3D', other: 'Sonstige' },
  failedSectionTitle: (count) => `${count} fehlgeschlagen`,
  retry: 'Wiederholen',
  retryAll: (count) => `Alle wiederholen (${count})`,
  retrying: 'Wird gesendet…',
  locateNode: 'Knoten auf der Leinwand anzeigen',
  skippedUpstream: 'Übersprungen wegen vorgelagertem Fehler',
  showMore: (remaining) => `${remaining} weitere anzeigen`,
  empty: 'Noch keine Aufgaben',
  emptyFiltered: 'Keine passenden Aufgaben',
  resetFilters: 'Filter zurücksetzen',
  justNow: 'Gerade eben',
  secondsAgo: (s) => `vor ${s}s`,
  minutesAgo: (m) => `vor ${m}m`,
  hoursAgo: (h) => `vor ${h}h`,
  daysAgo: (d) => `vor ${d}T`,
  eyebrowQueued: 'Wartend',
  eyebrowFailed: 'Fehler',
  triggerFailed: (failed) => `${failed} fehlgeschlagen`,
  triggerRunningAndFailed: (running, failed) => `${running} aktiv · ${failed} Fehler`,
};

const esES: TaskQueueCopy = {
  ...enUS,
  title: 'Cola de tareas',
  statusTabs: { all: 'Todo', active: 'En curso', completed: 'Hecho', failed: 'Fallido' },
  mediaTypes: { all: 'Todo', image: 'Imagen', video: 'Vídeo', audio: 'Audio', '3d': '3D', other: 'Otros' },
  failedSectionTitle: (count) => `${count} con error`,
  retry: 'Reintentar',
  retryAll: (count) => `Reintentar todo (${count})`,
  retrying: 'Reintentando…',
  locateNode: 'Ubicar nodo en el lienzo',
  skippedUpstream: 'Omitido por fallo en un nodo anterior',
  showMore: (remaining) => `Mostrar ${remaining} más`,
  empty: 'Aún no hay tareas',
  emptyFiltered: 'No hay tareas para este filtro',
  resetFilters: 'Restablecer filtros',
  justNow: 'Ahora mismo',
  secondsAgo: (s) => `hace ${s}s`,
  minutesAgo: (m) => `hace ${m}m`,
  hoursAgo: (h) => `hace ${h}h`,
  daysAgo: (d) => `hace ${d}d`,
  eyebrowQueued: 'En cola',
  eyebrowFailed: 'Error',
  triggerFailed: (failed) => `${failed} con error`,
  triggerRunningAndFailed: (running, failed) => `${running} en curso · ${failed} con error`,
};

const frFR: TaskQueueCopy = {
  ...enUS,
  title: 'File des tâches',
  statusTabs: { all: 'Tout', active: 'En cours', completed: 'Terminé', failed: 'Échec' },
  mediaTypes: { all: 'Tout', image: 'Image', video: 'Vidéo', audio: 'Audio', '3d': '3D', other: 'Autre' },
  failedSectionTitle: (count) => `${count} en échec`,
  retry: 'Réessayer',
  retryAll: (count) => `Tout réessayer (${count})`,
  retrying: 'Nouvelle tentative…',
  locateNode: 'Afficher le nœud sur le canevas',
  skippedUpstream: 'Ignoré suite à un échec en amont',
  showMore: (remaining) => `Afficher ${remaining} de plus`,
  empty: 'Aucune tâche pour le moment',
  emptyFiltered: 'Aucune tâche ne correspond au filtre',
  resetFilters: 'Réinitialiser les filtres',
  justNow: 'À l’instant',
  secondsAgo: (s) => `il y a ${s}s`,
  minutesAgo: (m) => `il y a ${m}m`,
  hoursAgo: (h) => `il y a ${h}h`,
  daysAgo: (d) => `il y a ${d}j`,
  eyebrowQueued: 'En attente',
  eyebrowFailed: 'Échec',
  triggerFailed: (failed) => `${failed} en échec`,
  triggerRunningAndFailed: (running, failed) => `${running} en cours · ${failed} en échec`,
};

const itIT: TaskQueueCopy = {
  ...enUS,
  title: 'Coda attività',
  statusTabs: { all: 'Tutte', active: 'In corso', completed: 'Completate', failed: 'Errori' },
  mediaTypes: { all: 'Tutte', image: 'Immagine', video: 'Video', audio: 'Audio', '3d': '3D', other: 'Altro' },
  failedSectionTitle: (count) => `${count} non riuscite`,
  retry: 'Riprova',
  retryAll: (count) => `Riprova tutte (${count})`,
  retrying: 'Invio…',
  locateNode: 'Mostra nodo sulla tela',
  skippedUpstream: 'Saltato per errore in un nodo precedente',
  showMore: (remaining) => `Mostra altri ${remaining}`,
  empty: 'Nessuna attività',
  emptyFiltered: 'Nessuna attività per questo filtro',
  resetFilters: 'Reimposta filtri',
  justNow: 'Adesso',
  secondsAgo: (s) => `${s}s fa`,
  minutesAgo: (m) => `${m}m fa`,
  hoursAgo: (h) => `${h}h fa`,
  daysAgo: (d) => `${d}g fa`,
  eyebrowQueued: 'In coda',
  eyebrowFailed: 'Errore',
  triggerFailed: (failed) => `${failed} errori`,
  triggerRunningAndFailed: (running, failed) => `${running} in corso · ${failed} errori`,
};

const ptBR: TaskQueueCopy = {
  ...enUS,
  title: 'Fila de tarefas',
  statusTabs: { all: 'Todas', active: 'Ativas', completed: 'Concluídas', failed: 'Falhas' },
  mediaTypes: { all: 'Todas', image: 'Imagem', video: 'Vídeo', audio: 'Áudio', '3d': '3D', other: 'Outros' },
  failedSectionTitle: (count) => `${count} com falha`,
  retry: 'Tentar novamente',
  retryAll: (count) => `Tentar todas (${count})`,
  retrying: 'Reenviando…',
  locateNode: 'Localizar nó na tela',
  skippedUpstream: 'Ignorado devido a falha no nó anterior',
  showMore: (remaining) => `Mostrar mais ${remaining}`,
  empty: 'Nenhuma tarefa ainda',
  emptyFiltered: 'Nenhuma tarefa corresponde ao filtro',
  resetFilters: 'Limpar filtros',
  justNow: 'Agora mesmo',
  secondsAgo: (s) => `há ${s}s`,
  minutesAgo: (m) => `há ${m}m`,
  hoursAgo: (h) => `há ${h}h`,
  daysAgo: (d) => `há ${d}d`,
  eyebrowQueued: 'Na fila',
  eyebrowFailed: 'Falha',
  triggerFailed: (failed) => `${failed} falhas`,
  triggerRunningAndFailed: (running, failed) => `${running} ativas · ${failed} falhas`,
};

const ruRU: TaskQueueCopy = {
  ...enUS,
  title: 'Очередь задач',
  statusTabs: { all: 'Все', active: 'В работе', completed: 'Готово', failed: 'Ошибки' },
  mediaTypes: { all: 'Все', image: 'Изобр.', video: 'Видео', audio: 'Аудио', '3d': '3D', other: 'Другое' },
  failedSectionTitle: (count) => `Ошибок: ${count}`,
  retry: 'Повторить',
  retryAll: (count) => `Повторить все (${count})`,
  retrying: 'Отправка…',
  locateNode: 'Перейти к узлу на холсте',
  skippedUpstream: 'Пропущено из-за ошибки предыдущего узла',
  showMore: (remaining) => `Показать ещё ${remaining}`,
  empty: 'Задач пока нет',
  emptyFiltered: 'Нет задач по текущему фильтру',
  resetFilters: 'Сбросить фильтры',
  justNow: 'Только что',
  secondsAgo: (s) => `${s}с назад`,
  minutesAgo: (m) => `${m}м назад`,
  hoursAgo: (h) => `${h}ч назад`,
  daysAgo: (d) => `${d}д назад`,
  eyebrowQueued: 'В очереди',
  eyebrowFailed: 'Ошибка',
  triggerFailed: (failed) => `Ошибок: ${failed}`,
  triggerRunningAndFailed: (running, failed) => `В работе: ${running} · Ошибок: ${failed}`,
};

const trTR: TaskQueueCopy = {
  ...enUS,
  title: 'Görev Kuyruğu',
  statusTabs: { all: 'Tümü', active: 'Aktif', completed: 'Tamamlandı', failed: 'Hatalı' },
  mediaTypes: { all: 'Tümü', image: 'Görsel', video: 'Video', audio: 'Ses', '3d': '3D', other: 'Diğer' },
  failedSectionTitle: (count) => `${count} başarısız`,
  retry: 'Yeniden dene',
  retryAll: (count) => `Tümünü yeniden dene (${count})`,
  retrying: 'Gönderiliyor…',
  locateNode: 'Tuvaldeki düğüme git',
  skippedUpstream: 'Üst düğüm başarısız olduğu için atlandı',
  showMore: (remaining) => `${remaining} kayıt daha göster`,
  empty: 'Henüz görev yok',
  emptyFiltered: 'Filtreyle eşleşen görev yok',
  resetFilters: 'Filtreleri sıfırla',
  justNow: 'Az önce',
  secondsAgo: (s) => `${s} sn önce`,
  minutesAgo: (m) => `${m} dk önce`,
  hoursAgo: (h) => `${h} sa önce`,
  daysAgo: (d) => `${d} gün önce`,
  eyebrowQueued: 'Sırada',
  eyebrowFailed: 'Hata',
  triggerFailed: (failed) => `${failed} hata`,
  triggerRunningAndFailed: (running, failed) => `${running} aktif · ${failed} hata`,
};

export const taskQueueCopy: Record<Locale, TaskQueueCopy> = withLocaleFallback({
  'zh-CN': zhCN,
  'en-US': enUS,
  'ja-JP': jaJP,
  'ko-KR': koKR,
  'de-DE': deDE,
  'es-ES': esES,
  'fr-FR': frFR,
  'it-IT': itIT,
  'pt-BR': ptBR,
  'ru-RU': ruRU,
  'tr-TR': trTR,
});

export function getTaskQueueCopy(locale: Locale): TaskQueueCopy {
  return taskQueueCopy[locale] ?? enUS;
}
