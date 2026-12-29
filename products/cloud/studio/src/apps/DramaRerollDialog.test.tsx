// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { workflowAppsApiPath, type WorkflowAppRunRecord } from '../../../shared/workflow-apps';
import { I18nProvider } from '../i18n/I18n';
import { DramaRerollDialog } from './DramaRerollDialog';
import { rerollWorkflowAppShot } from './workflowAppsClient';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it('prefills the camera only and sends the reviewed slot and version after explicit charge confirmation', async () => {
  const now = new Date().toISOString();
  const run: WorkflowAppRunRecord = {
    appSlug: 'drama-ad', batchId: 'batch', runId: 'review', workspaceId: 'ws', userId: 'me',
    mode: 'auto', title: 'Seaside', status: 'succeeded', currentStep: 'completed',
    input: { title: 'Seaside' }, errorMessage: null, creditsCharged: 0,
    createdAt: now, updatedAt: now, createdAtMs: 0, updatedAtMs: 0,
    state: {
      steps: [], traces: [], outputs: {},
      turnaround: { prompt: 'Cast', version: 2, status: 'succeeded' },
      plan: {
        title: 'Seaside', templateId: 'commerce-dialogue', visualStyle: 'Real', continuityNote: 'Keep the pier.',
        characters: [], beats: [], srt: '',
      },
      shots: [{
        slot: 'shot_03_b', index: 5, label: 'Clip 05', version: 4, durationSec: 5, status: 'succeeded',
        camera: 'Wide shot.', dialogue: 'May: Hello.', visualPrompt: 'Guide.\nKeep the pier.\nWide shot.\nMay: Hello.',
      }],
    },
  };
  const requests = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ run }));
  vi.stubGlobal('fetch', requests);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const close = vi.fn();
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
  const button = (name: string) => [...dialog().querySelectorAll('button')].find(b => b.textContent === name)!;
  const render = async (key: string, batch = false) => {
    await act(async () => root.render(
      <I18nProvider>
        <DramaRerollDialog
          key={key} run={run} model={undefined}
          charge={{ scope: key, target: 'Check clips 05 · Video model × 1', shot: { index: 5, batch }, estimate: 0.11 }}
          onClose={close}
          onConfirm={edit => void rerollWorkflowAppShot('drama-ad', run.runId, 5,
            { shotEdit: edit }, { userId: run.userId, workspaceId: run.workspaceId })}
        />
      </I18nProvider>,
    ));
  };
  const change = async (text: string) => {
    const field = dialog().querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  try {
    await render('a');
    expect(dialog().querySelector('textarea')!.value).toBe('Wide shot.');
    expect(dialog().textContent).toContain('Billed again');
    expect(dialog().textContent).toContain('Video model × 1 · 5s · 9:16');
    expect(dialog().textContent).toContain('Est. $0.11');
    await change('   ');
    expect(button('Reroll').disabled).toBe(true);
    await change('Discard this.');
    await act(async () => button('Cancel').click());
    expect(close).toHaveBeenCalledOnce();
    expect(requests).not.toHaveBeenCalled();
    await render('b', true);
    expect(dialog().querySelector('textarea')).toBeNull();
    await render('c');
    expect(dialog().querySelector('textarea')!.value).toBe('Wide shot.');
    await change('  Pan right.  ');
    expect(requests).not.toHaveBeenCalled();
    await act(async () => button('Reroll').click());
    expect(requests).toHaveBeenCalledOnce();
    const [url, request] = requests.mock.calls[0];
    expect(url).toBe(workflowAppsApiPath('/drama-ad/runs/review/shots/5/reroll'));
    expect(JSON.parse(String(request?.body))).toEqual({ shotEdit: { slot: 'shot_03_b', version: 4, turnaroundVersion: 2, prompt: 'Pan right.' } });
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
