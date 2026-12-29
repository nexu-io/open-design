import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, vi } from 'vitest';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { safeSessionStorage } from '../utils/safeStorage';
import { LandingHarness } from './landingHandoff.testHarness';
import { landingCommit, type LandingEntry } from './optimisticHandoff';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  cloud: true,
  notice: vi.fn(),
  currentHref: 'https://open-design.ai/studio/agent?home_handoff=h-model-1&auto_send=1&prompt=fallback+prompt',
  replaceGameUrl: vi.fn((next: string) => {
    mocks.currentHref = new URL(next, 'https://open-design.ai').href;
  }),
  holdSuperAgentHandoff: vi.fn(),
  uploadSuperAgentFile: vi.fn(),
  readLandingHomeHandoff: vi.fn(),
  claimLandingHomeHandoff: vi.fn(),
  deleteLandingHomeHandoff: vi.fn(),
  readHostedAccountSummary: vi.fn(),
}));

vi.mock('../gameHostBoundary/chrome', () => ({
  currentGameUrl: () => new URL(mocks.currentHref),
  replaceGameUrl: (next: string) => mocks.replaceGameUrl(next),
}));
vi.mock('../motion/superAgentHandoff', () => ({
  holdSuperAgentHandoff: (payload: SuperAgentHandoffPayload) => mocks.holdSuperAgentHandoff(payload),
}));
vi.mock('../motion/AccountSettings', () => ({
  readHostedAccountSummary: (...args: unknown[]) => mocks.readHostedAccountSummary(...args),
}));
vi.mock('../utils/cloudRuntime', () => ({
  getCachedCloudDisklessMode: () => mocks.cloud,
}));
vi.mock('./superAgentClient', () => ({
  uploadSuperAgentFile: (file: File) => mocks.uploadSuperAgentFile(file),
}));
vi.mock('./landingHomeHandoff', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./landingHomeHandoff')>();
  return {
    ...actual,
    readLandingHomeHandoff: (...args: unknown[]) => mocks.readLandingHomeHandoff(...args),
    claimLandingHomeHandoff: (...args: unknown[]) => mocks.claimLandingHomeHandoff(...args),
    deleteLandingHomeHandoff: (id: string) => mocks.deleteLandingHomeHandoff(id),
  };
});

export { mocks };

export function HandoffHarness(props: Omit<Parameters<typeof LandingHarness>[0], 'onNotice'>) {
  return <LandingHarness {...props} onNotice={mocks.notice} />;
}

let container: HTMLDivElement;
export let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.clearAllMocks();
  mocks.holdSuperAgentHandoff.mockImplementation((entry: LandingEntry) => {
    if (!entry.autoSend) entry[landingCommit]?.(false);
  });
  safeSessionStorage()?.clear();
  mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-model-1&auto_send=1&prompt=fallback+prompt';
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  mocks.cloud = true;
});
