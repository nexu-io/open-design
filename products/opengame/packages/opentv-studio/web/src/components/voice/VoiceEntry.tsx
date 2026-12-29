import { Suspense } from 'react';
import { useI18n } from '../../store/useI18n';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { VoiceBoundary } from './VoiceBoundary';

const VoiceLauncher = lazyWithRetry(() => import('./VoiceLauncher'), { allowReload: false });

export function VoiceEntry() {
  const t = useI18n();
  return (
    <VoiceBoundary onFailure={VoiceLauncher.reset} retryLabel={t.app.retryVoice}>
      <Suspense fallback={null}>
        <VoiceLauncher />
      </Suspense>
    </VoiceBoundary>
  );
}
