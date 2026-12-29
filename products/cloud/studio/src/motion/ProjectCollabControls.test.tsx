// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { ProjectPresenceBar, ProjectVisibilityControl } from './ProjectCollabControls';

const mockAccountState = vi.hoisted(() => ({
  account: {
    signedIn: true,
    state: undefined as 'signed-in' | undefined,
    consoleUrl: undefined as string | undefined,
    user: { name: 'Elian Yang', email: 'elian@example.com', avatarUrl: null as string | null },
    activeWorkspace: {
      id: 'ws-team-1',
      name: 'Design Team',
      workspaceType: 'team' as 'team' | 'personal',
      role: 'owner',
      externalWorkspaceId: undefined as string | undefined,
    },
  },
}));

vi.mock('./AccountSettings', () => ({
  useAccountSummary: () => ({ account: mockAccountState.account }),
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: React.ReactNode) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => {
    root!.render(<I18nProvider>{node}</I18nProvider>);
  });
  return container;
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

describe('ProjectCollabControls', () => {
  beforeEach(() => {
    setCachedCloudDisklessMode(null);
    mockAccountState.account.state = undefined;
    mockAccountState.account.consoleUrl = undefined;
    mockAccountState.account.activeWorkspace.workspaceType = 'team';
    mockAccountState.account.activeWorkspace.externalWorkspaceId = undefined;
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    container?.remove();
    container = null;
    vi.restoreAllMocks();
  });

  it('hides ProjectPresenceBar when the current user is the only viewer', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          selfUserId: 'u-self',
          viewers: [{ userId: 'u-self', displayName: 'Elian Yang', role: 'owner' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const host = mount(<ProjectPresenceBar kind="design" projectId="proj-1" visibility="team" />);
    await flush();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="project-presence-trigger"]')).toBeNull();
  });

  it('renders stacked avatars and online popover when teammates are viewing the same project', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          selfUserId: 'u-self',
          viewers: [
            { userId: 'u-self', displayName: 'Elian Yang', role: 'owner', filePath: 'index.html' },
            { userId: 'u-2', displayName: 'Yaxin Qi', role: 'admin' },
            { userId: 'u-3', displayName: 'Yuanxi Han', role: 'editor' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const host = mount(<ProjectPresenceBar kind="motion" projectId="proj-2" visibility="team" />);
    await flush();

    const trigger = host.querySelector<HTMLButtonElement>('[data-testid="project-presence-trigger"]');
    expect(trigger).not.toBeNull();
    const avatarTitles = [...trigger!.querySelectorAll<HTMLElement>('.om-presence-avatar')].map((el) => el.title);
    expect(avatarTitles).toEqual(['Elian Yang', 'Yaxin Qi', 'Yuanxi Han']);
    expect(trigger!.querySelectorAll('[data-avatar-kind="silk-mesh"]')).toHaveLength(3);
    const glyphs = [...trigger!.querySelectorAll<HTMLElement>('[data-slot="avatar-fallback"]')].map((el) => el.textContent);
    expect(glyphs).toEqual(['E', 'Y', 'Y']);

    act(() => {
      trigger!.click();
    });
    const popover = document.querySelector('[data-testid="project-presence-popover"]');
    expect(popover).not.toBeNull();
    expect(popover!.textContent).toContain('Elian Yang');
    expect(popover!.textContent).toContain('Yaxin Qi');
    expect(popover!.textContent).toContain('Yuanxi Han');
  });

  it('does not poll for private projects or personal workspaces', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    mount(<ProjectPresenceBar kind="game" projectId="game-1" visibility="private" />);
    await flush();
    expect(fetchSpy).not.toHaveBeenCalled();

    mockAccountState.account.activeWorkspace.workspaceType = 'personal';
    mount(<ProjectPresenceBar kind="game" projectId="game-1" visibility="team" />);
    await flush();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('renders interactive visibility toggle for owners in team workspaces and read-only pill for non-owners', () => {
    const onChange = vi.fn();
    const host = mount(
      <ProjectVisibilityControl visibility="team" isOwner={true} onChangeVisibility={onChange} />,
    );

    const btn = host.querySelector('[data-testid="project-visibility-control"]');
    expect(btn?.tagName).toBe('BUTTON');
    expect(btn?.getAttribute('data-visibility')).toBe('team');

    mount(<ProjectVisibilityControl visibility="team" isOwner={false} onChangeVisibility={onChange} />);
    const readonlyBadge = host.querySelector('[data-testid="project-visibility-control"]');
    expect(readonlyBadge?.tagName).toBe('SPAN');
    expect(readonlyBadge?.getAttribute('data-readonly')).toBe('true');

    mockAccountState.account.activeWorkspace.workspaceType = 'personal';
    mount(<ProjectVisibilityControl visibility="private" isOwner={true} onChangeVisibility={onChange} />);
    expect(host.querySelector('[data-testid="project-visibility-control"]')).toBeNull();
  });

  it('shows self avatar + circular invite button in hosted personal workspaces', async () => {
    setCachedCloudDisklessMode(true);
    mockAccountState.account.state = 'signed-in';
    mockAccountState.account.consoleUrl = 'https://account.example.test';
    mockAccountState.account.activeWorkspace.workspaceType = 'personal';
    mockAccountState.account.activeWorkspace.externalWorkspaceId = 'ext-ws-personal';
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);

    const host = mount(<ProjectPresenceBar kind="design" projectId="proj-p1" visibility="private" />);
    await flush();

    expect(host.querySelector('[data-testid="project-solo-avatar"]')).not.toBeNull();
    const inviteBtn = host.querySelector<HTMLButtonElement>('[data-testid="project-header-invite-btn"]');
    expect(inviteBtn).not.toBeNull();
    act(() => inviteBtn!.click());
    expect(openSpy).toHaveBeenCalledWith(
      'https://account.example.test/team?workspaceId=ext-ws-personal&invite=auto&workspaceScope=invite&source=project_header',
      '_blank',
      'noopener,noreferrer',
    );
  });
});
