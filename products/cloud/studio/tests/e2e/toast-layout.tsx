import { createRoot } from 'react-dom/client';
import '../../../packages/design-system/tokens.css';
import '../../../packages/design-system/fonts.css';
import '../../src/styles/studio.css';
import '../../src/motion/theme.css';
import '../../src/motion/workspace.css';
import '../../../packages/design-system/studio/shell.css';
import '../../src/motion/application.css';
import { StudioToastLayer } from '../../src/components/StudioToastLayer';
import { StudioToast } from '../../src/components/StudioToast';
import { I18nProvider, ensureLocaleNamespaces, translate } from '../../src/i18n/I18n';
import { COMPOSITION_ERROR_MESSAGES } from '../../src/i18n/manifest';

const locale = document.documentElement.lang as 'de' | 'pt-BR' | 'ru';
await ensureLocaleNamespaces(locale, ['core']);
const diagnostic = COMPOSITION_ERROR_MESSAGES[Number(location.search.slice(1))];
const message = translate(locale, 'Could not export projects: {message}', { message: translate(locale, diagnostic) });
createRoot(document.body).render(<I18nProvider initialLocale={locale}>
  <StudioToastLayer>
    <StudioToast tone="error" presentation="feedback" message={message} onDismiss={() => {}}
      action={{ label: translate(locale, 'Retry'), key: 'retry', onClick: () => {} }} />
  </StudioToastLayer>
</I18nProvider>);
