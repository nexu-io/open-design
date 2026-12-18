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
  empty: 'Select an element',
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
  badImageUrl: 'Choose a project image',
  badLinkUrl: 'Unsupported link URL scheme',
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
  saveVersion: 'Save',
  retrySave: 'Retry save',
  overwrite: 'Overwrite latest',
  discardAndReload: 'Discard & reload',
  conflictNotice: 'Newer version available',
  agentBusyNotice: 'AI is editing',
  readOnlyNotice: 'Read-only',
  pendingReview: 'Pending review',
};

const zhCN: CloudVisualEditStrings = {
  title: '可视化手改',
  unsaved: '未保存',
  undo: '撤销',
  redo: '重做',
  empty: '选择画布元素',
  deleteEl: '删除元素',
  selectParent: '选父级',
  hierarchy: '元素层级',
  text: '文本内容',
  imageUrl: '图片路径',
  imagePlaceholder: 'assets/hero.png',
  uploadImage: '上传图片',
  uploading: '上传中…',
  altText: '替代文本',
  linkUrl: '跳转链接',
  badImageUrl: '请选择项目图片',
  badLinkUrl: '不支持此链接',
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
  discard: '放弃',
  saveVersion: '保存',
  retrySave: '重试保存',
  overwrite: '覆盖新版',
  discardAndReload: '放弃并重载',
  conflictNotice: '项目已有新版',
  agentBusyNotice: 'AI 修改中',
  readOnlyNotice: '只读',
  pendingReview: '待复核',
};

const zhTW: CloudVisualEditStrings = {
  title: '視覺化手改',
  unsaved: '未儲存',
  undo: '復原',
  redo: '重做',
  empty: '選取畫布元素',
  deleteEl: '刪除元素',
  selectParent: '選父層',
  hierarchy: '元素層級',
  text: '文字內容',
  imageUrl: '圖片路徑',
  imagePlaceholder: 'assets/hero.png',
  uploadImage: '上傳圖片',
  uploading: '上傳中…',
  altText: '替代文字',
  linkUrl: '跳轉連結',
  badImageUrl: '請選擇專案圖片',
  badLinkUrl: '不支援此連結',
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
  discard: '捨棄',
  saveVersion: '儲存',
  retrySave: '重試儲存',
  overwrite: '覆蓋新版',
  discardAndReload: '捨棄並重載',
  conflictNotice: '專案已有新版',
  agentBusyNotice: 'AI 修改中',
  readOnlyNotice: '唯讀',
  pendingReview: '待覆核',
};

export function getCloudVisualEditCopy(locale: Locale): CloudVisualEditStrings {
  if (locale === 'zh-CN') return zhCN;
  if (locale === 'zh-TW') return zhTW;
  return en;
}
