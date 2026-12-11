// @vitest-environment jsdom

// Import from Figma on Home creates a bare project before it can decode a
// `.fig` (or start the URL migration). These tests pin the failure contract:
//   * a rejected Figma-URL create keeps the modal open with the URL + notes
//     intact and an actionable alert, instead of dropping the user back to
//     Home with nothing;
//   * a failed `.fig` decode removes the empty project it just created, but
//     never removes one that acquired other work in the meantime;
//   * when that cleanup cannot be confirmed, the modal says so instead of
//     pretending the project is gone.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../src/components/home-hero/PlaceholderCarousel', () => ({
  PlaceholderCarousel: () => null,
}));

const WORKSPACE_CONTEXT = vi.hoisted<WorkspaceCollabContext>(() => ({
  workspaceId: 'workspace-figma',
  workspaceType: 'personal',
  workspaceMemberId: 'member-figma',
  role: 'member',
  memberStatus: 'active',
  lifecycleState: 'active',
  billingState: 'active',
  planId: 'team_pro',
  providerMode: 'platform_credits',
  seatSummary: {
    seatLimit: 5,
    usedSeats: 2,
    availableSeats: 3,
    isSeatFull: false,
  },
  permissions: {
    canManageMembers: false,
    canManageBilling: false,
    canInviteMembers: false,
    canManageAutoRecharge: false,
    canShareProjects: true,
    canWriteSyncedFiles: true,
    canViewWorkspaceSettings: true,
    canManageSharedResources: false,
  },
}));

vi.mock('../../src/collab/useWorkspaceContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/collab/useWorkspaceContext')>();
  return {
    ...actual,
    useWorkspaceContext: () => ({
      context: WORKSPACE_CONTEXT,
      loading: false,
    }),
  };
});

vi.mock('../../src/state/projects', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/state/projects')>();
  return {
    ...actual,
    createProject: vi.fn(),
    deleteProject: vi.fn(),
    getProject: vi.fn(),
    listConversations: vi.fn(),
    patchProject: vi.fn(),
  };
});

vi.mock('../../src/providers/registry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/providers/registry')>();
  return {
    ...actual,
    importProjectFigma: vi.fn(),
    fetchProjectFiles: vi.fn(),
  };
});

import type {
  Conversation,
  Project,
  ProjectFile,
  WorkspaceCollabContext,
} from '@open-design/contracts';
import { HomeView } from '../../src/components/HomeView';
import { I18nProvider } from '../../src/i18n';
import { writeHomeGuideStage } from '../../src/components/home-hero/firstRunGuide';
import {
  createProject,
  deleteProject,
  getProject,
  listConversations,
  patchProject,
} from '../../src/state/projects';
import { fetchProjectFiles, importProjectFigma } from '../../src/providers/registry';

const CREATED_AT = 1_700_000_000_000;
const IMPORT_ERROR = 'The .fig file could not be decoded.';
const KEPT_NOTICE = 'The project created for this import was kept because it now contains other work.';
const UNCONFIRMED_NOTICE = 'Could not confirm whether the empty project created for this import was removed; it may remain in your projects.';
const CLEANUP_FAILED_NOTICE = 'Could not remove the empty project created for this import; it may remain in your projects.';

const onOpenProject = vi.fn();

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  window.localStorage.clear();
  vi.clearAllMocks();
});

function projectFixture(overrides: Partial<Project> = {}): Project {
  return {
    id: 'project-figma',
    name: 'Imported from Figma',
    skillId: null,
    designSystemId: null,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    ...overrides,
  };
}

function conversationFixture(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'conversation-figma',
    projectId: 'project-figma',
    title: null,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    ...overrides,
  };
}

function projectFileFixture(): ProjectFile {
  return {
    name: 'index.html',
    size: 42,
    mtime: CREATED_AT,
    kind: 'html',
    mime: 'text/html',
  };
}

