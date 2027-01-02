// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import * as session from '../motion/privateSession';
import { jsonResponse, makeRun, RUN_ID } from './scenarioWorkspaceTestFixtures';
import { useScenarioRun, type UseScenarioRunResult } from './useScenarioRun';

it.each(['create', 'add_iteration', 'replay', 'generate'] as const)('rejects a late %s response after a workspace switch', async action => {
  const command = action === 'replay' ? 'add_iteration' : action;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement('div'));
  let owner = 'first';
  vi.spyOn(session, 'readPrivateView').mockImplementation(() => ({ owner, revision: 0, masked: false, guest: false }));
  const retry = action === 'replay' || action === 'generate';
  const ids: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const request = JSON.parse(String(init?.body)).arguments.scenario;
    if (request.command === command) {
      ids.push(request.requestId);
      if (retry && ids.length === 1) throw new TypeError('Response lost');
      if (ids.length === (retry ? 2 : 1)) owner = 'other';
    }
    return jsonResponse({ run: makeRun({ revision: ids.length ? 2 : 1 }) });
  });
  let api!: UseScenarioRunResult;
  function Editor() {
    api = useScenarioRun({ scenarioId: 'black-friday', runId: command === 'create' ? null : RUN_ID,
      active: false, resumeLatest: false, locale: 'en', t: msg => msg, onRunCreated: vi.fn(), onToast: vi.fn() });
    return null;
  }
  const save = () => command === 'create' ? api.startNewRun() : api.mutate('script', command, { stepId: 'script' });
  try {
    await act(async () => root.render(<Editor />));
    if (retry) await act(async () => { await expect(save()).rejects.toThrow('Response lost'); });
    await act(async () => { await expect(save()).rejects.toMatchObject({ name: 'AbortError' }); });
    expect(api.run?.revision).toBe(command === 'create' ? undefined : 1);
    owner = 'first';
    await act(async () => { await save(); });
    expect(ids[0]).toBeTruthy();
    if (command === 'create') expect(ids[1]).not.toBe(ids[0]);
    else expect(ids).toEqual(retry ? [ids[0], ids[0], ids[0]] : [ids[0], ids[0]]);
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
  }
});
