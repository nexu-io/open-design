// @vitest-environment jsdom

// Import from Figma on Home creates a bare project before it can decode a
// `.fig`. These cases pin the two failure contracts that matter:
//   * a rejected Figma-URL create keeps the modal open with the URL + notes;
//   * a failed `.fig` decode removes the empty project it just created — and
//     only that project, and only while nothing else landed in it — and says
//     so honestly when that could not be confirmed.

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
  seatSummary: { seatLimit: 5, usedSeats: 2, availableSeats: 3, isSeatFull: false },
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
  return { ...actual, useWorkspaceContext: () => ({ context: WORKSPACE_CONTEXT, loading: false }) };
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
  return { ...actual, importProjectFigma: vi.fn(), fetchProjectFiles: vi.fn() };
});

import type { Conversation, Project, ProjectFile, WorkspaceCollabContext } from '@open-design/contracts';
import { HomeView } from '../../src/components/HomeView';
import { I18nProvider } from '../../src/i18n';
import { writeHomeGuideStage } from '../../src/components/home-hero/firstRunGuide';
import { createProject, deleteProject, getProject, listConversations, patchProject } from '../../src/state/projects';
import { fetchProjectFiles, importProjectFigma } from '../../src/providers/registry';

const CREATED_AT = 1_700_000_000_000;
const IMPORT_ERROR = 'The .fig file could not be decoded.';
const KEPT_NOTICE = 'kept because it now contains other work';
const UNCONFIRMED_NOTICE = 'Could not confirm whether the empty project';
const CLEANUP_FAILED_NOTICE = 'it may remain in your projects';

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
  return { name: 'index.html', size: 42, mtime: CREATED_AT, kind: 'html', mime: 'text/html' };
}

function renderHome() {
  writeHomeGuideStage('done');
  vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
    if (url === '/api/plugins') {
      return new Response(JSON.stringify({ plugins: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  }));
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

function attachFigAndSubmit(dialog: HTMLElement) {
  const input = dialog.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error('expected the .fig file input');
  fireEvent.change(input, {
    target: { files: [new File(['fig'], 'product.fig', { type: 'application/octet-stream' })] },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Import & build' }));
}

beforeEach(() => {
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
});

describe('HomeView Figma import failure handling', () => {
  it('keeps the modal open with the URL and notes when the Figma-URL create fails', async () => {
    vi.mocked(createProject).mockRejectedValue(new Error('Workspace create refused'));

    renderHome();
    await openFigmaModal();
    const url = 'https://figma.com/design/AbC123/Example';
    fireEvent.click(screen.getByRole('tab', { name: 'Figma URL' }));
    const urlInput = screen.getByPlaceholderText('https://figma.com/design/…');
    const notesInput = screen.getByPlaceholderText(/Optional: notes for the build/);
    fireEvent.change(urlInput, { target: { value: url } });
    fireEvent.change(notesInput, { target: { value: 'Make it a landing page' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import & build' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Workspace create refused');
    expect(alert.textContent).toMatch(/try again/i);
    expect(screen.getByRole('dialog', { name: 'Import from Figma' })).toBeTruthy();
    expect((urlInput as HTMLInputElement).value).toBe(url);
    expect((notesInput as HTMLTextAreaElement).value).toBe('Make it a landing page');
    expect(onOpenProject).not.toHaveBeenCalled();
  });

  it('opens the new project when the Figma-URL create succeeds', async () => {
    vi.mocked(createProject).mockResolvedValue({
      project: projectFixture({ id: 'project-url' }),
      conversationId: 'conversation-url',
    });

    renderHome();
    await openFigmaModal();
    fireEvent.click(screen.getByRole('tab', { name: 'Figma URL' }));
    fireEvent.change(screen.getByPlaceholderText('https://figma.com/design/…'), {
      target: { value: 'https://figma.com/design/AbC123/Example' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Import & build' }));

    await waitFor(() => expect(onOpenProject).toHaveBeenCalledWith('project-url'));
    expect(screen.queryByText(/Could not start the Figma import/)).toBeNull();
  });

  it('removes the empty project a failed .fig decode created, under the exact write context', async () => {
    renderHome();
    attachFigAndSubmit(await openFigmaModal());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(IMPORT_ERROR);
    expect(alert.textContent).not.toContain(CLEANUP_FAILED_NOTICE);
    expect(screen.getByRole('dialog', { name: 'Import from Figma' })).toBeTruthy();

    expect(deleteProject).toHaveBeenCalledTimes(1);
    const writeContext = vi.mocked(createProject).mock.calls[0]?.[0].workspaceContext;
    expect(writeContext).toMatchObject({
      workspaceId: 'workspace-figma',
      workspaceMemberId: 'member-figma',
    });
    expect(vi.mocked(deleteProject).mock.calls[0]).toEqual(['project-figma', writeContext]);
    expect(vi.mocked(getProject).mock.calls[0]).toEqual(['project-figma', writeContext]);
  });

  it.each([
    {
      label: 'a newer updatedAt',
      current: { updatedAt: CREATED_AT + 60_000 },
      conversations: [] as Conversation[],
      files: [] as ProjectFile[],
    },
    {
      label: 'a sent message',
      current: { lastUserQueryAt: CREATED_AT + 1 },
      conversations: [conversationFixture({ messageCount: 1 })],
      files: [] as ProjectFile[],
    },
    {
      label: 'a project file',
      current: {},
      conversations: [] as Conversation[],
      files: [projectFileFixture()],
    },
  ])('keeps the created project when it acquired other work: $label', async ({ current, conversations, files }) => {
    vi.mocked(getProject).mockResolvedValue(projectFixture(current));
    vi.mocked(listConversations).mockResolvedValue(conversations);
    vi.mocked(fetchProjectFiles).mockResolvedValue(files);

    renderHome();
    attachFigAndSubmit(await openFigmaModal());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(IMPORT_ERROR);
    expect(alert.textContent).toContain(KEPT_NOTICE);
    expect(deleteProject).not.toHaveBeenCalled();
  });

  it('says so instead of deleting when the created project cannot be confirmed', async () => {
    vi.mocked(getProject).mockResolvedValue(null);

    renderHome();
    attachFigAndSubmit(await openFigmaModal());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(IMPORT_ERROR);
    expect(alert.textContent).toContain(UNCONFIRMED_NOTICE);
    expect(deleteProject).not.toHaveBeenCalled();
  });

  it('says so when removing the created project fails', async () => {
    vi.mocked(deleteProject).mockRejectedValue(new Error('delete failed'));

    renderHome();
    attachFigAndSubmit(await openFigmaModal());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(IMPORT_ERROR);
    expect(alert.textContent).toContain(CLEANUP_FAILED_NOTICE);
  });

  it('never deletes when the files read could not be authoritative', async () => {
    vi.mocked(fetchProjectFiles).mockRejectedValue(new Error('files request failed (503)'));

    renderHome();
    attachFigAndSubmit(await openFigmaModal());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(CLEANUP_FAILED_NOTICE);
    expect(deleteProject).not.toHaveBeenCalled();
  });
});
