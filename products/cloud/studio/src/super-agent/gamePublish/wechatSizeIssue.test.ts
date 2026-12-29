import { describe, expect, it } from 'vitest';
import { wechatSizeIssue, type WechatProjectSummary } from './wechatClient';

const MB = 1024 * 1024;
const base: WechatProjectSummary = { exists: true, hasGameJs: true, hasGameJson: true, totalBytes: 0, mainPackageLimitBytes: 4 * MB, portReady: false };

describe('wechatSizeIssue', () => {
  it('judges the 4 MB limit on main-package bytes, so subpackaged assets do not block', () => {
    expect(wechatSizeIssue({ ...base, totalBytes: 9 * MB, mainPackageBytes: 2 * MB, totalLimitBytes: 30 * MB })).toBeUndefined();
    expect(wechatSizeIssue({ ...base, totalBytes: 9 * MB, mainPackageBytes: 5 * MB, totalLimitBytes: 30 * MB })).toEqual({ scope: 'main', size: 5 * MB, limit: 4 * MB });
  });
  it('reports the 30 MB total limit separately', () => {
    expect(wechatSizeIssue({ ...base, totalBytes: 31 * MB, mainPackageBytes: 3 * MB, totalLimitBytes: 30 * MB })).toEqual({ scope: 'total', size: 31 * MB, limit: 30 * MB });
  });
  it('falls back to total bytes against 4 MB for older local services', () => {
    expect(wechatSizeIssue({ ...base, totalBytes: 5 * MB })).toEqual({ scope: 'main', size: 5 * MB, limit: 4 * MB });
  });
});

describe('wechatPortComplete', () => {
  const status = (project: Partial<WechatProjectSummary>) => ({ project: { ...base, ...project } }) as any;
  it('needs a verified port and a size estimate within limits, unless the user lets WeChat check the size', async () => {
    const { wechatPortComplete } = await import('./gamePublishStore');
    expect(wechatPortComplete(status({ portReady: true, sizeWarning: null }))).toBe(true);
    expect(wechatPortComplete(status({ portReady: true, sizeWarning: 'over 30 MB' }))).toBe(false);
    expect(wechatPortComplete(status({ portReady: true, sizeWarning: 'over 30 MB' }), true)).toBe(true);
    expect(wechatPortComplete(status({ portReady: false }), true)).toBe(false);
  });
});

describe('diagnoseWechatPortFailure', () => {
  it('names a missing subpackage entry instead of blaming the smoke test', async () => {
    const { diagnoseWechatPortFailure } = await import('./gamePublishStore');
    const failure = diagnoseWechatPortFailure({ project: { ...base, missingSubpackageEntries: ['assets/game.js'] } } as any);
    expect(failure?.reasonKey).toBe('Subpackage entry file missing: {files}.');
    expect(failure?.reasonVars).toEqual({ files: 'assets/game.js' });
  });
});

describe('wechatPortRetryGuidance', () => {
  it('asks for missing subpackage entries even when the size estimate is also over', async () => {
    const { wechatPortRetryGuidance } = await import('./gamePublishStore');
    const guidance = wechatPortRetryGuidance({ ...base, totalBytes: 9 * MB, mainPackageBytes: 5 * MB, totalLimitBytes: 30 * MB, missingSubpackageEntries: ['assets/game.js'] } as any);
    expect(guidance).toHaveLength(2);
    expect(guidance[0]).toContain('wechat-minigame/assets/game.js');
    expect(guidance[1]).toContain('main package limit');
  });
  it('keeps the smoke-test line whenever entry files are complete but the port is not ready', async () => {
    const { wechatPortRetryGuidance } = await import('./gamePublishStore');
    expect(wechatPortRetryGuidance({ ...base, totalBytes: MB, mainPackageBytes: MB } as any)[0]).toContain('smoke test');
    expect(wechatPortRetryGuidance({ ...base, portReady: true, totalBytes: MB } as any)).toEqual([]);
    const both = wechatPortRetryGuidance({ ...base, totalBytes: 5 * MB, mainPackageBytes: 5 * MB } as any);
    expect(both).toHaveLength(2);
    expect(both[0]).toContain('main package limit'); expect(both[1]).toContain('smoke test');
  });
});
