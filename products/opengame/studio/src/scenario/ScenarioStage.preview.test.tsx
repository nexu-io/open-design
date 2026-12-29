// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { designRoutes } from '../../../shared/design-project';
import { findScenario } from '../../../shared/scenarios';
import { I18nProvider } from '../i18n/I18n';
import { ScenarioStage } from './ScenarioStage';

it('uses the design preview route and sandbox for a versioned page', () => {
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
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
});
