// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import { I18nProvider } from '../i18n/I18n';
import { resetMotionTrackingIdentity, syncMotionTrackingIdentity } from '../motion/trackingIdentity';
import {
  clearV2ActivePageContext,
  configureTrackingV2,
  flushTrackingV2,
  resetTrackingV2ForTests,
  syncV2ActivePageContext,
} from '../motion/trackingV2';
import { DesignTemplateDetailModal } from './DesignTemplateDetailModal';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('DesignTemplateDetailModal Tracking v2 attribution', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    clearV2ActivePageContext();
    resetTrackingV2ForTests();
    resetMotionTrackingIdentity();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('emits template_id, inherits active page context, and distinguishes close/Escape/backdrop dismissals', async () => {
    const sent: Array<{ event_name: string; studio: string; work_type: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { events?: typeof sent };
        sent.push(...(body.events ?? []));
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      }),
    );

    configureTrackingV2(
      buildBrowserTrackingRuntimeConfig({
        protocol: 'v2',
        posthogEnabled: true,
        env: 'test',
        appVersion: '0.1.0',
        appCommit: 'abcdef1',
      }),
      { endpoint: '/tracking-test' },
    );
    syncMotionTrackingIdentity({ signedIn: true, accountId: 'acct-1' });
    syncV2ActivePageContext({
      page: 'home',
      scene: 'composer',
      studio: 'super_agent',
      workType: 'none',
    });

    const template = {
      id: 'tpl-saas-proto',
      title: 'SaaS Prototype',
      description: 'Interactive demo',
      scenario: 'prototype' as const,
      category: 'prototype',
      entry: 'index.html',
      tags: [],
      previewUrl: '/preview/tpl-saas-proto/index.html',
      examplePrompt: '',
    };

    const renderModal = async (onClose: () => void) => {
      await act(async () => {
        root.render(
          <I18nProvider>
            <DesignTemplateDetailModal
              templates={[template]}
              index={0}
              onNavigate={vi.fn()}
              onClose={onClose}
              onRemix={vi.fn()}
              onUseWithAgent={vi.fn()}
            />
          </I18nProvider>,
        );
      });
    };

    // 1. Close button emits template_id (never work_id) and dismiss=close_button once.
    const onCloseBtn = vi.fn();
    await renderModal(onCloseBtn);
    const closeBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    expect(closeBtn).toBeTruthy();
    await act(async () => {
      closeBtn.click();
    });
    expect(onCloseBtn).toHaveBeenCalledTimes(1);

    // 2. Escape key dismissal attributes escape_key rather than backdrop.
    await act(async () => { root.render(<I18nProvider><div /></I18nProvider>); });
    const onCloseEsc = vi.fn();
    await renderModal(onCloseEsc);
    const popup = document.querySelector<HTMLElement>('.om-design-tpl-detail-popup')!;
    expect(popup).toBeTruthy();
    await act(async () => {
      popup.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onCloseEsc).toHaveBeenCalledTimes(1);

    // 3. Backdrop press attributes backdrop.
    await act(async () => { root.render(<I18nProvider><div /></I18nProvider>); });
    const onCloseBackdrop = vi.fn();
    await renderModal(onCloseBackdrop);
    const backdrop = document.querySelector<HTMLElement>('[data-slot="modal-backdrop"]')!;
    expect(backdrop).toBeTruthy();
    await act(async () => {
      backdrop.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      backdrop.click();
    });
    expect(onCloseBackdrop).toHaveBeenCalledTimes(1);

    await flushTrackingV2();
    const views = sent.filter(e => e.event_name === 'element_viewed' && e.properties.area === 'template_detail');
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({
      studio: 'super_agent',
      work_type: 'prototype',
      properties: {
        page: 'home',
        scene: 'composer',
        area: 'template_detail',
        element: 'detail',
        template_id: 'tpl-saas-proto',
      },
    });
    expect(views[0]!.properties).not.toHaveProperty('work_id');

    const dismissals = sent.filter(
      e => e.event_name === 'element_clicked' && e.properties.area === 'template_detail' && e.properties.element === 'dismiss',
    );
    expect(dismissals.map(e => e.properties.option_value)).toEqual(['close_button', 'escape_key', 'backdrop']);
    for (const ev of dismissals) {
      expect(ev.studio).toBe('super_agent');
      expect(ev.work_type).toBe('prototype');
      expect(ev.properties).toMatchObject({
        page: 'home',
        scene: 'composer',
        template_id: 'tpl-saas-proto',
      });
      expect(ev.properties).not.toHaveProperty('work_id');
    }
  });
});
