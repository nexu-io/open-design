import { vi } from 'vitest';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config';
import { configureTrackingV2, flushTrackingV2, syncV2ActivePageContext, type V2ClientPacket } from '../motion/trackingV2';
import { readWorkspacePage } from '../motion/workspacePageRouting';
import { resolveV2PageArrival } from '../router/routeRegistry';

export function captureDesignClicks(pathname: string, search = '') {
  const events: V2ClientPacket[] = [];
  vi.stubGlobal('fetch', async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    events.push(...(body.events ?? []));
    return Response.json({ ok: true });
  });
  configureTrackingV2(buildBrowserTrackingRuntimeConfig({
    protocol: 'v2', posthogEnabled: true, env: 'test', appVersion: '0.1.0', appCommit: 'abcdef1',
  }));
  const arrival = resolveV2PageArrival(readWorkspacePage(search, '', pathname), {
    pathname, templatesPage: false, standaloneMcp: false,
  });
  syncV2ActivePageContext(arrival);
  return async () => {
    await flushTrackingV2();
    return events.filter(event => event.event_name === 'element_clicked');
  };
}
