import { readTrackingRuntimeConfigFromDocument } from '../../../shared/tracking-runtime-config';
import type { FeedbackSourceId } from './feedbackCopy';
import {
  getOrCreateV2DeviceId,
  getV2ActivePageContext,
  isTrackingV2Active,
  trackV2ElementClicked,
  trackV2ElementViewed,
} from './trackingV2';
import { studioPathname } from '../utils/publicBase';

export interface FeedbackDraft {
  message: string;
  source: FeedbackSourceId | null;
  sourceDetail: string | null;
  contact: string | null;
}

export type FeedbackSubmissionPayload = FeedbackDraft & {
  requestId: string;
  context: ReturnType<typeof createFeedbackContext>;
};

export function createFeedbackContext(locale: string) {
  const deviceId = isTrackingV2Active() ? getOrCreateV2DeviceId() : null;
  const path = studioPathname();
  return {
    clientType: 'cloud' as const,
    locale,
    regionProfile: locale === 'zh-CN' ? 'cn' : 'global',
    pagePath: path.startsWith('//') || path.length > 2048 ? '/' : path,
    appVersion: readTrackingRuntimeConfigFromDocument()?.appVersion?.slice(0, 128) || null,
    deviceId,
    // Cloud resolves the authenticated account ID. A guest uses the v2 device ID.
    distinctId: deviceId,
  };
}

export function reportFeedback(action: 'open' | 'success' | 'error', trigger: 'pill' | 'icon') {
  try {
    const page = getV2ActivePageContext();
    if (!page) return;
    const { studio, workType, ...route } = page;
    if (action === 'open') {
      trackV2ElementClicked({ ...route, area: trigger === 'pill' ? 'header' : 'sidebar', element: 'feedback' }, { studio, workType });
    } else {
      trackV2ElementViewed({ ...route, area: 'feedback_card', element: `user_feedback_${action}` }, { studio, workType });
    }
  } catch {
    // Analytics must never prevent a submission or turn a valid receipt into a failure.
  }
}

export async function submitFeedback(payload: FeedbackSubmissionPayload, verify: boolean, signal: AbortSignal) {
  const response = await fetch('/motion-api/user-feedback', {
    method: 'POST',
    credentials: 'same-origin',
    referrerPolicy: 'origin',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', ...(verify ? { 'X-Feedback-Verify': '1' } : {}) },
    body: JSON.stringify(payload),
    signal: AbortSignal.any([signal, AbortSignal.timeout(verify ? 140_000 : 18_000)]),
  });
  if (response.status === 428) return 'verify';
  if (response.status === 409) {
    const { code } = await response.json();
    if (code === 'LOCAL_ACCOUNT_UNAVAILABLE' || code === 'ACCOUNT_CHANGED') return 'account';
    if (code === 'CLOUD_ACCOUNT_MISMATCH') return 'mismatch';
  }
  if (!response.ok) throw new Error('Feedback submission failed');
  const receipt = await response.json();
  if (typeof receipt?.feedbackId !== 'string' || !receipt.feedbackId.trim()) {
    throw new Error('Missing feedback receipt');
  }
  return 'submitted';
}
