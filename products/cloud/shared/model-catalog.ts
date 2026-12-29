export type CatalogDimension = '2d' | '3d' | 'texture' | 'audio';

export interface CatalogModel {
  id: string;
  title: string;
  provider: string;
  thumbnailUrl?: string;
  audioPreviewUrl?: string;
  sourceUrl?: string;
  license?: string;
  author?: string;
  downloadable: boolean;
}

export function catalogUseInGamePrompt(item: Pick<CatalogModel, 'title'>, context: {
  filePath?: string; locale?: string;
}): string {
  const { filePath, locale } = context;
  if (locale?.startsWith('zh')) {
    return `请把刚加入工作区的「${item.title}」${filePath ? `（路径：${filePath}）` : ''}用到当前游戏里。`;
  }
  return `Use “${item.title}”${filePath ? ` (${filePath})` : ''} that was just added to the workspace in this game.`;
}

const preferredFormats = {
  '2d': { zh: '原始 PNG 或精灵图集', en: 'the original PNG files or sprite atlas' },
  '3d': { zh: 'GLB', en: 'GLB' },
  texture: { zh: 'JPG 或 PNG 无缝贴图', en: 'tileable JPG or PNG textures' },
  audio: { zh: 'OGG、MP3 或 WAV', en: 'OGG, MP3, or WAV' },
} satisfies Record<CatalogDimension, { zh: string; en: string }>;

export function catalogDownloadPrompt(item: CatalogModel, context: {
  dimension: CatalogDimension; conversationId?: string; locale?: string;
}): string {
  const zh = context.locale?.startsWith('zh');
  const format = preferredFormats[context.dimension];
  const source = item.sourceUrl ? ` (${item.sourceUrl})` : '';
  const creditParts = [item.author, item.license].filter(Boolean).join(' · ');
  const credit = creditParts ? ` (${creditParts})` : '';
  const prompt = zh
    ? `请下载「${item.title}」${source} 并用到当前游戏里。优先选 ${format.zh}，保留配套文件和署名/许可${credit}。`
    : `Download “${item.title}”${source} and use it in this game. Prefer ${format.en} and keep the accompanying files, attribution, and license${credit}.`;
  const reference = [item.id, context.conversationId && `conversationId=${context.conversationId}`].filter(Boolean).join(' · ');
  return `${prompt}\n${reference}`;
}
