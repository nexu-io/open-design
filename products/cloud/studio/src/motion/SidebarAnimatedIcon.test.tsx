// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creativeStudios } from '../../../shared/studio-catalog';
import { SidebarAnimatedIcon } from './SidebarAnimatedIcon';
import {
  SIDEBAR_MODALITY_ICONS,
  WORKSPACE_SIDEBAR_MEDIA_ORDER,
  WORKSPACE_STUDIO_ICONS,
} from './sidebarCatalogOrder';

const ANIMATED_ICON_NAMES = [
  'sparkling-square-line',
  'global-line',
  'folder-open-line',
  'plug-line',
  'gamepad-line',
  'ads-studio-line',
  'film-ai-line',
  'pencil-ruler-2-line',
  'drama-slate-line',
  'image-line',
  'film-line',
  'voiceprint-line',
] as const;

describe('SidebarAnimatedIcon', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('renders multi-part animated SVG icons for all 12 workspace sidebar entries with unique clipPath IDs', () => {
    act(() => {
      root.render(
        <div>
          {ANIMATED_ICON_NAMES.map(name => (
            <SidebarAnimatedIcon key={name} name={name} />
          ))}
        </div>,
      );
    });

    const icons = [...host.querySelectorAll<SVGSVGElement>('svg.om-sidebar-anim-icon')];
    expect(icons).toHaveLength(ANIMATED_ICON_NAMES.length);
    for (const name of ANIMATED_ICON_NAMES) {
      expect(host.querySelector(`svg[data-sidebar-icon="${name}"]`)).not.toBeNull();
    }

    const clipIds = [...host.querySelectorAll<SVGClipPathElement>('clipPath')].map(el => el.id);
    expect(clipIds.length).toBeGreaterThanOrEqual(3);
    expect(new Set(clipIds).size).toBe(clipIds.length);

    const marketingIcon = host.querySelector('svg[data-sidebar-icon="ads-studio-line"]');
    expect(marketingIcon?.querySelector('rect')).not.toBeNull();
    expect(marketingIcon?.querySelector('.om-ic-bag-handle')).not.toBeNull();
    expect(marketingIcon?.querySelector('.om-ic-mega-body')).toBeNull();
  });

  it('maps every workspace primary studio (including Film & Drama tv) and modality to an animated SVG icon', () => {
    const primaryStudioIds = ['ads', 'tv', 'motion', 'design', 'game'] as const;
    const resolvedIcons = [
      ...primaryStudioIds.map(id => {
        const studio = creativeStudios.find(entry => entry.id === id);
        expect(studio, `missing studio catalog entry for ${id}`).toBeDefined();
        return WORKSPACE_STUDIO_ICONS[id] ?? studio!.icon;
      }),
      ...WORKSPACE_SIDEBAR_MEDIA_ORDER.map(kind => SIDEBAR_MODALITY_ICONS[kind]),
    ];

    expect(WORKSPACE_STUDIO_ICONS.tv).toBe('drama-slate-line');

    act(() => {
      root.render(
        <div>
          {resolvedIcons.map((name, index) => (
            <SidebarAnimatedIcon key={`${name}-${index}`} name={name} />
          ))}
        </div>,
      );
    });

    expect(host.querySelectorAll('svg.om-sidebar-anim-icon')).toHaveLength(resolvedIcons.length);
    const dramaIcon = host.querySelector('svg[data-sidebar-icon="drama-slate-line"].om-ic-drama');
    expect(dramaIcon?.querySelector('.om-ic-clap-top')).not.toBeNull();
  });

  it('also renders the animated clapperboard for clapperboard-line fallback names', () => {
    act(() => {
      root.render(<SidebarAnimatedIcon name="clapperboard-line" />);
    });
    const icon = host.querySelector('svg[data-sidebar-icon="clapperboard-line"].om-sidebar-anim-icon.om-ic-drama');
    expect(icon?.querySelector('.om-ic-clap-top')).not.toBeNull();
  });

  it('falls back cleanly to RemixIcon for non-custom icon names', () => {
    act(() => {
      root.render(<SidebarAnimatedIcon name="settings-3-line" />);
    });
    expect(host.querySelector('svg[data-odui-icon="settings-3-line"]')).not.toBeNull();
  });

  it('enforces Motionimo zero-box workspace nav, reduced-motion guard, seamless header inheritance, and Marketing Studio divider', () => {
    const appSidebarCss = readFileSync(path.resolve(import.meta.dirname, 'appSidebar.css'), 'utf8');
    const motionCss = readFileSync(path.resolve(import.meta.dirname, 'appSidebarMotion.css'), 'utf8');
    const sumeHubCss = readFileSync(path.resolve(import.meta.dirname, '../scenario/scenarioSumeHub.css'), 'utf8');
    const adsCinemaCss = readFileSync(path.resolve(import.meta.dirname, '../scenario/scenarioAdsCinema.css'), 'utf8');

    expect(motionCss).toContain('.om-sidebar-anim-icon');
    expect(motionCss).toContain('prefers-reduced-motion: reduce');
    expect(motionCss).toContain('background: inherit;');
    expect(motionCss).not.toContain('.om-app-sidebar-hover-pill');
    expect(appSidebarCss).toContain(".om-app-sidebar[data-workspace-only='true'] .om-app-sidebar-item:hover");
    expect(sumeHubCss).not.toContain('.om-app-sidebar-item[data-active="true"]');
    expect(sumeHubCss).not.toContain(') .om-app-sidebar-slot {');
    expect(sumeHubCss).not.toContain(') .om-app-sidebar {');
    expect(sumeHubCss).not.toContain('border-right-color: transparent;');
    expect(adsCinemaCss).not.toContain(') .om-app-sidebar-slot');
    expect(adsCinemaCss).not.toContain(') .om-app-sidebar {');
    expect(adsCinemaCss).not.toContain('border-right-color: transparent;');
  });
});
