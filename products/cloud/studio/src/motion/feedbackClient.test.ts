// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config';
import { createFeedbackContext, reportFeedback } from './feedbackClient';
import * as tracking from './trackingV2';

afterEach(() => {
  vi.restoreAllMocks();
  tracking.resetTrackingV2ForTests();
});

it('uses the existing device identifier only while v2 analytics are enabled', () => {
  tracking.configureTrackingV2(buildBrowserTrackingRuntimeConfig({
    posthogEnabled: true, protocol: 'v2', env: 'test', surface: 'cloud_web',
  }));
  const id = tracking.getOrCreateV2DeviceId();
  expect(createFeedbackContext('en')).toMatchObject({
    clientType: 'cloud', regionProfile: 'global', deviceId: id, distinctId: id,
  });
  tracking.setTrackingV2Enabled(false);
  expect(createFeedbackContext('zh-CN')).toMatchObject({
    regionProfile: 'cn', deviceId: null, distinctId: null,
  });
});

it('emits only navigation context and the feedback action, and isolates tracking failures', () => {
  const page = { page: 'explore', studio: 'game', workType: 'game' } as const;
  vi.spyOn(tracking, 'getV2ActivePageContext').mockReturnValue(page);
  const clicked = vi.spyOn(tracking, 'trackV2ElementClicked').mockReturnValue('queued');
  const viewed = vi.spyOn(tracking, 'trackV2ElementViewed').mockReturnValue('queued');
  reportFeedback('open', 'icon');
  reportFeedback('success', 'icon');
  reportFeedback('error', 'icon');
  expect(clicked.mock.calls[0][0]).toEqual({ page: 'explore', area: 'sidebar', element: 'feedback' });
  expect(viewed.mock.calls.map(([props]) => props)).toEqual([
    { page: 'explore', area: 'feedback_card', element: 'user_feedback_success' },
    { page: 'explore', area: 'feedback_card', element: 'user_feedback_error' },
  ]);
  viewed.mockImplementation(() => { throw new Error('unavailable'); });
  expect(() => reportFeedback('success', 'pill')).not.toThrow();
});
