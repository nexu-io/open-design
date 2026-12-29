export function isSimplifiedChineseLocale(locale: string): boolean {
  const normalized = locale.trim().replaceAll('_', '-').toLowerCase();
  return normalized === 'zh' || normalized === 'zh-cn' || normalized === 'zh-hans' || normalized.startsWith('zh-hans-cn');
}
