import type { Locale } from '../i18n/manifest';
import { assetPath } from '../../../shared/public-base';

const previewUrls: Partial<Record<Locale, string>> = {
  'zh-CN': '/short-drama-preview/index.html?lang=zh',
};

export function ShortDramaPreview({ title, locale }: { title: string; locale: Locale }) {
  const url = previewUrls[locale] ?? '/short-drama-preview/index.html?lang=en';
  return (
    <iframe
      className="om-short-drama-preview"
      title={title}
      sandbox="allow-scripts"
      allow="autoplay"
      src={assetPath(url)}
    />
  );
}
