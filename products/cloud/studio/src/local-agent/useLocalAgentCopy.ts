import { useCallback } from 'react';
import { useI18n } from '../i18n/I18n';
import zhCnMessages from './zh-CN.json';

const ZH_CN_TABLE: Record<string, string> = zhCnMessages;

function formatMessage(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_match, key: string) =>
    key in params ? String(params[key]) : `{${key}}`,
  );
}

/**
 * Localizes desktop Local Agent UI copy without mutating Studio's shared 11-locale bundles.
 * Falls back cleanly to Studio's global `t()` for shared labels and English defaults.
 */
export function useLocalAgentCopy() {
  const { locale, t } = useI18n();
  const tl = useCallback(
    (message: string, params?: Record<string, string | number>): string => {
      if (locale === 'zh-CN' && Object.prototype.hasOwnProperty.call(ZH_CN_TABLE, message)) {
        return formatMessage(ZH_CN_TABLE[message]!, params);
      }
      return t(message, params);
    },
    [locale, t],
  );
  return { locale, t: tl };
}
