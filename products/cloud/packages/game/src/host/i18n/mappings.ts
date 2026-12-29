import type { HostMapping } from '../../../build/resolve-host.ts';

const messages = ['languages', 'translate', 'isLocale', 'sourceMessage', 'ensureActiveLocaleNamespaces',
  'ensureLocaleNamespaces', 'ensureLocaleLoaded', 'isLocaleLoaded'];

export default [
  { from: 'studio/src/i18n/I18n.tsx', to: './index.ts', exports: [...messages, 'useI18n', 'readLocale', 'I18nProvider'] },
  { from: 'studio/src/i18n/messages.ts', to: './index.ts', exports: [...messages, 'isKnownMessage'] },
  { from: 'studio/src/i18n/manifest.ts', to: './manifest.ts',
    exports: ['languages', 'NON_ENGLISH_LOCALES', 'I18N_NAMESPACES', 'isLocale'] },
  { from: 'studio/src/i18n/systemMessages.ts', to: './systemMessages.ts', exports: ['systemMessage'] },
] as const satisfies readonly HostMapping[];
