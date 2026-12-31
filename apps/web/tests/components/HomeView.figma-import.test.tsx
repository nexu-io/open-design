// @vitest-environment jsdom

// Import from Figma on Home creates a bare project before it can decode a
// `.fig`. These cases pin the failure contracts that matter:
//   * a rejected Figma-URL create keeps the modal open with the URL + notes;
//   * a failed `.fig` decode always keeps the project and never inspects or
//     deletes it in the background.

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

import type { Conversation, Project, WorkspaceCollabContext } from '@open-design/contracts';
import { HomeView } from '../../src/components/HomeView';
import { I18nProvider } from '../../src/i18n';
import { writeHomeGuideStage } from '../../src/components/home-hero/firstRunGuide';
import { createProject, deleteProject, getProject, listConversations, patchProject } from '../../src/state/projects';
import { fetchProjectFiles, importProjectFigma } from '../../src/providers/registry';

const CREATED_AT = 1_700_000_000_000;
const IMPORT_ERROR = 'The .fig file could not be decoded.';

// The web app's TypeScript lib is ES2022, which predates Promise.withResolvers
// (same pattern as FigmaImportModal.failure-handling.test.tsx).
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}
const KEPT_NOTICE = 'The project created for this import was kept. You can delete it from Projects.';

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

  it('keeps the created project after a failed .fig decode without background reads or deletion', async () => {
    renderHome();
    attachFigAndSubmit(await openFigmaModal());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(IMPORT_ERROR);
    expect(alert.textContent).toContain(KEPT_NOTICE);
    expect(screen.getByRole('dialog', { name: 'Import from Figma' })).toBeTruthy();
    expect(deleteProject).not.toHaveBeenCalled();
    expect(getProject).not.toHaveBeenCalled();
    expect(listConversations).not.toHaveBeenCalled();
    expect(fetchProjectFiles).not.toHaveBeenCalled();
  });

  it('does not delete when project state changes after the failure while stale reads are in flight', async () => {
    const conversationsRead = deferred<Conversation[]>();
    // The old cleanup captured this snapshot before the user added work. Under
    // the new contract no such read is issued at all, but the mock must be
    // present so the old implementation's stale read is observable.
    let projectState = projectFixture();
    vi.mocked(getProject).mockImplementation(async () => projectState);
    vi.mocked(listConversations).mockReturnValue(conversationsRead.promise);
    vi.mocked(fetchProjectFiles).mockResolvedValue([]);

    renderHome();
    attachFigAndSubmit(await openFigmaModal());
    await waitFor(() => expect(importProjectFigma).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Simulate new work landing after the decode failed and after any stale
    // project snapshot was taken. No filtered inventory can authorize deletion.
    projectState = projectFixture({
      updatedAt: CREATED_AT + 60_000,
      lastUserQueryAt: CREATED_AT + 1,
    });
    conversationsRead.resolve([]);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(IMPORT_ERROR);
    expect(alert.textContent).toContain(KEPT_NOTICE);
    expect(deleteProject).not.toHaveBeenCalled();
    expect(getProject).not.toHaveBeenCalled();
    expect(listConversations).not.toHaveBeenCalled();
    expect(fetchProjectFiles).not.toHaveBeenCalled();
  });
});
