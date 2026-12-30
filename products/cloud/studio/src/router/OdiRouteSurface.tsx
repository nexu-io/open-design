import { useContext } from 'react';
import { RouteBriefsContext } from '../motion/unsentContent';
import { DEFAULT_PERSONAL_AGENT_NAME } from '../../../shared/personal-agent';
import { SettingsSurfaceBoundary } from '../motion/SettingsSurfaceBoundary';
import type { SettingsSection, WorkspacePagePatch } from '../motion/workspacePageRouting';
import { LazyChannelSettings } from './lazyPages';

export type OdiRouteSurfaceProps = {
  openSettings: (section: SettingsSection) => void;
  navigatePage: (patch: WorkspacePagePatch) => void;
};

export function OdiRouteSurface({ openSettings, navigatePage }: OdiRouteSurfaceProps) {
  const briefs = useContext(RouteBriefsContext);
  return (
    <SettingsSurfaceBoundary key={briefs?.epoch} surface="odi" domain="agent">
      <main className="om-channels-standalone-main" aria-label={DEFAULT_PERSONAL_AGENT_NAME}>
        <LazyChannelSettings
          view="personal-agent"
          onNavigateView={(nextView) => {
            if (nextView === 'channels') openSettings('channels');
            else navigatePage({ odi: true, settings: null, assets: false, skills: false, templates: false, template: null });
          }}
        />
      </main>
    </SettingsSurfaceBoundary>
  );
}
