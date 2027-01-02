// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import * as session from '../motion/privateSession';
import { jsonResponse, makeRun, RUN_ID } from './scenarioWorkspaceTestFixtures';
import { useScenarioRun, type UseScenarioRunResult } from './useScenarioRun';

it.each(['create', 'add_iteration', 'replay'])('keeps the accepted %s request when its workspace changes before acknowledgement', async action => {
  const command = action === 'replay' ? 'add_iteration' : action;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement('div'));
  let owner = 'first';
  vi.spyOn(session, 'readPrivateView').mockImplementation(() => ({ owner, revision: 0, masked: false, guest: false }));
  const ids: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const request = JSON.parse(String(init?.body)).arguments.scenario;
    if (request.command === command) {
      ids.push(request.requestId);
      if (action === 'replay') {
        if (ids.length === 1) throw new TypeError('Response lost');
        return jsonResponse({ run: makeRun(), iteration: { id: 'saved' } });
      }
      if (ids.length === 1) owner = 'other';
    } else if (action === 'replay' && request.command === 'get' && ids.length === 2) {
      owner = 'other';
    }
    return jsonResponse({ run: makeRun() });
  });
  let api!: UseScenarioRunResult;
  function Editor() {
    api = useScenarioRun({ scenarioId: 'black-friday', runId: command === 'create' ? null : RUN_ID,
      active: false, resumeLatest: false, locale: 'en', t: msg => msg, onRunCreated: vi.fn(), onToast: vi.fn() });
    return null;
  }
  const save = () => command === 'create' ? api.startNewRun() : api.mutate('script', 'add_iteration', { stepId: 'script' });
  try {
    await act(async () => root.render(<Editor />));
    if (action === 'replay') await act(async () => { await expect(save()).rejects.toThrow('Response lost'); });
    await act(async () => { await expect(save()).rejects.toMatchObject({ name: 'AbortError' }); });
    owner = 'first';
    await act(async () => { await save(); });
    expect(ids[0]).toBeTruthy();
    expect(ids).toEqual(action === 'replay' ? [ids[0], ids[0], ids[0]] : [ids[0], ids[0]]);
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
  }
});
