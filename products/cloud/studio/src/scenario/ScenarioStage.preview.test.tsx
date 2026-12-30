// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { DesktopPreviewFrame } from '../components/DesktopPreviewFrame';
import { simulateBrowserEvent } from '../utils/motionLaneTestUtils';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { designRoutes } from '../../../shared/design-project';
import { findScenario } from '../../../shared/scenarios';
import { I18nProvider } from '../i18n/I18n';
import { ScenarioStage } from './ScenarioStage';

afterEach(() => { vi.unstubAllGlobals(); });

it.each([false, true])('uses the design preview route and sandbox for a versioned page (desktop %s)', desktop => {
  if (desktop) vi.stubGlobal('odJobsV1', { report: vi.fn() });
  const scenario = findScenario('black-friday')!;
  const step = scenario.steps.find(candidate => candidate.id === 'detail-page')!;
  const projectId = 'fixture-design';
  const html = renderToStaticMarkup(
    <I18nProvider>
      <ScenarioStage scenario={scenario} run={null} activeStep={step} active
        poolItems={[{
          id: 'sample', kind: 'page', label: 'Sample', source: 'workspace', stepId: step.id,
          ref: { type: 'design', projectId, versionId: 'v1', revision: 'r2' },
          tags: [], pinned: false, addedAt: 1,
        }]}
        onSelectStep={vi.fn()} onOpenAssets={vi.fn()} onUseInStep={vi.fn()}
        onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} />
    </I18nProvider>,
  );
  const template = document.createElement('template');
  template.innerHTML = html;
  const frame = template.content.querySelector('iframe.om-scenario-stage-iframe')!;
  const expected = new URL(designRoutes.raw(projectId, 'index.html'), window.location.origin);
  expected.searchParams.set('version', 'v1');
  expect(new URL(frame.getAttribute('src')!, window.location.origin).href).toBe(expected.href);
  expect(frame.getAttribute('sandbox')).toBe(desktop ? 'allow-scripts' : 'allow-scripts allow-same-origin');
});

it('remounts a mounted preview when the desktop bridge becomes available', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => root.render(<DesktopPreviewFrame title="Sample" srcDoc="<p>Example</p>" sandbox="allow-scripts allow-same-origin" />));
    const frame = container.querySelector('iframe');
    expect(frame?.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
    vi.stubGlobal('odJobsV1', { report: vi.fn() });
    await act(async () => { simulateBrowserEvent(window, new Event('od-jobs-v1-ready')); });
    const isolated = container.querySelector('iframe');
    expect(isolated).not.toBe(frame);
    expect(isolated?.getAttribute('sandbox')).toBe('allow-scripts');
    await act(async () => { simulateBrowserEvent(window, new Event('od-jobs-v1-ready')); });
    expect(container.querySelector('iframe')).toBe(isolated);
  } finally {
    await act(async () => root.unmount());
  }
});
