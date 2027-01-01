// @vitest-environment happy-dom
import { Activity, act, useSyncExternalStore } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { beginPrivateOwnerVerification, dispatchPrivateAccountChanged, isVerifyingPrivateOwner, setPrivateSwrIdentity, subscribePrivateSwrIdentity } from '../../motion/swrCache';
import { useScenarioRun, type UseScenarioRunResult } from '../useScenarioRun';
import { BriefStep } from './BriefStep';
import { MediaStep } from './MediaStep';
import { SocialPackStep } from './SocialPackStep';
import { createStepProps, makeBaseRun, mountStep, setFieldValue } from './stepTestHelpers';

vi.mock('../../motion/useIntegrationInfo', () => ({ useIntegrationInfo: () => ({ info: {} }) }));
const gateway = vi.hoisted(() => ({
  failed: false,
  catalog: {
    status: { providers: [{ id: 'fal', available: true, enabled: true, configured: true }], agents: [], routes: { image: 'fal:flux' }, capabilities: [] },
    models: [
      { id: 'fal:flux', provider: 'fal', modelId: 'flux', label: 'Flux', modality: 'image', source: 'builtin' },
      { id: 'fal:schnell', provider: 'fal', modelId: 'fal-ai/flux/schnell', label: 'Schnell', modality: 'image', source: 'builtin' },
    ],
  },
}));
vi.mock('../../motion/useMediaCatalog', () => ({
  useMediaCatalog: () => gateway.failed ? { failed: true } : gateway,
}));

afterEach(() => {
  gateway.failed = false;
  setPrivateSwrIdentity(null);
  vi.unstubAllGlobals();
});

it.each([
  ['brief', 'textarea[aria-label="Episode script"]', 'Save script version', false],
  ['brief', 'textarea[aria-label="Episode script"]', 'Save script version', true],
  ['product-images', '#media-prompt-product-images', 'Generate', false],
  ['product-images', '#media-prompt-product-images', 'blur', false],
  ['social', '[data-social-platform="x"] textarea', 'Save edits', false],
  ['social', '[data-social-platform="x"] textarea', 'Save edits', true],
  ['social', '[data-social-platform="x"] textarea', 'Regenerate', true],
  ['social', '#quick-gen-prompt-social', 'Generate', false],
] as const)('retains %s text through verification and a failed refresh (%s, %s, saved=%s)', async (stepId, selector, action, successful) => {
  const owner = { userId: 'first', workspaceId: 'one' };
  setPrivateSwrIdentity(owner);
  const scenarioId = stepId === 'brief' ? 'ai-influencer' : 'black-friday';
  const run = makeBaseRun(scenarioId);
  if (stepId === 'social') {
    run.steps.social.iterations.push({
      id: 'copy', number: 1, createdAt: 0, source: 'local', inputs: [],
      outputs: [{ type: 'social', posts: [{ id: 'post', platform: 'x', text: 'Original', hashtags: [], mediaPoolItemIds: [], aspect: '16:9' }] }],
    });
    run.steps.social.activeIterationId = 'copy';
  }
  const { props } = createStepProps(scenarioId, stepId, { run });
  const Step = stepId === 'brief' ? BriefStep : stepId === 'social' ? SocialPackStep : MediaStep;
  const response = Promise.withResolvers<Response>();
  const requests: string[] = [];
  let reads = 0;
  vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
    const request = JSON.parse(String(init.body)).arguments.scenario;
    if (request.command === 'get') return ++reads === 1 ? Response.json({ run }) : new Response(null, { status: 503 });
    requests.push(request.requestId);
    if (successful) {
      const step = run.steps[stepId];
      step.iterations.push({ ...request.iteration, id: 'saved', createdAt: 1, number: 2, inputs: [] });
      step.activeIterationId = 'saved';
    }
    return (await response.promise).clone();
  });
  let api!: UseScenarioRunResult;
  function Editor() {
    api = useScenarioRun({ scenarioId, runId: run.id, active: true, locale: 'en',
      t: message => message, onRunCreated: vi.fn(), onToast: vi.fn() });
    return api.run && <Step {...props} run={api.run} state={api.run.steps[stepId]} api={api} renderExportMenu={() => null} />;
  }
  function Page() {
    const checking = useSyncExternalStore(subscribePrivateSwrIdentity, isVerifyingPrivateOwner);
    return <Activity mode={checking ? 'hidden' : 'visible'}><Editor /></Activity>;
  }
  const mounted = await mountStep(<Page />);
  const field = () => mounted.container.querySelector<HTMLTextAreaElement>(selector)!;
  const click = (label: string) => act(async () => {
    const buttons = [...mounted.container.querySelectorAll('button')];
    buttons.find(b => label === 'Generate' ? b.textContent.trim() === label : b.textContent.includes(label))!.click();
  });
  const verify = async (finish = false) => {
    await act(async () => {
      beginPrivateOwnerVerification();
      dispatchPrivateAccountChanged(false);
    });
    if (finish) {
      const result = successful ? Response.json({ run: { ...run, revision: 2 } }) : new Response(null, { status: 503 });
      await act(async () => response.resolve(result));
    }
    await act(async () => { setPrivateSwrIdentity(owner); });
  };
  try {
    if (stepId === 'brief') await click('Write or generate script');
    if (selector.startsWith('#quick')) await click('Generate media');
    await act(async () => setFieldValue(field(), 'New text'));
    await verify();
    expect(field()?.value).toBe('New text');
    if (action === 'Generate') {
      const picker = mounted.container.querySelector<HTMLButtonElement>('button[aria-label="Model"], button[aria-label="Generation model"]')!;
      await act(async () => picker.click());
      const alternate = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(item => item.textContent.includes('Schnell'))!;
      await act(async () => alternate.click());
      expect(picker.textContent).toContain('Schnell');
      if (stepId === 'product-images') {
        const ratio = mounted.container.querySelector<HTMLButtonElement>('[aria-label="Image size"]')!;
        await act(async () => ratio.click());
        const vertical = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(item => item.textContent.includes('9:16'))!;
        await act(async () => vertical.click());
        expect(ratio.textContent).toContain('9:16');
      }
    }
    if (action === 'blur') await act(async () => { field().focus(); field().blur(); });
    else await click(action);
    expect(requests).toHaveLength(1);
    if (action === 'Regenerate') await act(async () => setFieldValue(field(), 'New text'));
    await verify();
    expect(field()?.value).toBe('New text');
    if (successful) await act(async () => setFieldValue(field(), 'Still typing'));
    gateway.failed = action === 'Generate';
    await verify(true);
    await act(async () => { await api.refresh(); });
    expect(reads).toBe(2);
    expect(field()?.value).toBe(successful ? 'Still typing' : 'New text');
    expect(requests).toHaveLength(1);
    if (successful) expect(api.run?.revision).toBe(2);
    if (action === 'Generate') {
      gateway.failed = false;
      await verify();
      await click(action);
      expect(requests[0]).toMatch(/^mut-/);
      expect(requests).toEqual([requests[0], requests[0]]);
    }
  } finally {
    await mounted.unmount();
  }
});

