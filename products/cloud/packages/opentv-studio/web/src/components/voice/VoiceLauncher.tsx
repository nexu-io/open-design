import { Suspense, useEffect, useState } from 'react';
import { useI18n } from '../../store/useI18n';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { VoiceBoundary } from './VoiceBoundary';
import { useAppStore } from '../../store/useAppStore';
import { LazyStyle } from '../common/LazyStyle';
import { readOpenSkydivePrefs, subscribeOpenSkydivePrefs, voiceStorage, writeOpenSkydivePrefs } from './openSkydivePrefs';
import { matchesVoiceShortcut, useDockPosition, VoiceDock } from './VoiceDock';
import voiceCss from '@/components/voice/voiceStyles';

const LazyVoiceCompanion = lazyWithRetry(
  () => import('./VoiceCompanion').then(m => ({ default: m.VoiceCompanion })),
  { allowReload: false },
);

export default function VoiceLauncher() {
  const t = useI18n();
  const position = useDockPosition();
  const [prefs, setPrefs] = useState(readOpenSkydivePrefs);
  const [mounted, setMounted] = useState(false);
  const [requested, setRequested] = useState<'expand' | 'listen' | 'temporary' | null>(
    !prefs.hidden && !prefs.collapsed ? 'expand' : null,
  );
  const exportOpen = useAppStore(s => s.modal?.kind === 'export');

  // Returning from a macOS permissions relaunch also works with a hidden orb.
  useEffect(() => {
    let target;
    try {
      target = voiceStorage().getItem('otv_relaunch_return');
    } catch {
      // fail-open: a restricted profile may disallow reading preferences.
      return;
    }
    if (target !== 'openskydive-settings' && target !== 'permissions') return;
    const timer = window.setTimeout(() => {
      try {
        voiceStorage().removeItem('otv_relaunch_return');
      } catch {
        // fail-open: still honor the return target on read-only storage.
      }
      useAppStore.getState().openSettings('openskydive');
    }, 450);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (mounted) return;
    const sync = (next: ReturnType<typeof readOpenSkydivePrefs>) => {
      setPrefs(next);
      if (next.hidden || next.collapsed) {
        setRequested(previous => previous === 'listen' ? 'expand' : previous);
      } else {
        setRequested(previous => previous ?? 'expand');
      }
    };
    // Suspense may delay the first commit past a settings change.
    sync(readOpenSkydivePrefs());
    return subscribeOpenSkydivePrefs(sync);
  }, [mounted]);

  useEffect(() => {
    // Keep the shortcut cancellable while Suspense waits for the engine.
    if (mounted || prefs.hidden) return;
    const onKey = (event: KeyboardEvent) => {
      // A pending mic has no session to stop. Cancel on the first Escape,
      // even if the engine mounts before a second keydown.
      if (requested === 'listen' && event.key === 'Escape' && !event.repeat && !event.defaultPrevented) {
        setRequested('expand');
        return;
      }
      if (!matchesVoiceShortcut(event)) return;
      event.preventDefault();
      if (requested === 'listen') {
        setRequested('expand');
        return;
      }
      writeOpenSkydivePrefs({ collapsed: false });
      setRequested('listen');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prefs.hidden, mounted, requested]);

  const orb = prefs.hidden || exportOpen ? null : (
    <>
      {voiceCss && <LazyStyle id="voice-companion" css={voiceCss} />}
      <VoiceDock position={position} compact onExpand={() => {
        if (requested) return;
        const saved = writeOpenSkydivePrefs({ collapsed: false, hidden: false });
        setRequested(saved.collapsed ? 'temporary' : 'expand');
      }} />
    </>
  );
  if (!requested) return orb;
  return (
    <VoiceBoundary onFailure={() => {
      LazyVoiceCompanion.reset();
      setMounted(false);
      setPrefs(writeOpenSkydivePrefs({ collapsed: true }));
      setRequested(null);
      useAppStore.getState().pushToast(t.app.voiceLoadFailed, 'error');
    }}>
      <Suspense fallback={orb}>
        <LazyVoiceCompanion
          position={position}
          onMounted={setMounted}
          startListening={requested === 'listen'}
          temporaryExpansion={requested === 'temporary'}
        />
      </Suspense>
    </VoiceBoundary>
  );
}
