import type { Locale } from '../../i18n/types';

export interface CloudVisualEditStrings {
  title: string;
  unsaved: string;
  undo: string;
  redo: string;
  empty: string;
  deleteEl: string;
  selectParent: string;
  hierarchy: string;
  text: string;
  imageUrl: string;
  imagePlaceholder: string;
  uploadImage: string;
  uploading: string;
  altText: string;
  linkUrl: string;
  badImageUrl: string;
  badLinkUrl: string;
  textColor: string;
  bgColor: string;
  fontSize: string;
  fontWeight: string;
  defaultWeight: string;
  textAlign: string;
  alignLeft: string;
  alignCenter: string;
  alignRight: string;
  lineHeight: string;
  borderRadius: string;
  opacity: string;
  padding: string;
  margin: string;
  discard: string;
  saveVersion: string;
  retrySave: string;
  overwrite: string;
  discardAndReload: string;
  conflictNotice: string;
  agentBusyNotice: string;
  readOnlyNotice: string;
  pendingReview: string;
}

const en: CloudVisualEditStrings = {
  title: 'Visual Edit',
  unsaved: 'Unsaved',
  undo: 'Undo',
  redo: 'Redo',
  empty: 'Click any element on the canvas to edit its text, image, colors, typography, spacing, radius, or link.',
  deleteEl: 'Delete',
  selectParent: 'Parent',
  hierarchy: 'Element hierarchy',
  text: 'Text',
  imageUrl: 'Image path',
  imagePlaceholder: 'assets/hero.png',
  uploadImage: 'Upload image',
  uploading: 'Uploading…',
  altText: 'Alt text',
  linkUrl: 'Link URL',
  badImageUrl: 'Use a project asset path (e.g. assets/hero.png) or upload a PNG/JPG/WebP/GIF/AVIF image.',
  badLinkUrl: 'Unsupported link URL scheme. Use https://, http://, mailto:, tel:, or a relative path.',
  textColor: 'Text color',
  bgColor: 'Background',
  fontSize: 'Font size',
  fontWeight: 'Weight',
  defaultWeight: 'Default',
  textAlign: 'Text align',
  alignLeft: 'Left',
  alignCenter: 'Center',
  alignRight: 'Right',
  lineHeight: 'Line height',
  borderRadius: 'Radius',
  opacity: 'Opacity',
  padding: 'Padding',
  margin: 'Margin',
  discard: 'Discard',
  saveVersion: 'Save as new version',
  retrySave: 'Retry save',
  overwrite: 'Overwrite with my edits',
  discardAndReload: 'Discard & reload latest',
  conflictNotice: 'Project changed externally since you started editing.',
  agentBusyNotice: 'AI is currently editing this project. Visual editing will resume once it finishes.',
  readOnlyNotice: 'Read-only view. You can inspect elements and add comments, but cannot save edits.',
  pendingReview: 'Pending review',
};

const zhCN: CloudVisualEditStrings = {
  title: '可视化手改',
  unsaved: '未保存',
  undo: '撤销',
  redo: '重做',
  empty: '点击画布中任意元素即可编辑文字、图片、颜色、字号、间距、圆角或跳转链接。',
  deleteEl: '删除元素',
  selectParent: '选父级',
  hierarchy: '元素层级',
  text: '文本内容',
  imageUrl: '图片路径',
  imagePlaceholder: 'assets/hero.png',
  uploadImage: '上传图片',
  uploading: '上传中…',
  altText: '替代文本 (Alt)',
  linkUrl: '跳转链接',
  badImageUrl: '请填写项目内图片路径（如 assets/hero.png）或上传 PNG/JPG/WebP/GIF/AVIF 图片（预览安全策略不支持外链或 SVG）。',
  badLinkUrl: '不支持的链接协议，仅支持 https://、http://、mailto:、tel: 或相对路径。',
  textColor: '文字颜色',
  bgColor: '背景颜色',
  fontSize: '字号',
  fontWeight: '字重',
  defaultWeight: '默认',
  textAlign: '对齐方式',
  alignLeft: '左对齐',
  alignCenter: '居中',
  alignRight: '右对齐',
  lineHeight: '行高',
  borderRadius: '圆角',
  opacity: '透明度',
  padding: '内边距',
  margin: '外边距',
  discard: '放弃修改',
  saveVersion: '保存为新版本',
  retrySave: '重试保存',
  overwrite: '用我的修改覆盖',
  discardAndReload: '放弃并加载新版',
  conflictNotice: '自你开始编辑以来，项目已被外部更新。',
  agentBusyNotice: 'AI 正在修改此项目，完成后将恢复可视化手改。',
  readOnlyNotice: '当前为只读模式，仅支持查看元素与批注，不可保存修改。',
  pendingReview: '待复核',
};

const zhTW: CloudVisualEditStrings = {
  title: '視覺化手改',
  unsaved: '未儲存',
  undo: '復原',
  redo: '重做',
  empty: '點擊畫布中任意元素即可編輯文字、圖片、顏色、字級、間距、圓角或跳轉連結。',
  deleteEl: '刪除元素',
  selectParent: '選父層',
  hierarchy: '元素層級',
  text: '文字內容',
  imageUrl: '圖片路徑',
  imagePlaceholder: 'assets/hero.png',
  uploadImage: '上傳圖片',
  uploading: '上傳中…',
  altText: '替代文字 (Alt)',
  linkUrl: '跳轉連結',
  badImageUrl: '請填寫專案內圖片路徑（如 assets/hero.png）或上傳 PNG/JPG/WebP/GIF/AVIF 圖片（預覽安全原則不支援外連或 SVG）。',
  badLinkUrl: '不支援的連結協定，僅支援 https://、http://、mailto:、tel: 或相對路徑。',
  textColor: '文字顏色',
  bgColor: '背景顏色',
  fontSize: '字級',
  fontWeight: '字重',
  defaultWeight: '預設',
  textAlign: '對齊方式',
  alignLeft: '靠左對齊',
  alignCenter: '置中',
  alignRight: '靠右對齊',
  lineHeight: '行高',
  borderRadius: '圓角',
  opacity: '不透明度',
  padding: '內距',
  margin: '外距',
  discard: '放棄修改',
  saveVersion: '儲存為新版本',
  retrySave: '重試儲存',
  overwrite: '以我的修改覆蓋',
  discardAndReload: '放棄並載入新版',
  conflictNotice: '自你開始編輯以來，專案已被外部更新。',
  agentBusyNotice: 'AI 正在修改此專案，完成後將恢復視覺化手改。',
  readOnlyNotice: '目前為唯讀模式，僅支援檢視元素與批註，無法儲存修改。',
  pendingReview: '待覆核',
};

export function getCloudVisualEditCopy(locale: Locale): CloudVisualEditStrings {
  if (locale === 'zh-CN') return zhCN;
  if (locale === 'zh-TW') return zhTW;
  return en;
}
