import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildSystemBrowserLaunchArgs, createBrowserSessionService } from '../src/browser-sessions.js';
import { SLIM_CORE_CHARTER } from '../src/prompts/core-slim.js';
import { OFFICIAL_DESIGNER_PROMPT } from '../src/prompts/official-system.js';

const repoRoot = path.resolve(import.meta.dirname, '../../..');

describe('system browser mock-keychain contract', () => {
  it('passes --use-mock-keychain when daemon spawns headless Chromium/Edge', () => {
    const args = buildSystemBrowserLaunchArgs('/tmp/od-browser-session-test');
    expect(args).toContain('--headless=new');
    expect(args).toContain('--user-data-dir=/tmp/od-browser-session-test');
    expect(args).toContain('--use-mock-keychain');
  });

  it('instructs all local-shell prompt paths to pass --use-mock-keychain on macOS CLI browser launches', () => {
    const odNextOrchestration = readFileSync(
      path.join(repoRoot, 'plugins/_official/scenarios/od-next-strategy/assets/general-orchestration.md'),
      'utf8',
    );
    expect(SLIM_CORE_CHARTER).toContain('--use-mock-keychain');
    expect(OFFICIAL_DESIGNER_PROMPT).toContain('--use-mock-keychain');
    expect(odNextOrchestration).toContain('--use-mock-keychain');
  });
});


describe('project browser inspection queue', () => {
  it('delivers a request to the matching project and tab and resolves the waiting MCP caller', async () => {
    const service = createBrowserSessionService();
    const resultPromise = service.requestInspection({
      projectId: 'project-a',
      tabId: '__browser__:1',
      action: 'inspect',
      selector: 'main h1',
      maxElements: 10,
      maxDepth: 4,
    });

    expect(service.takeInspection('project-b', '__browser__:1')).toBeNull();
    const request = service.takeInspection('project-a', '__browser__:1');
    expect(request).toMatchObject({
      projectId: 'project-a',
      tabId: '__browser__:1',
      action: 'inspect',
      selector: 'main h1',
      maxElements: 10,
    });
    expect(service.takeInspection('project-a', '__browser__:1')).toBeNull();

    expect(service.completeInspection('project-b', '__browser__:1', request!.id, { error: 'wrong project' })).toBe(false);
    expect(service.completeInspection('project-a', '__browser__:2', request!.id, { error: 'wrong tab' })).toBe(false);
    expect(service.completeInspection('project-a', '__browser__:1', request!.id, { title: 'Example', count: 1 })).toBe(true);
    await expect(resultPromise).resolves.toEqual({ title: 'Example', count: 1 });
  });

  it('expires an inspection request when no Browser tab claims it', async () => {
    const service = createBrowserSessionService();
    const resultPromise = service.requestInspection({
      projectId: 'project-timeout',
      tabId: '__browser__:1',
      action: 'snapshot',
      maxElements: 1,
      maxDepth: 2,
    }, 5);
    await expect(resultPromise).rejects.toThrow('Browser inspection timed out');
    expect(service.takeInspection('project-timeout', '__browser__:1')).toBeNull();
  });
});
