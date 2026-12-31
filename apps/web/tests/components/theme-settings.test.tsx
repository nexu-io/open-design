// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EntryShell } from '../../src/components/EntryShell';
import { SettingsDialog } from '../../src/components/SettingsDialog';
import { I18nProvider } from '../../src/i18n';
import { DEFAULT_CONFIG } from '../../src/state/config';
import { APP_THEMES, getAppTheme } from '../../src/state/theme-registry';
import type { AgentInfo, AppConfig } from '../../src/types';

const analyticsMocks = vi.hoisted(() => ({
  track: vi.fn(),
}));

vi.mock('../../src/analytics/provider', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/analytics/provider')>();
  return {
    ...actual,
    useAnalytics: () => ({
      newRequestId: vi.fn(() => 'request-1'),
      setConfigureGlobals: vi.fn(),
      setConsent: vi.fn(),
      setIdentity: vi.fn(),
      track: analyticsMocks.track,
    }),
    useAppVersion: () => null,
  };
});

const AGENTS: AgentInfo[] = [
  { id: 'codex', name: 'Codex', bin: 'codex', available: true },
];

const originalResizeObserver = globalThis.ResizeObserver;

class ResizeObserverMock {
  observe() {}
  disconnect() {}
  unobserve() {}
}

function clearDocumentAppearance(): void {
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-theme-id');
}

afterEach(() => {
  cleanup();
  clearDocumentAppearance();
  globalThis.ResizeObserver = originalResizeObserver;
  analyticsMocks.track.mockReset();
});

beforeEach(() => {
  globalThis.ResizeObserver = ResizeObserverMock as typeof ResizeObserver;
  analyticsMocks.track.mockReset();
});

describe('Settings → Appearance', () => {
  function renderSettings(initial: Partial<AppConfig> = {}) {
    return render(
      <I18nProvider initial="en">
        <SettingsDialog
          presentation="page"
          initial={{ ...DEFAULT_CONFIG, ...initial }}
          agents={AGENTS}
          daemonLive
          appVersionInfo={null}
          initialSection="general"
          onPersist={vi.fn()}
          onPersistComposioKey={vi.fn()}
          onClose={vi.fn()}
          onRefreshAgents={vi.fn()}
        />
      </I18nProvider>,
    );
  }

  it('exposes an Appearance nav item that opens the six-theme picker', () => {
    renderSettings();

    fireEvent.click(screen.getByTestId('settings-nav-appearance'));

    expect(screen.getByRole('radiogroup', { name: 'Theme' })).toBeTruthy();
    for (const theme of APP_THEMES) {
      expect(screen.getByTestId(`settings-theme-${theme.id}`)).toBeTruthy();
    }
    expect(screen.getAllByRole('radio')).toHaveLength(APP_THEMES.length);
  });

  it('previews a picked theme on the document immediately', () => {
    renderSettings();

    fireEvent.click(screen.getByTestId('settings-nav-appearance'));
    fireEvent.click(screen.getByTestId('settings-theme-midnight'));

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme-id')).toBe('midnight');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe(
      getAppTheme('midnight').accent,
    );
  });

  it('restores the saved theme when the dialog unmounts', () => {
    const view = renderSettings({ theme: 'sepia', accentColor: '#123456' });

    fireEvent.click(screen.getByTestId('settings-nav-appearance'));
    fireEvent.click(screen.getByTestId('settings-theme-midnight'));
    expect(document.documentElement.getAttribute('data-theme-id')).toBe('midnight');

    view.unmount();

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.getAttribute('data-theme-id')).toBe('sepia');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe(
      '#123456',
    );
  });

  it('keeps the neighbouring General settings intact', () => {
    renderSettings();

    expect(screen.getByRole('combobox', { name: 'Language' })).toBeTruthy();
  });
});

describe('Onboarding welcome (theme toggle removed)', () => {
  function baseConfig(overrides: Partial<AppConfig> = {}): AppConfig {
    return {
      mode: 'daemon',
      agentId: null,
      agentModels: {},
      apiProtocol: 'anthropic',
      apiProtocolConfigs: {},
      apiKey: '',
      baseUrl: '',
      model: '',
      ...overrides,
    } as AppConfig;
  }

  function renderOnboarding() {
    window.history.replaceState(null, '', '/onboarding');
    return render(
      <I18nProvider initial="en">
        <EntryShell
          skills={[]}
          designTemplates={[]}
          designSystems={[]}
          projects={[]}
          templates={[]}
          promptTemplates={[]}
          defaultDesignSystemId={null}
          connectors={[]}
          connectorsLoading={false}
          config={baseConfig()}
          agents={AGENTS}
          daemonLive
          onModeChange={vi.fn()}
          onAgentChange={vi.fn()}
          onAgentModelChange={vi.fn()}
          onApiProtocolChange={vi.fn()}
          onApiModelChange={vi.fn()}
          onConfigPersist={vi.fn()}
          onRefreshAgents={vi.fn(() => AGENTS)}
          onCreateProject={vi.fn()}
          onBeginProjectCreation={() => ({ projectId: 'optimistic-project', rollback: () => undefined })}
          onAmrBalanceGateBlockChange={() => undefined}
          onCreatePluginShareProject={vi.fn()}
          onImportClaudeDesign={vi.fn()}
          onOpenProject={vi.fn()}
          onOpenLiveArtifact={vi.fn()}
          onDeleteProject={vi.fn()}
          onRenameProject={vi.fn()}
          onChangeDefaultDesignSystem={vi.fn()}
          onPersistComposioKey={vi.fn()}
          onOpenSettings={vi.fn()}
          onCompleteOnboarding={vi.fn()}
        />
      </I18nProvider>,
    );
  }

  it('renders no sun/moon theme toggle on the welcome pane', () => {
    const { container } = renderOnboarding();

    expect(container.querySelector('.onboarding-cloud__pane')).not.toBeNull();
    expect(container.querySelector('.onboarding-cloud__theme')).toBeNull();
  });
});
