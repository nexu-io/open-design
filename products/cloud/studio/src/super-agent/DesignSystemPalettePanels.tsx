import type { ComponentProps } from 'react';
import { CloudDesignSystemsModal } from '../../../packages/opendesign-studio/src/components/cloud/CloudCatalogGallery';
import { OpenDesignLocaleProvider } from '../../../packages/opendesign-studio/src/i18n';

export { DesignSystemPreviewPane } from '../../../packages/opendesign-studio/src/components/cloud/CloudDesignSystemPopover';

export function PaletteGallery({ locale, ...props }: ComponentProps<typeof CloudDesignSystemsModal> & {
  locale: ComponentProps<typeof OpenDesignLocaleProvider>['locale'];
}) {
  return (
    <OpenDesignLocaleProvider locale={locale}>
      <CloudDesignSystemsModal {...props} />
    </OpenDesignLocaleProvider>
  );
}
