import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import type { ReactNode } from 'react';
import { StudioErrorBoundary } from '../components/StudioErrorBoundary';
import { I18nProvider } from '../i18n/I18n';
import { MotionHistoryProvider } from './MotionHistoryState';
import { OpenMotionAgentTools } from './OpenMotionAgentTools';
import { StudioHostContext, type StudioHost } from './StudioHost';
import { installEditorTracking } from './editorTracking';
import { trackMotion } from './tracking';

installEditorTracking(trackMotion);

const shellHost: StudioHost = {
  mvpEditor: true,
  communityAction: <></>,
  previewAction: <></>,
  themeToggle: false,
  desktopLink: false,
  feedback: false,
};

/**
 * Lightweight global shell host mounted by `main.tsx`. Keeps `/editor`-only
 * player stores, header chrome, and `MotionEditorFrame` out of the entry bundle;
 * `ArtifactViewer` supplies the full `motionEditorHost` when `/editor` mounts.
 */
export function StudioShellHost({ children }: { children: ReactNode }) {
  return (
    <I18nProvider>
      <MotionHistoryProvider>
        <BaseTooltip.Provider delay={200} timeout={400}>
          <StudioHostContext.Provider value={shellHost}>
            <StudioErrorBoundary>
              <OpenMotionAgentTools />
              {children}
            </StudioErrorBoundary>
          </StudioHostContext.Provider>
        </BaseTooltip.Provider>
      </MotionHistoryProvider>
    </I18nProvider>
  );
}
