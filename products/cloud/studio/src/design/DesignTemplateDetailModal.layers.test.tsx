// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { DesignTemplateDetailModal } from './DesignTemplateDetailModal';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const designCss = readFileSync(`${__dirname}/design.css`, 'utf8');
const mediaDetailCss = readFileSync(`${__dirname}/../../../packages/design-system/studio/media-detail.css`, 'utf8');

it.each([
  ['Design', mediaDetailCss, designCss],
  ['shared media', designCss, mediaDetailCss],
])('keeps template detail above its backdrop when %s CSS loads last', async (_, first, last) => {
  const style = document.createElement('style');
  style.textContent = first + '\n' + last;
  document.head.appendChild(style);
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => {
      root.render(
        <I18nProvider>
          <DesignTemplateDetailModal
            templates={[{
              id: 'sample', title: 'Sample Template', description: '', scenario: 'prototype',
              category: 'prototype', entry: 'index.html', tags: [], previewUrl: 'about:blank', examplePrompt: '',
            }]}
            index={0}
            onNavigate={vi.fn()}
            onClose={vi.fn()}
            onRemix={vi.fn()}
            onUseWithAgent={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    const popup = document.querySelector('.om-design-tpl-detail-popup')!;
    const backdrop = document.querySelector('.om-design-dialog-backdrop')!;
    expect(parseInt(getComputedStyle(popup).zIndex, 10)).toBeGreaterThan(parseInt(getComputedStyle(backdrop).zIndex, 10));
  } finally {
    act(() => root.unmount());
    style.remove();
  }
});
