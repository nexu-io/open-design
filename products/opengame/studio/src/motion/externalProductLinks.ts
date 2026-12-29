import type { Locale } from '../i18n/manifest';

export type ExternalProductId = 'nano3' | 'happywan';

export type ExternalProductLink = {
  readonly id: ExternalProductId;
  readonly label: string;
  readonly href: (locale: Locale) => string;
};

/** External creative product destinations placed right after MCP in the top navigation. */
export const EXTERNAL_PRODUCT_LINKS: readonly ExternalProductLink[] = [
  {
    id: 'nano3',
    label: 'Nano Banana 3',
    href: () => 'https://banana3.live/',
  },
  {
    id: 'happywan',
    label: 'HappyWan',
    href: (locale) => (locale === 'zh-CN' ? 'https://happywan4.live/zh' : 'https://happywan4.live/'),
  },
] as const;

export function externalProductHref(link: ExternalProductLink, locale: Locale): string {
  return link.href(locale);
}
