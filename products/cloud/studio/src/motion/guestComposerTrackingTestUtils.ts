import { onTestFinished, vi } from 'vitest';
import { buildBrowserTrackingRuntimeConfig, CREATOR_TRACERT_SPM_A } from '../../../shared/tracking-runtime-config';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests, type V2ClientPacket } from './trackingV2';

/** Capture the serialized guest events after client validation, normalization and deduplication. */
export function captureGuestEvents() {
  const endpoint = '/test/guest-composer-events';
  const packets: V2ClientPacket[] = [];
  const transport = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (url === '/auth/embedded/begin' || String(url).endsWith('/auth/providers')) {
      return Response.json({ providers: ['github'], turnstile: { enabled: false } });
    }
    if (url !== endpoint) return Response.json({ state: 'signed-out' });
    const { events } = JSON.parse(String(init?.body)) as { events: V2ClientPacket[] };
    packets.push(...events);
    return Response.json({ accepted: true, acceptedCount: events.length });
  });
  onTestFinished(() => {
    resetTrackingV2ForTests();
    transport.mockRestore();
  });
  configureTrackingV2(buildBrowserTrackingRuntimeConfig({
    protocol: 'v2', env: 'test', surface: 'cloud_web', appVersion: '2.0.0', appCommit: '1234567',
    posthogEnabled: false, allowlistEnabled: true,
    tracert: { spmA: CREATOR_TRACERT_SPM_A, environment: 'test' },
  }), { endpoint });
  return async () => {
    await flushTrackingV2();
    return packets;
  };
}

export function captureGuestComposerEvents() {
  const events = captureGuestEvents();
  return async (includeGate = false) => {
    const packets = await events();
    return packets.filter(packet => packet.properties.area === 'composer' || (includeGate && packet.properties.area === 'entitlement_gate'));
  };
}
