// @vitest-environment jsdom

import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProjectView } from '../../src/components/ProjectView';
import { streamViaDaemon } from '../../src/providers/daemon';
import { fetchProjectFiles } from '../../src/providers/registry';
import { navigate, useRoute } from '../../src/router';
import type { OpenTabsState } from '../../src/types';

interface WorkspaceProps {
  openRequest: { name: string; nonce: number } | null;
  tabsState: OpenTabsState;
  onTabsStateChange: (next: OpenTabsState) => void;
}

const workspace = vi.hoisted(() => ({ props: null as unknown }));
const chat = vi.hoisted(() => ({ props: null as unknown }));
const current = () => workspace.props as WorkspaceProps;

vi.mock('../../src/components/FileWorkspace', () => ({
  DESIGN_SYSTEM_TAB: '__design_system__',
  FileWorkspace: (props: unknown) => {
    workspace.props = props;
    return null;
  },
}));
vi.mock('../../src/components/ChatPane', () => ({
  ChatPane: (props: unknown) => {
    chat.props = props;
    return null;
  },
}));
vi.mock('../../src/components/AvatarMenu', () => ({ AvatarMenu: () => null }));
vi.mock('../../src/components/AppChromeHeader', () => ({
  AppChromeHeader: ({ children }: { children: ReactNode }) => <header>{children}</header>,
}));
vi.mock('../../src/providers/project-events', () => ({ useProjectFileEvents: vi.fn() }));
vi.mock('../../src/providers/daemon', () => ({
  fetchChatRunStatus: vi.fn(),
  listActiveChatRuns: vi.fn().mockResolvedValue([]),
  listProjectRuns: vi.fn().mockResolvedValue([]),
  publishDaemonRunFinishedEvent: vi.fn(),
  reattachDaemonRun: vi.fn(),
  streamViaDaemon: vi.fn(),
}));
vi.mock('../../src/providers/registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/providers/registry')>()),
  fetchDesignSystem: vi.fn(),
  fetchLiveArtifacts: vi.fn().mockResolvedValue([]),
  fetchPreviewComments: vi.fn().mockResolvedValue([]),
  fetchProjectFiles: vi.fn().mockResolvedValue([]),
  fetchSkill: vi.fn(),
}));
vi.mock('../../src/state/projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/state/projects')>()),
  listConversations: vi.fn().mockResolvedValue([
    { id: 'conv-1', projectId: 'project-1', title: null, createdAt: 1, updatedAt: 1 },
  ]),
  listMessages: vi.fn().mockResolvedValue([]),
  loadTabs: vi.fn().mockResolvedValue({ tabs: [], active: null, hasSavedState: true }),
  persistTabsToDaemonNow: vi.fn(),
  saveTabs: vi.fn(),
}));

const baseProps = {
  project: {
    id: 'project-1', name: 'Project', skillId: null, designSystemId: null, createdAt: 1, updatedAt: 1,
  },
  config: {
    mode: 'daemon', agentId: 'agent-1', agentModels: {}, skillId: null, designSystemId: null,
  },
  agents: [{ id: 'agent-1', name: 'Agent', models: [] }],
  skills: [],
  designTemplates: [],
  designSystems: [],
  daemonLive: true,
  onModeChange: vi.fn(),
  onAgentChange: vi.fn(),
  onAgentModelChange: vi.fn(),
  onRefreshAgents: vi.fn(),
  onOpenSettings: vi.fn(),
  onBack: vi.fn(),
  onClearPendingPrompt: vi.fn(),
  onTouchProject: vi.fn(),
  onProjectChange: vi.fn(),
  onProjectsRefresh: vi.fn(),
} as unknown as ComponentProps<typeof ProjectView>;

function RoutedProjectView() {
  const route = useRoute();
  return (
    <ProjectView
      {...baseProps}
      routeFileName={route.kind === 'project' ? route.fileName : null}
      routeConversationId={route.kind === 'project' ? route.conversationId ?? null : null}
    />
  );
}

async function renderAt(path: string) {
  window.history.replaceState(null, '', path);
  render(<RoutedProjectView />);
  // The conversation id reaching the URL means startup hydration has settled.
  await waitFor(() => expect(window.location.pathname).toContain('/conversations/conv-1'));
}

async function activate(tabs: string[], active: string) {
  act(() => current().onTabsStateChange({ tabs, active }));
  await waitFor(() => expect(window.location.pathname).toMatch(new RegExp(`/files/${active}$`)));
  // The router publishes the new URL in a microtask after changing it.
  await act(async () => {});
}

describe('ProjectView tab and URL sync', () => {
  beforeEach(() => {
    workspace.props = null;
  });

  afterEach(() => {
    cleanup();
    window.history.replaceState(null, '', '/');
  });

  // Echoing our own URL update back as an open request re-activates that tab,
  // overriding a switch the user made in the meantime.
  it('does not request a file again when the URL only mirrors the active tab', async () => {
    await renderAt('/projects/project-1');

    await activate(['a.png'], 'a.png');

    expect(current().openRequest).toBeNull();
  });

  it('opens a deep-linked file', async () => {
    await renderAt('/projects/project-1/files/a.png');

    expect(current().openRequest?.name).toBe('a.png');
  });

  it('opens a file when something else navigates to it', async () => {
    await renderAt('/projects/project-1');
    await activate(['a.png'], 'a.png');

    await act(async () => navigate({
      kind: 'project', projectId: 'project-1', conversationId: 'conv-1', fileName: 'b.png',
    }));

    expect(current().openRequest?.name).toBe('b.png');
  });

  // Closing a background tab keeps the same file active, so it must not count
  // as the user taking the preview over from the run.
  it('still opens a new artifact after a background tab is closed during the run', async () => {
    const file = (name: string, mtime: number) => ({
      name, path: name, size: 1, mtime, kind: 'image' as const, mime: 'image/png',
    });
    const before = [file('a.png', 1), file('b.png', 2)];
    vi.mocked(fetchProjectFiles).mockResolvedValue(before);
    let finish: (() => void) | null = null;
    vi.mocked(streamViaDaemon).mockImplementation(async (options) => {
      options.onRunCreated?.('run-1');
      finish = () => options.handlers.onDone('Done.');
      return new Promise<void>(() => {});
    });
    await renderAt('/projects/project-1');
    await activate(['a.png', 'b.png'], 'a.png');

    const pane = chat.props as { onSend: (prompt: string, attachments: [], comments: []) => unknown };
    await act(async () => { void pane.onSend('Draw a picture', [], []); });
    await waitFor(() => expect(finish).not.toBeNull());
    act(() => current().onTabsStateChange({ tabs: ['a.png'], active: 'a.png' }));
    vi.mocked(fetchProjectFiles).mockResolvedValue([...before, file('new.png', Date.now() + 1000)]);
    await act(async () => finish!());

    await waitFor(() => expect(current().openRequest?.name).toBe('new.png'));
  });
});
