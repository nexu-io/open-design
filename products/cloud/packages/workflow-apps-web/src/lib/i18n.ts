import zhDict from './locales/zh.json';

const ZH_MESSAGES: Record<string, string> = zhDict;

export function createTranslator(locale: string) {
  const isZh = locale.toLowerCase().startsWith('zh');
  return (key: string, params?: Record<string, string | number>): string => {
    let text = isZh ? (ZH_MESSAGES[key] ?? key) : key;
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{${k}}`, String(v));
      }
    }
    return text;
  };
}
