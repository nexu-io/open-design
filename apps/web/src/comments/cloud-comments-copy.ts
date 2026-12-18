import type { Locale } from '../i18n/types';

export interface CloudCommentStreamStrings {
  title: string;
  annotate: string;
  modeElement: string;
  modeRegion: string;
  modePen: string;
  clearDrawing: string;
  filterAll: string;
  filterOpen: string;
  filterResolved: string;
  selectAllOpen: string;
  selectedCount: (count: number) => string;
  sendOne: string;
  sendToAi: (count: number) => string;
  sendingToAi: string;
  handoffReadyTitle: (count: number) => string;
  copyPrompt: string;
  copiedPrompt: string;
  markPendingReview: string;
  pendingReview: string;
  staleBadge: string;
  staleAnchorHint: string;
  reopen: string;
  resolve: string;
  resolved: string;
  locateOnCanvas: string;
  previewAlt: string;
  previewUnavailable: string;
  closePreview: string;
  addCommentTitle: string;
  commentPlaceholder: string;
  submitComment: string;
  submittingComment: string;
  cancel: string;
  emptyFilter: string;
  projectNote: string;
  agentBusyNotice: string;
}

const en: CloudCommentStreamStrings = {
  title: 'Comments',
  annotate: 'Annotate',
  modeElement: 'Element',
  modeRegion: 'Box',
  modePen: 'Draw',
  clearDrawing: 'Clear mark',
  filterAll: 'All',
  filterOpen: 'Open',
  filterResolved: 'Resolved',
  selectAllOpen: 'Select all open',
  selectedCount: n => `${n} selected`,
  sendOne: 'Send to AI',
  sendToAi: n => `Send to AI (${n})`,
  sendingToAi: 'Sending to AI…',
  handoffReadyTitle: n => `${n} ready to copy`,
  copyPrompt: 'Copy prompt',
  copiedPrompt: 'Copied',
  markPendingReview: 'Mark pending review',
  pendingReview: 'Pending review',
  staleBadge: 'Earlier version',
  staleAnchorHint: 'Element missing',
  reopen: 'Reopen',
  resolve: 'Resolve',
  resolved: 'Resolved',
  locateOnCanvas: 'Locate',
  previewAlt: 'Comment snapshot preview',
  previewUnavailable: 'Snapshot unavailable',
  closePreview: 'Close preview',
  addCommentTitle: 'New canvas comment',
  commentPlaceholder: 'Add a comment…',
  submitComment: 'Post comment',
  submittingComment: 'Posting…',
  cancel: 'Cancel',
  emptyFilter: 'No comments',
  projectNote: 'Project note',
  agentBusyNotice: 'AI is editing',
};

const zhCN: CloudCommentStreamStrings = {
  title: '画面批注',
  annotate: '画面批注',
  modeElement: '点选',
  modeRegion: '框选',
  modePen: '涂鸦',
  clearDrawing: '清除标记',
  filterAll: '全部',
  filterOpen: '未解决',
  filterResolved: '已解决',
  selectAllOpen: '全选未解决',
  selectedCount: n => `已选 ${n} 条`,
  sendOne: '交给 AI 修改',
  sendToAi: n => `交给 AI 修改 (${n})`,
  sendingToAi: '正在发送给 AI…',
  handoffReadyTitle: n => `已整理 ${n} 条批注`,
  copyPrompt: '复制指令',
  copiedPrompt: '已复制',
  markPendingReview: '标记为待复核',
  pendingReview: '待复核',
  staleBadge: '基于旧版',
  staleAnchorHint: '未找到原元素',
  reopen: '重新打开',
  resolve: '标为已解决',
  resolved: '已解决',
  locateOnCanvas: '定位元素',
  previewAlt: '批注快照',
  previewUnavailable: '快照暂不可用',
  closePreview: '关闭大图',
  addCommentTitle: '添加画面批注',
  commentPlaceholder: '写批注…',
  submitComment: '提交批注',
  submittingComment: '提交中…',
  cancel: '取消',
  emptyFilter: '暂无批注',
  projectNote: '项目批注',
  agentBusyNotice: 'AI 修改中',
};

const zhTW: CloudCommentStreamStrings = {
  title: '畫面批註',
  annotate: '畫面批註',
  modeElement: '點選',
  modeRegion: '框選',
  modePen: '塗鴉',
  clearDrawing: '清除標記',
  filterAll: '全部',
  filterOpen: '未解決',
  filterResolved: '已解決',
  selectAllOpen: '全選未解決',
  selectedCount: n => `已選 ${n} 則`,
  sendOne: '交給 AI 修改',
  sendToAi: n => `交給 AI 修改 (${n})`,
  sendingToAi: '正在傳送給 AI…',
  handoffReadyTitle: n => `已整理 ${n} 則批註`,
  copyPrompt: '複製指令',
  copiedPrompt: '已複製',
  markPendingReview: '標記為待覆核',
  pendingReview: '待覆核',
  staleBadge: '基於舊版',
  staleAnchorHint: '找不到原元素',
  reopen: '重新開啟',
  resolve: '標為已解決',
  resolved: '已解決',
  locateOnCanvas: '定位元素',
  previewAlt: '批註快照',
  previewUnavailable: '快照暫時無法載入',
  closePreview: '關閉大圖',
  addCommentTitle: '新增畫面批註',
  commentPlaceholder: '寫批註…',
  submitComment: '送出批註',
  submittingComment: '送出中…',
  cancel: '取消',
  emptyFilter: '暫無批註',
  projectNote: '專案批註',
  agentBusyNotice: 'AI 修改中',
};

export function getCloudCommentStreamCopy(locale: Locale): CloudCommentStreamStrings {
  if (locale === 'zh-CN') return zhCN;
  if (locale === 'zh-TW') return zhTW;
  return en;
}
