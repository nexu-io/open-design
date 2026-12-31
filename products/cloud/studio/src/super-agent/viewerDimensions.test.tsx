import { expect, it } from 'vitest';
import { clampSuperAgentViewerWidth, stackedArtifactViewerHeight } from './SuperAgentWorkspace';

// @vitest-environment happy-dom
it('lets the cloud Motion editor use the space left by a 320px chat on both compact and wide desktops', () => {
  expect(clampSuperAgentViewerWidth(10_000, 1176, 0, true)).toBe(855);
  expect(clampSuperAgentViewerWidth(10_000, 1920, 248, true)).toBe(1351);
  expect(clampSuperAgentViewerWidth(10_000, 1920, 0, true)).toBe(1599);
  expect(clampSuperAgentViewerWidth(1575, 1920, 0, true)).toBe(1575);
  expect(clampSuperAgentViewerWidth(10_000, 1920, 0)).toBe(1519);
});
