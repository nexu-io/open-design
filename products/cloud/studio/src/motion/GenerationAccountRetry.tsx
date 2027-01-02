import { Button } from 'open-design-ui/button';
import { useState } from 'react';
import { useI18n } from '../i18n/I18n';
import { useAccountRetryVisible } from './WorkspaceChromeContext';

export function GenerationAccountRetry({ refresh }: { refresh: () => Promise<unknown> }) {
  const { t } = useI18n();
  const [checking, setChecking] = useState(false);
  useAccountRetryVisible(true);
  return <div role="alert" className="flex min-w-0 items-center justify-between gap-2 text-(length:--motion-text-sm)">
    <span>{t('We couldn’t verify your account. Generation is unavailable.')}</span>
    <Button type="button" variant="ghost" className="shrink-0" disabled={checking} onClick={async () => {
      setChecking(true);
      try { await refresh(); } finally { setChecking(false); }
    }}>{t(checking ? 'Checking…' : 'Retry')}</Button>
  </div>;
}