function stubPluginsFetch() {
  vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
    if (typeof url === 'string' && url === '/api/plugins') {
      return new Response(JSON.stringify({ plugins: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  }));
}

function renderHome() {
  writeHomeGuideStage('done');
  stubPluginsFetch();
  return render(
    <I18nProvider initial="en">
      <HomeView
        projects={[]}
        variant="page"
        onSubmit={() => Promise.resolve(true)}
        onOpenProject={onOpenProject}
      />
    </I18nProvider>,
  );
}

async function openFigmaModal(): Promise<HTMLElement> {
  fireEvent.click(screen.getByTestId('home-hero-plus-trigger'));
  fireEvent.click(await screen.findByTestId('composer-plus-figma'));
  return screen.findByRole('dialog', { name: 'Import from Figma' });
}

function chooseUrlMode(url: string, notes?: string) {
  fireEvent.click(screen.getByRole('tab', { name: 'Figma URL' }));
  fireEvent.change(screen.getByPlaceholderText('https://figma.com/design/…'), {
    target: { value: url },
  });
  if (notes !== undefined) {
    fireEvent.change(
      screen.getByPlaceholderText(/Optional: notes for the build/),
      { target: { value: notes } },
    );
  }
}

function attachFigAndSubmit(dialog: HTMLElement): File {
  const input = dialog.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error('expected the .fig file input');
  const file = new File(['fig'], 'product.fig', { type: 'application/octet-stream' });
  fireEvent.change(input, { target: { files: [file] } });
  fireEvent.click(screen.getByRole('button', { name: 'Import & build' }));
  return file;
}

function defaultCreateAndDecodeFailure() {
  vi.mocked(createProject).mockResolvedValue({
    project: projectFixture(),
    conversationId: 'conversation-figma',
  });
  vi.mocked(importProjectFigma).mockResolvedValue({ ok: false, error: IMPORT_ERROR });
  vi.mocked(getProject).mockResolvedValue(projectFixture());
  vi.mocked(listConversations).mockResolvedValue([]);
  vi.mocked(fetchProjectFiles).mockResolvedValue([]);
  vi.mocked(deleteProject).mockResolvedValue(true);
  vi.mocked(patchProject).mockResolvedValue(null);
}

beforeEach(() => {
  defaultCreateAndDecodeFailure();
});

describe('HomeView Figma import failure handling', () => {
  it('keeps the modal open with the URL and notes when the Figma-URL create fails', async () => {
    vi.mocked(createProject).mockRejectedValue(new Error('Workspace create refused'));

    renderHome();
    await openFigmaModal();
    const url = 'https://figma.com/design/AbC123/Example';
    chooseUrlMode(url, 'Make it a landing page');
    fireEvent.click(screen.getByRole('button', { name: 'Import & build' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Workspace create refused');
    expect(alert.textContent).toMatch(/try again/i);
    expect(screen.getByRole('dialog', { name: 'Import from Figma' })).toBeTruthy();
    expect(
      (screen.getByPlaceholderText('https://figma.com/design/…') as HTMLInputElement).value,
    ).toBe(url);
    expect(
      (screen.getByPlaceholderText(/Optional: notes for the build/) as HTMLTextAreaElement).value,
    ).toBe('Make it a landing page');
    expect(onOpenProject).not.toHaveBeenCalled();
    expect(createProject).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Imported from Figma',
      pendingPrompt: expect.stringContaining(url),
      workspaceContext: expect.objectContaining({ workspaceId: 'workspace-figma' }),
    }));
  });

  it('closes the modal and opens the new project when the Figma-URL create succeeds', async () => {
    const project = projectFixture({ id: 'project-url' });
    vi.mocked(createProject).mockResolvedValue({
      project,
      conversationId: 'conversation-url',
    });

    renderHome();
    await openFigmaModal();
    chooseUrlMode('https://figma.com/design/AbC123/Example', 'Make it a landing page');
    fireEvent.click(screen.getByRole('button', { name: 'Import & build' }));

    await waitFor(() => expect(onOpenProject).toHaveBeenCalledWith('project-url'));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Import from Figma' })).toBeNull();
    }, { timeout: 3_000 });
    expect(screen.queryByText(/Could not start the Figma import/)).toBeNull();
  });

  it('removes the empty project a failed .fig decode created, with the exact write context', async () => {
    renderHome();
    const dialog = await openFigmaModal();
    attachFigAndSubmit(dialog);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(IMPORT_ERROR);
    expect(screen.getByRole('dialog', { name: 'Import from Figma' })).toBeTruthy();

    expect(deleteProject).toHaveBeenCalledTimes(1);
    const writeContext = vi.mocked(createProject).mock.calls[0]?.[0].workspaceContext;
    expect(writeContext).toMatchObject({
      workspaceId: 'workspace-figma',
      workspaceMemberId: 'member-figma',
    });
    expect(vi.mocked(deleteProject).mock.calls[0]?.[1]).toBe(writeContext);
    expect(vi.mocked(getProject).mock.calls[0]?.[0]).toBe('project-figma');
    expect(vi.mocked(getProject).mock.calls[0]?.[1]).toBe(writeContext);
    expect(vi.mocked(listConversations).mock.calls[0]?.[1]).toEqual({
      workspaceContext: writeContext,
      throwOnError: true,
    });
    expect(vi.mocked(fetchProjectFiles).mock.calls[0]?.[1]).toEqual({
      workspaceContext: writeContext,
      fresh: true,
      requireAuthoritative: true,
    });
    expect(alert.textContent).not.toContain(KEPT_NOTICE);
  });

  const otherWorkCases: Array<{
    label: string;
    current: Partial<Project>;
    conversations: Conversation[];
    files: ProjectFile[];
  }> = [
    {
      label: 'a newer updatedAt',
      current: { updatedAt: CREATED_AT + 60_000 },
      conversations: [],
      files: [],
    },
    {
      label: 'a conversation message',
      current: {},
      conversations: [conversationFixture({ messageCount: 1 })],
      files: [],
    },
    {
      label: 'a project file',
      current: {},
      conversations: [],
      files: [projectFileFixture()],
    },
  ];

  it.each(otherWorkCases)(
    'keeps the created project when it acquired other work: $label',
    async ({ current, conversations, files }) => {
      vi.mocked(getProject).mockResolvedValue(projectFixture(current));
      vi.mocked(listConversations).mockResolvedValue(conversations);
      vi.mocked(fetchProjectFiles).mockResolvedValue(files);

      renderHome();
      const dialog = await openFigmaModal();
      attachFigAndSubmit(dialog);

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain(IMPORT_ERROR);
      expect(alert.textContent).toContain(KEPT_NOTICE);
      expect(screen.getByRole('dialog', { name: 'Import from Figma' })).toBeTruthy();
      expect(deleteProject).not.toHaveBeenCalled();
    },
  );

  it('surfaces the honest notice when removing the created project fails', async () => {
    vi.mocked(deleteProject).mockRejectedValue(new Error('delete failed'));

    renderHome();
    const dialog = await openFigmaModal();
    attachFigAndSubmit(dialog);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(IMPORT_ERROR);
    expect(alert.textContent).toContain(CLEANUP_FAILED_NOTICE);
    expect(screen.getByRole('dialog', { name: 'Import from Figma' })).toBeTruthy();
  });

  it('does not delete when the created project cannot be confirmed', async () => {
    vi.mocked(getProject).mockResolvedValue(null);

    renderHome();
    const dialog = await openFigmaModal();
    attachFigAndSubmit(dialog);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(IMPORT_ERROR);
    expect(alert.textContent).toContain(UNCONFIRMED_NOTICE);
    expect(deleteProject).not.toHaveBeenCalled();
  });
});
