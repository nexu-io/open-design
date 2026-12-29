// @vitest-environment happy-dom
// OPEND-6425 / LOCK-04: header project rename captures the starting persisted title on focus,
// sends expectedTitle on blur, and on conflict opens a chooser dialog preserving both the local
// draft and cloud version so the author can explicitly choose which version to keep without
// silent overwrites.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { WorkspaceChromeContext, type WorkspaceChrome } from './WorkspaceChromeContext';
import { WorkspaceProject } from './WorkspaceProject';
import type { RenameConflictInfo, SavedProject } from './useWorkspace';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
});

function changeInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function findDialogButton(label: string) {
  return [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
    .find(btn => btn.textContent?.trim() === label);
}

describe('WorkspaceProject header rename conflict chooser (OPEND-6425 / LOCK-04)', () => {
  it('opens a conflict chooser preserving both local and cloud titles and lets the user adopt the cloud version', async () => {
    const rename = vi.fn();
    const clearError = vi.fn();
    let setTitleOnWorkspace!: (title: string) => void;

    function Harness() {
      const [project, setProject] = useState<SavedProject>({
        id: 'proj-1',
        title: 'Displayed V1',
        persistedTitle: 'Server V1',
      });
      setTitleOnWorkspace = (title: string) => setProject({ id: 'proj-1', title, persistedTitle: title });
      const chrome = {
        workspace: {
          projects: [project],
          status: { projectId: 'proj-1', projectTitle: project.title, revision: 'r1', exportJob: null },
          busy: false,
          rename,
          clearError,
        },
        switchingDisabled: false,
      } as unknown as WorkspaceChrome;
      return (
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <WorkspaceProject />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>
      );
    }

    rename.mockImplementationOnce(async (
      id: string,
      title: string,
      options?: { expectedTitle?: string; onConflict?: (info: RenameConflictInfo) => void },
    ) => {
      setTitleOnWorkspace('Cloud V2');
      options?.onConflict?.({
        projectId: id,
        localTitle: title,
        cloudTitle: 'Cloud V2',
        expectedTitle: options.expectedTitle,
      });
      return false;
    });

    act(() => { root!.render(<Harness />); });
    const input = container!.querySelector<HTMLInputElement>('input.motion-project-name-input')!;
    expect(input.value).toBe('Displayed V1');

    act(() => { input.focus(); });
    act(() => { changeInput(input, 'Local Draft A'); });
    expect(input.value).toBe('Local Draft A');

    await act(async () => { input.blur(); });

    expect(rename).toHaveBeenCalledWith('proj-1', 'Local Draft A', expect.objectContaining({
      expectedTitle: 'Server V1',
      suppressConflictError: true,
      onConflict: expect.any(Function),
    }));
    // Before choosing: conflict dialog preserves both local and cloud titles and local draft is NOT dropped.
    expect(document.querySelector('[data-testid="project-rename-conflict-dialog"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="rename-conflict-local"]')?.textContent).toBe('Local Draft A');
    expect(document.querySelector('[data-testid="rename-conflict-cloud"]')?.textContent).toBe('Cloud V2');
    expect(input.value).toBe('Local Draft A');

    // Choosing "Use cloud version" adopts Cloud V2 without writing over it.
    await act(async () => { findDialogButton('Use cloud version')!.click(); });
    expect(document.querySelector('[data-testid="project-rename-conflict-dialog"]')).toBeNull();
    expect(rename).toHaveBeenCalledTimes(1);
    expect(clearError).toHaveBeenCalledTimes(1);
    expect(input.value).toBe('Cloud V2');
  });

  it('lets the user explicitly keep their local draft by submitting against the refreshed cloud title', async () => {
    const rename = vi.fn();
    const clearError = vi.fn();
    let setTitleOnWorkspace!: (title: string) => void;

    function Harness() {
      const [project, setProject] = useState<SavedProject>({
        id: 'proj-1',
        title: 'Title V1',
        persistedTitle: 'Title V1',
      });
      setTitleOnWorkspace = (title: string) => setProject({ id: 'proj-1', title, persistedTitle: title });
      const chrome = {
        workspace: {
          projects: [project],
          status: { projectId: 'proj-1', projectTitle: project.title, revision: 'r1', exportJob: null },
          busy: false,
          rename,
          clearError,
        },
        switchingDisabled: false,
      } as unknown as WorkspaceChrome;
      return (
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <WorkspaceProject />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>
      );
    }

    rename
      .mockImplementationOnce(async (
        id: string,
        title: string,
        options?: { expectedTitle?: string; onConflict?: (info: RenameConflictInfo) => void },
      ) => {
        setTitleOnWorkspace('Cloud Title B');
        options?.onConflict?.({
          projectId: id,
          localTitle: title,
          cloudTitle: 'Cloud Title B',
          expectedTitle: options.expectedTitle,
        });
        return false;
      })
      .mockImplementationOnce(async (_id: string, title: string) => {
        setTitleOnWorkspace(title);
        return true;
      });

    act(() => { root!.render(<Harness />); });
    const input = container!.querySelector<HTMLInputElement>('input.motion-project-name-input')!;
    act(() => { input.focus(); });
    act(() => { changeInput(input, 'Local Title A'); });
    await act(async () => { input.blur(); });

    expect(document.querySelector('[data-testid="rename-conflict-local"]')?.textContent).toBe('Local Title A');
    expect(document.querySelector('[data-testid="rename-conflict-cloud"]')?.textContent).toBe('Cloud Title B');

    await act(async () => { findDialogButton('Keep local version')!.click(); });

    expect(rename).toHaveBeenNthCalledWith(2, 'proj-1', 'Local Title A', expect.objectContaining({
      expectedTitle: 'Cloud Title B',
      suppressConflictError: true,
      onConflict: expect.any(Function),
    }));
    expect(document.querySelector('[data-testid="project-rename-conflict-dialog"]')).toBeNull();
    expect(clearError).toHaveBeenCalledTimes(1);
    expect(input.value).toBe('Local Title A');
  });

  it('keeps user draft in editing mode when rename fails for a non-conflict reason (offline) and opens conflict chooser after reconnect', async () => {
    const rename = vi.fn();
    let setTitleOnWorkspace!: (title: string) => void;

    function Harness() {
      const [project, setProject] = useState<SavedProject>({
        id: 'proj-1',
        title: 'Server V1',
        persistedTitle: 'Server V1',
      });
      setTitleOnWorkspace = (title: string) => setProject({ id: 'proj-1', title, persistedTitle: title });
      const chrome = {
        workspace: {
          projects: [project],
          status: { projectId: 'proj-1', projectTitle: project.title, revision: 'r1', exportJob: null },
          busy: false,
          rename,
        },
        switchingDisabled: false,
      } as unknown as WorkspaceChrome;
      return (
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <WorkspaceProject />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>
      );
    }

    rename
      .mockResolvedValueOnce(false) // Offline failure
      .mockImplementationOnce(async (
        id: string,
        title: string,
        options?: { expectedTitle?: string; onConflict?: (info: RenameConflictInfo) => void },
      ) => {
        setTitleOnWorkspace('Cloud V2');
        options?.onConflict?.({
          projectId: id,
          localTitle: title,
          cloudTitle: 'Cloud V2',
          expectedTitle: options.expectedTitle,
        });
        return false;
      });

    act(() => { root!.render(<Harness />); });
    const input = container!.querySelector<HTMLInputElement>('input.motion-project-name-input')!;
    act(() => { input.focus(); });
    act(() => { changeInput(input, 'Offline Draft'); });
    await act(async () => { input.blur(); });

    expect(rename).toHaveBeenCalledTimes(1);
    expect(input.value).toBe('Offline Draft');
    expect(document.querySelector('[data-testid="project-rename-conflict-dialog"]')).toBeNull();

    // After reconnecting, re-focusing and re-submitting keeps original V1 baseline and surfaces the conflict chooser.
    act(() => { input.focus(); });
    expect(input.value).toBe('Offline Draft');
    await act(async () => { input.blur(); });
    expect(rename).toHaveBeenNthCalledWith(2, 'proj-1', 'Offline Draft', expect.objectContaining({
      expectedTitle: 'Server V1',
    }));
    expect(document.querySelector('[data-testid="rename-conflict-local"]')?.textContent).toBe('Offline Draft');
    expect(document.querySelector('[data-testid="rename-conflict-cloud"]')?.textContent).toBe('Cloud V2');
  });

  it('shows Loading… and disables conflict actions until refreshed cloud title arrives when conflict response omits currentTitle', async () => {
    const rename = vi.fn();
    let setTitleOnWorkspace!: (title: string) => void;

    function Harness() {
      const [project, setProject] = useState<SavedProject>({
        id: 'proj-1',
        title: 'Server V1',
        persistedTitle: 'Server V1',
      });
      setTitleOnWorkspace = (title: string) => setProject({ id: 'proj-1', title, persistedTitle: title });
      const chrome = {
        workspace: {
          projects: [project],
          status: { projectId: 'proj-1', projectTitle: project.title, revision: 'r1', exportJob: null },
          busy: false,
          rename,
        },
        switchingDisabled: false,
      } as unknown as WorkspaceChrome;
      return (
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <WorkspaceProject />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>
      );
    }

    rename.mockImplementationOnce(async (
      id: string,
      title: string,
      options?: { expectedTitle?: string; onConflict?: (info: RenameConflictInfo) => void },
    ) => {
      options?.onConflict?.({
        projectId: id,
        localTitle: title,
        cloudTitle: null,
        expectedTitle: options.expectedTitle,
      });
      return false;
    });

    act(() => { root!.render(<Harness />); });
    const input = container!.querySelector<HTMLInputElement>('input.motion-project-name-input')!;
    act(() => { input.focus(); });
    act(() => { changeInput(input, 'Local Draft A'); });
    await act(async () => { input.blur(); });

    // Stale baseline 'Server V1' must NOT be labeled as Cloud version; both buttons wait for refresh.
    expect(document.querySelector('[data-testid="rename-conflict-cloud"]')?.textContent).toBe('Loading…');
    expect(findDialogButton('Use cloud version')?.disabled).toBe(true);
    expect(findDialogButton('Keep local version')?.disabled).toBe(true);

    // Once catalog refresh arrives with the real cloud title, both buttons unlock.
    act(() => { setTitleOnWorkspace('Cloud V2'); });
    expect(document.querySelector('[data-testid="rename-conflict-cloud"]')?.textContent).toBe('Cloud V2');
    expect(findDialogButton('Use cloud version')?.disabled).toBe(false);
    expect(findDialogButton('Keep local version')?.disabled).toBe(false);
  });
});

describe('WorkspaceProject active-turn soft lock (OPEND-6424)', () => {
  it('locks header title editing while activeAgentTurn is active and unlocks cleanly when it clears', async () => {
    const rename = vi.fn(async () => true);
    let setTurn!: (turn: { chatId: string; state: 'running' | 'waiting' } | null) => void;
    let setTitleOnWorkspace!: (title: string) => void;

    function Harness() {
      const [project, setProject] = useState<SavedProject>({ id: 'proj-1', title: 'V7 Motion' });
      const [activeAgentTurn, setActiveAgentTurn] = useState<{ chatId: string; state: 'running' | 'waiting' } | null>(null);
      setTurn = setActiveAgentTurn;
      setTitleOnWorkspace = (title: string) => setProject({ id: 'proj-1', title });
      const chrome = {
        workspace: {
          projects: [project],
          status: { projectId: 'proj-1', projectTitle: project.title, revision: 'r7', exportJob: null, activeAgentTurn },
          busy: false,
          rename,
        },
        switchingDisabled: false,
      } as unknown as WorkspaceChrome;
      return (
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <WorkspaceProject />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>
      );
    }

    act(() => { root!.render(<Harness />); });
    const input = container!.querySelector<HTMLInputElement>('input.motion-project-name-input')!;
    expect(input.disabled).toBe(false);

    // Start editing, then another window launches a Super Agent turn on the same project.
    act(() => { input.focus(); });
    act(() => { changeInput(input, 'Unsaved Local Title'); });
    expect(input.value).toBe('Unsaved Local Title');

    act(() => { setTurn({ chatId: 'chat-1', state: 'running' }); });
    expect(input.disabled).toBe(true);
    expect(container!.querySelector('.motion-project-control')?.getAttribute('data-agent-locked')).toBe('true');
    // Inline edit exited cleanly and reverted to the server title instead of committing on blur.
    expect(input.value).toBe('V7 Motion');
    await act(async () => { input.blur(); });
    expect(rename).not.toHaveBeenCalled();

    // Turn finishes (idle/failed/cancelled) and project refreshes to V8 -> input unlocks and saves cleanly.
    act(() => {
      setTitleOnWorkspace('V8 Motion');
      setTurn(null);
    });
    expect(input.disabled).toBe(false);
    expect(container!.querySelector('.motion-project-control')?.getAttribute('data-agent-locked')).toBeNull();
    expect(input.value).toBe('V8 Motion');

    act(() => { input.focus(); });
    act(() => { changeInput(input, 'V8 Renamed'); });
    await act(async () => { input.blur(); });
    expect(rename).toHaveBeenCalledWith('proj-1', 'V8 Renamed', expect.objectContaining({
      expectedTitle: 'V8 Motion',
      onConflict: expect.any(Function),
    }));
  });
});

it('does not open a rename conflict chooser when an unseen Agent turn rejects the initial rename', async () => {
  const rename = vi.fn(async (_id: string, _title: string, options: { onAgentActive?: () => void }) => {
    options.onAgentActive?.();
    return false;
  });
  const chrome = {
    workspace: {
      projects: [{ id: 'proj-1', title: 'Server V1' }],
      status: { projectId: 'proj-1', projectTitle: 'Server V1', revision: 'r1', exportJob: null },
      busy: false,
      rename,
    },
    switchingDisabled: false,
  } as unknown as WorkspaceChrome;
  act(() => { root!.render(<I18nProvider initialLocale="en"><WorkspaceChromeContext.Provider value={chrome}><WorkspaceProject /></WorkspaceChromeContext.Provider></I18nProvider>); });
  const input = container!.querySelector<HTMLInputElement>('input.motion-project-name-input')!;
  act(() => input.focus());
  act(() => changeInput(input, 'Uncommitted rename'));
  await act(async () => input.blur());
  expect(rename).toHaveBeenCalledTimes(1);
  expect(input.value).toBe('Server V1');
  expect(document.querySelector('[data-testid="project-rename-conflict-dialog"]')).toBeNull();
});

it('preserves a real title conflict through an Agent turn and only retries the local draft after unlock', async () => {
  const rename = vi.fn();
  let setTurn!: (turn: { chatId: string; state: 'running' } | null) => void;
  let setServerTitle!: (title: string) => void;
  function Harness() {
    const [activeAgentTurn, setActiveAgentTurn] = useState<{ chatId: string; state: 'running' } | null>(null);
    const [serverTitle, setTitle] = useState('Server V1');
    setTurn = setActiveAgentTurn;
    setServerTitle = setTitle;
    const chrome = {
      workspace: {
        projects: [{ id: 'proj-1', title: serverTitle }],
        status: { projectId: 'proj-1', projectTitle: serverTitle, revision: 'r1', exportJob: null, activeAgentTurn },
        busy: false,
        rename,
      },
      switchingDisabled: false,
    } as unknown as WorkspaceChrome;
    return <I18nProvider initialLocale="en"><WorkspaceChromeContext.Provider value={chrome}><WorkspaceProject /></WorkspaceChromeContext.Provider></I18nProvider>;
  }
  rename.mockImplementationOnce(async (id, title, options) => {
    setServerTitle('Cloud V2');
    options.onConflict({ projectId: id, localTitle: title, cloudTitle: 'Cloud V2', expectedTitle: options.expectedTitle });
    return false;
  }).mockImplementationOnce(async () => {
    // Another window acquired the turn after the chooser opened but before the retry completed.
    setTurn({ chatId: 'chat-1', state: 'running' });
    return false;
  }).mockImplementationOnce(async (_id, title) => {
    setServerTitle(title);
    return true;
  });
  act(() => root!.render(<Harness />));
  const input = container!.querySelector<HTMLInputElement>('input.motion-project-name-input')!;
  act(() => input.focus());
  act(() => changeInput(input, 'Local Draft'));
  await act(async () => input.blur());
  expect(document.querySelector('[data-testid="rename-conflict-local"]')?.textContent).toBe('Local Draft');
  await act(async () => findDialogButton('Keep local version')!.click());
  expect(input.disabled).toBe(true);
  expect(input.value).toBe('Cloud V2');
  expect(findDialogButton('Keep local version')!.disabled).toBe(true);
  expect(findDialogButton('Use cloud version')!.disabled).toBe(false);
  expect(document.querySelector('[data-testid="rename-conflict-local"]')?.textContent).toBe('Local Draft');
  await act(async () => findDialogButton('Keep local version')!.click());
  expect(rename).toHaveBeenCalledTimes(2);

  act(() => setTurn(null));
  expect(findDialogButton('Keep local version')!.disabled).toBe(false);
  expect(document.querySelector('[data-testid="rename-conflict-local"]')?.textContent).toBe('Local Draft');
  await act(async () => findDialogButton('Keep local version')!.click());
  expect(rename).toHaveBeenNthCalledWith(3, 'proj-1', 'Local Draft', expect.objectContaining({ expectedTitle: 'Cloud V2' }));
  expect(document.querySelector('[data-testid="project-rename-conflict-dialog"]')).toBeNull();
  expect(input.value).toBe('Local Draft');
});
