import type { Locale } from '../i18n/types';

export interface CloudCommentStreamStrings {
  title: string;
  annotate: string;
  annotateHint: string;
  modeElement: string;
  modeRegion: string;
  modePen: string;
  clearDrawing: string;
  filterAll: string;
  filterOpen: string;
  filterResolved: string;
  selectAllOpen: string;
  selectedCount: (count: number) => string;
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
  annotateHint: 'Pick an element, drag a box, or draw on the canvas to attach a visual comment.',
  modeElement: 'Element',
  modeRegion: 'Box',
  modePen: 'Draw',
  clearDrawing: 'Clear mark',
  filterAll: 'All',
  filterOpen: 'Open',
  filterResolved: 'Resolved',
  selectAllOpen: 'Select all open',
  selectedCount: n => `${n} selected`,
  sendToAi: n => `Send to AI (${n})`,
  sendingToAi: 'Sending to AI…',
  handoffReadyTitle: n => `Packaged ${n} comment(s) for AI revision`,
  copyPrompt: 'Copy prompt',
  copiedPrompt: 'Copied',
  markPendingReview: 'Mark pending review',
  pendingReview: 'Pending review',
  staleBadge: 'Earlier version',
  staleAnchorHint: 'Anchor not found in current version; original snapshot preserved.',
  reopen: 'Reopen',
  resolve: 'Resolve',
  resolved: 'Resolved',
  locateOnCanvas: 'Locate',
  previewAlt: 'Comment snapshot preview',
  previewUnavailable: 'Snapshot unavailable',
  closePreview: 'Close preview',
  addCommentTitle: 'New canvas comment',
  commentPlaceholder: 'Describe what should change here…',
  submitComment: 'Post comment',
  submittingComment: 'Posting…',
  cancel: 'Cancel',
  emptyFilter: 'No comments in this view.',
  projectNote: 'Project note',
  agentBusyNotice: 'AI is currently editing this project. Sending comments to AI will resume once it finishes.',
};

const zhCN: CloudCommentStreamStrings = {
  title: '画面批注',
  annotate: '画面批注',
  annotateHint: '点选画布元素、拖拽框选区域或手绘涂鸦，提交时自动捕获当前视口快照。',
  modeElement: '点选元素',
  modeRegion: '框选区域',
  modePen: '涂鸦标记',
  clearDrawing: '清除标记',
  filterAll: '全部',
  filterOpen: '未解决',
  filterResolved: '已解决',
  selectAllOpen: '全选未解决',
  selectedCount: n => `已选 ${n} 条`,
  sendToAi: n => `交给 AI 修改 (${n})`,
  sendingToAi: '正在发送给 AI…',
  handoffReadyTitle: n => `已打包 ${n} 条批注交给 AI 改版`,
  copyPrompt: '复制改版指令',
  copiedPrompt: '已复制',
  markPendingReview: '标记为待复核',
  pendingReview: '待复核',
  staleBadge: '基于旧版',
  staleAnchorHint: '当前版本中未找到原锚点，已保留原视口快照。',
  reopen: '重新打开',
  resolve: '标为已解决',
  resolved: '已解决',
  locateOnCanvas: '定位元素',
  previewAlt: '批注视口快照预览',
  previewUnavailable: '快照暂不可用',
  closePreview: '关闭大图',
  addCommentTitle: '添加画面批注',
  commentPlaceholder: '写下希望调整的内容…',
  submitComment: '提交批注',
  submittingComment: '提交中…',
  cancel: '取消',
  emptyFilter: '当前筛选下暂无批注。',
  projectNote: '项目级批注',
  agentBusyNotice: 'AI 正在修改此项目，完成后可继续交给 AI 修改。',
};

const zhTW: CloudCommentStreamStrings = {
  title: '畫面批註',
  annotate: '畫面批註',
  annotateHint: '點選畫布元素、拖曳框選區域或手繪塗鴉，送出時自動擷取目前視口快照。',
  modeElement: '點選元素',
  modeRegion: '框選區域',
  modePen: '塗鴉標記',
  clearDrawing: '清除標記',
  filterAll: '全部',
  filterOpen: '未解決',
  filterResolved: '已解決',
  selectAllOpen: '全選未解決',
  selectedCount: n => `已選 ${n} 則`,
  sendToAi: n => `交給 AI 修改 (${n})`,
  sendingToAi: '正在傳送給 AI…',
  handoffReadyTitle: n => `已打包 ${n} 則批註交給 AI 改版`,
  copyPrompt: '複製改版指令',
  copiedPrompt: '已複製',
  markPendingReview: '標記為待覆核',
  pendingReview: '待覆核',
  staleBadge: '基於舊版',
  staleAnchorHint: '目前版本中找不到原錨點，已保留原視口快照。',
  reopen: '重新開啟',
  resolve: '標為已解決',
  resolved: '已解決',
  locateOnCanvas: '定位元素',
  previewAlt: '批註視口快照預覽',
  previewUnavailable: '快照暫時無法載入',
  closePreview: '關閉大圖',
  addCommentTitle: '新增畫面批註',
  commentPlaceholder: '描述希望調整的內容…',
  submitComment: '送出批註',
  submittingComment: '送出中…',
  cancel: '取消',
  emptyFilter: '目前篩選下尚無批註。',
  projectNote: '專案級批註',
  agentBusyNotice: 'AI 正在修改此專案，完成後可繼續交給 AI 修改。',
};

export function getCloudCommentStreamCopy(locale: Locale): CloudCommentStreamStrings {
  if (locale === 'zh-CN') return zhCN;
  if (locale === 'zh-TW') return zhTW;
  return en;
}
