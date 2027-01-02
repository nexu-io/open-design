// @vitest-environment happy-dom
import { Activity, act, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findScenario } from '../../../shared/scenarios';
import { beginPrivateOwnerVerification, dispatchPrivateAccountChanged, isVerifyingPrivateOwner, setPrivateSwrIdentity, subscribePrivateSwrIdentity } from '../motion/swrCache';
import { ScenarioStudioView } from './ScenarioStudioView';
import { BriefStep } from './steps/BriefStep';
import { createStepProps, makeBaseRun, mountStep, setFieldValue } from './steps/stepTestHelpers';
import { useScenarioRun, type UseScenarioRunResult } from './useScenarioRun';

vi.mock('./adsTracking', () => ({ reportAdsClick: vi.fn(), reportAdsReferenceUpload: vi.fn() }));
vi.mock('./PoolItemPreview', () => ({ PoolItemPreviewDialog: () => null, PoolThumb: () => null }));
vi.mock('../motion/useIntegrationInfo', () => ({ useIntegrationInfo: () => ({ info: null }) }));
vi.mock('../motion/useMediaCatalog', () => ({ useMediaCatalog: () => ({ catalog: null }) }));

const owner = { userId: 'first', workspaceId: 'one' };
beforeEach(() => {
  vi.useFakeTimers();
  setPrivateSwrIdentity(owner);
});
afterEach(() => {
  setPrivateSwrIdentity(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const editors = { step: ['productName', 'input'], studio: ['idea', 'textarea'] } as const;

async function open(kind: keyof typeof editors) {
  const [fieldId, tag] = editors[kind];
  let run = makeBaseRun('black-friday', { brief: { [fieldId]: 'Original' } });
  const writes: { revision: number; value: unknown }[] = [];
  const messages: string[] = [];
  const network = { lost: false };
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body)).arguments.scenario;
    if (request.command === 'update_brief') {
      writes.push({ revision: request.expectedRevision, value: request.brief[fieldId] });
      if (network.lost) throw new TypeError('offline');
      if (request.expectedRevision !== run.revision) {
        return Response.json({ error: 'SCENARIO_CONFLICT: changed elsewhere' }, { status: 409 });
      }
      run = { ...run, revision: run.revision + 1, brief: { ...run.brief, ...request.brief } };
    }
    return Response.json({ run: structuredClone(run) });
  });
  let api!: UseScenarioRunResult;
  function Editor() {
    api = useScenarioRun({ scenarioId: 'black-friday', runId: run.id, active: true, locale: 'en',
      t: message => message, onRunCreated: vi.fn(), onToast: message => messages.push(message) });
    if (!api.run) return null;
    if (kind === 'step') {
      const { props } = createStepProps('black-friday', 'brief', { run: api.run });
      return <BriefStep {...props} run={api.run} api={api} renderExportMenu={() => null} />;
    }
    return <ScenarioStudioView scenario={findScenario('black-friday')!} run={api.run} api={api}
      toast={{ showToast: vi.fn() }} poolItems={[]} onAddPoolItems={vi.fn()} onRemovePoolItem={vi.fn()}
      onCreateProductDraft={vi.fn()} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()}
      onCopyAgentPrompt={vi.fn()} onExportBundle={vi.fn()} exportingBundle={false} onOpenMcp={vi.fn()} />;
  }
  function Page() {
    const checking = useSyncExternalStore(subscribePrivateSwrIdentity, isVerifyingPrivateOwner);
    return <Activity mode={checking ? 'hidden' : 'visible'}><Editor /></Activity>;
  }
  const mounted = await mountStep(<Page />);
  const field = () => mounted.container.querySelector<HTMLInputElement>(
    kind === 'step' ? '#brief-black-friday-productName' : `${tag}[aria-label="Core idea"]`)!;
  return {
    writes, messages, network, field, unmount: mounted.unmount,
    saved: () => run.brief[fieldId],
    remote: (value: string, id: string = fieldId) => {
      run = { ...run, revision: run.revision + 1, brief: { ...run.brief, [id]: value } };
    },
    type: (value: string) => act(async () => setFieldValue(field(), value)),
    wait: () => act(async () => { await vi.advanceTimersByTimeAsync(1_000); }),
    verify: (refresh = false) => act(async () => {
      beginPrivateOwnerVerification();
      dispatchPrivateAccountChanged(false);
      await Promise.resolve();
      setPrivateSwrIdentity(owner);
      if (refresh) await api.refresh();
    }),
  };
}

describe.each(Object.keys(editors) as (keyof typeof editors)[])('%s brief editor after an account check', kind => {
  it.each(['Local', '', '草稿 ✨', 'x'.repeat(4_000)])('does not resend a value rejected by a conflict (%#)', async value => {
    const page = await open(kind);
    await page.type(value);
    page.remote('Remote');
    await page.wait();
    expect(page.writes).toHaveLength(1);
    expect(page.messages).toContain('This workflow changed elsewhere. Showing the latest version.');
    await page.verify();
    await page.wait();
    await page.verify();
    await page.wait();
    expect(page.field().value).toBe(value);
    await page.unmount();
    await page.wait();
    expect(page.writes).toHaveLength(1);
    expect(page.saved()).toBe('Remote');
  });

  it.each([false, true])('reports a conflict when the field changed during the check (interrupted save=%s)', async interrupted => {
    const page = await open(kind);
    page.network.lost = interrupted;
    await page.type('Local');
    if (interrupted) await page.wait();
    page.network.lost = false;
    page.remote('Remote');
    await page.verify(true);
    await page.wait();
    expect(page.saved()).toBe('Remote');
    expect(page.field().value).toBe('Local');
    expect(page.messages).toContain('This workflow changed elsewhere. Showing the latest version.');
    await page.type('Mine');
    await page.wait();
    expect(page.saved()).toBe('Mine');
    await page.unmount();
  });

  it('resumes an interrupted save when the field is unchanged', async () => {
    const page = await open(kind);
    page.network.lost = true;
    await page.type('Local');
    await page.wait();
    page.network.lost = false;
    page.remote('Other field', 'offer');
    await page.verify(true);
    await page.wait();
    expect(page.saved()).toBe('Local');
    await page.unmount();
  });

  it('sends nothing when the interrupted save was already stored', async () => {
    const page = await open(kind);
    page.network.lost = true;
    await page.type('Local');
    await page.wait();
    page.network.lost = false;
    page.remote('Local');
    await page.verify(true);
    await page.wait();
    expect(page.writes).toHaveLength(1);
    page.remote('Later');
    await page.verify(true);
    await page.wait();
    expect(page.field().value).toBe('Later');
    await page.unmount();
    expect(page.saved()).toBe('Later');
  });
});