describe.each(['pending', 'failed'])('switching runs with a %s write', timing => {
  it.each([
    ['brief', 'textarea[aria-label="Episode script"]', 'Save script version'],
    ['product-images', '#media-prompt-product-images', 'blur'],
    ['social', '[data-social-platform="x"] textarea', 'Save edits'],
    ['social', '#quick-gen-prompt-social', 'Generate'],
  ] as const)('keeps the %s edit with its own run (%s)', async (stepId, selector, action) => {
    const scenarioId = stepId === 'brief' ? 'ai-influencer' : 'black-friday';
    const run = makeBaseRun(scenarioId);
    if (stepId === 'social') {
      run.steps.social.iterations.push({
        id: 'copy', number: 1, createdAt: 0, source: 'local', inputs: [],
        outputs: [{ type: 'social', posts: [{ id: 'post', platform: 'x', text: 'Original', hashtags: [], mediaPoolItemIds: [], aspect: '16:9' }] }],
      });
      run.steps.social.activeIterationId = 'copy';
    }
    const { props } = createStepProps(scenarioId, stepId, { run });
    const Step = stepId === 'brief' ? BriefStep : stepId === 'social' ? SocialPackStep : MediaStep;
    const release = Promise.withResolvers<void>();
    if (timing === 'failed') release.resolve();
    const writes: { requestId: string }[] = [];
    vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
      const request = JSON.parse(String(init.body)).arguments.scenario;
      if (request.command === 'get') return Response.json({ run: { ...run, id: request.runId } });
      writes.push(request);
      await release.promise;
      throw new TypeError('Response lost');
    });
    function Editor({ id }: { id: string }) {
      const api = useScenarioRun({ scenarioId, runId: id, active: true, locale: 'en',
        t: msg => msg, onRunCreated: vi.fn(), onToast: vi.fn() });
      return !api.loading && api.run && <Step {...props} run={api.run} state={api.run.steps[stepId]} api={api} renderExportMenu={() => null} />;
    }
    const mounted = await mountStep(<Editor id={run.id} />);
    const field = () => mounted.container.querySelector<HTMLTextAreaElement>(selector)!;
    const click = (label: string) => act(async () => {
      const buttons = [...mounted.container.querySelectorAll('button')];
      buttons.find(b => label === 'Generate' ? b.textContent.trim() === label : b.textContent.includes(label))!.click();
    });
    const openField = async () => {
      if (!field()) await click(stepId === 'brief' ? 'Write or generate script' : 'Generate media');
    };
    const save = () => action === 'blur' ? act(async () => { field().focus(); field().blur(); }) : click(action);
    try {
      await openField();
      await act(async () => setFieldValue(field(), 'Unsent'));
      await save();
      expect(writes).toHaveLength(1);
      await mounted.rerender(<Editor id="22222222-2222-4222-8222-222222222222" />);
      await openField();
      await act(async () => release.resolve());
      expect(field().value).not.toBe('Unsent');
      await mounted.rerender(<Editor id={run.id} />);
      await openField();
      expect(field().value).toBe('Unsent');
      await save();
      expect(writes).toHaveLength(2);
      if (action === 'blur') {
        expect(writes[1].requestId).not.toBe(writes[0].requestId);
        expect(writes[1]).toEqual({ ...writes[0], requestId: expect.any(String) });
      } else {
        expect(writes[1]).toEqual(writes[0]);
      }
    } finally {
      await mounted.unmount();
    }
  });
});
