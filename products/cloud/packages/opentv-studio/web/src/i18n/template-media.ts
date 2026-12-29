import { templateMediaErrors } from '../../../../../packages/opentv-shared/template-media-errors.ts';
import { toCoreLocale, type Locale } from './locale.ts';

const messages = {
  'en-US': {
    source: 'Source asset not found.',
    upload: 'Uploaded file is empty or exceeds the 50 MB limit.',
    ...templateMediaErrors, missing: 'Template not found. Refresh and try again.',
    builtIn: 'Built-in templates cannot be deleted.', name: 'Template name is required.',
    archive: 'This archive contains more than one project folder. Import one project at a time.',
  },
  'zh-CN': {
    source: '未找到源素材文件，请确认素材未被删除',
    upload: '上传文件无效或超出大小限制（最大 50 MB），请检查后重试',
    builtIn: '内置模板不支持删除', name: '请输入模板名称',
    archive: '压缩包里有多个项目文件夹，请每次只导入一个项目',
    missing: '未找到该模板，请刷新后重试',
    corrupt: '模板素材已损坏或格式不符，请替换素材。',
    large: '模板素材过大，单个文件不能超过 256 MB。',
    download: '模板素材下载或缓存失败，请检查链接、网络和磁盘空间后重试。',
  },
  'ja-JP': {
    source: '元の素材ファイルが見つかりません。削除されていないか確認してください。',
    upload: 'アップロードしたファイルが空か、50 MB の上限を超えています。',
    builtIn: '組み込みテンプレートは削除できません。', name: 'テンプレート名を入力してください。',
    archive: 'このアーカイブには複数のプロジェクトフォルダが含まれています。プロジェクトは 1 つずつインポートしてください。',
    missing: 'テンプレートが見つかりません。更新して再試行してください。',
    corrupt: 'テンプレートの素材が破損しているか、未対応の形式です。素材を差し替えてください。',
    large: 'テンプレートの素材は 1 ファイルあたり 256 MB までです。',
    download: 'テンプレートの素材を取得または保存できません。リンク、接続、空き容量を確認して再試行してください。',
  },
  'ko-KR': {
    source: '원본 미디어 파일을 찾을 수 없습니다. 파일이 삭제되었는지 확인하세요.',
    upload: '업로드한 파일이 비어 있거나 50MB 제한을 초과했습니다.',
    builtIn: '기본 템플릿은 삭제할 수 없습니다.', name: '템플릿 이름을 입력하세요.',
    archive: '이 압축 파일에는 프로젝트 폴더가 여러 개 있습니다. 프로젝트를 하나씩 가져오세요.',
    missing: '템플릿을 찾지 못했습니다. 새로고침한 후 다시 시도하세요.',
    corrupt: '템플릿 미디어가 손상되었거나 지원되지 않는 형식입니다. 다른 파일로 교체하세요.',
    large: '템플릿 미디어 파일은 각각 256MB 이하여야 합니다.',
    download: '템플릿 미디어를 다운로드하거나 저장하지 못했습니다. 링크, 네트워크 연결, 디스크 공간을 확인한 후 다시 시도하세요.',
  },
};

const zhFallbacks: Array<[RegExp, string]> = [
  [/^failed\s+to\s+(instantiate|open)\s+template$/i, '打开模板失败，请稍后重试'],
  [/^failed\s+to\s+save\s+template$/i, '保存模板失败，请稍后重试'],
  [/^failed\s+to\s+delete\s+template$/i, '删除模板失败，请稍后重试'],
];

export function templateMediaMessage(raw: string, locale: Locale) {
  const copy = messages[toCoreLocale(locale)];
  if (/source\s+asset\s+not\s+found/i.test(raw)) return copy.source;
  if (/uploaded\s+file\s+(exceeds|cannot\s+be\s+empty)|missing\s+file\s+in\s+multipart|missing\s+dataBase64/i.test(raw)) {
    return copy.upload;
  }
  if (/cannot\s+delete\s+built-in\s+workflow\s+template/i.test(raw)) return copy.builtIn;
  if (/template\s+name\s+is\s+required/i.test(raw)) return copy.name;
  if (/^Invalid archive: contains \d+ project folders/.test(raw)) return copy.archive;
  if (locale === 'zh-CN') {
    for (const [pattern, text] of zhFallbacks) if (pattern.test(raw)) return text;
  }
  if (/template\s+not\s+found/i.test(raw)) return copy.missing;
  const key = (Object.keys(templateMediaErrors) as Array<keyof typeof templateMediaErrors>)
    .find(key => templateMediaErrors[key] === raw);
  return key && copy[key];
}
