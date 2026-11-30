import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  buildBrowserUseRunState,
  collectBrowserUseDiscoveryFacts,
  isBrowserUseRequested,
  renderBrowserUseUnavailablePrompt,
} from '../src/browser/index.js';

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'browser-use-diagnostics-test-'));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe('browser use diagnostics', () => {
  it('detects Browser Use prompts from the OpenDesign Browser menu', () => {
    expect(isBrowserUseRequested('hello')).toBe(false);
    expect(isBrowserUseRequested('@agent-browser\n\nBrowser tab context:')).toBe(true);
    expect(isBrowserUseRequested('Use the selected OpenDesign Browser tab as the bound target.')).toBe(true);
  });

  it('returns a missing-registry snapshot without reading socket contents', () => {
    const facts = collectBrowserUseDiscoveryFacts({
      registryPath: join(tempDir, 'missing'),
      now: 1_000,
    });

    expect(facts).toMatchObject({
      registryExists: false,
      socketCount: 0,
      candidateCount: 0,
      staleCount: 0,
      currentSessionIdPresent: null,
      probeFailureCategory: 'registry-missing',
    });
  });

  it('counts socket candidates and stale entries from the registry directory', async () => {
    const fresh = join(tempDir, 'fresh-session.sock');
    const stale = join(tempDir, 'old-session.sock');
    await writeFile(fresh, '', 'utf8');
    await writeFile(stale, '', 'utf8');
    await writeFile(join(tempDir, 'note.txt'), 'not a socket', 'utf8');
    await utimes(fresh, new Date(10_000), new Date(10_000));
    await utimes(stale, new Date(1_000), new Date(1_000));

    const facts = collectBrowserUseDiscoveryFacts({
      registryPath: tempDir,
      now: 11_000,
      currentSessionId: 'fresh-session',
      staleThresholdMs: 5_000,
    });

    expect(facts).toMatchObject({
      registryExists: true,
      socketCount: 2,
      candidateCount: 2,
      staleCount: 1,
      currentSessionIdPresent: true,
      probeFailureCategory: 'not-probed',
      newestSocketAgeMs: 1_000,
      staleThresholdMs: 5_000,
    });
  });

  it.each(['codex', 'opencode', 'byok-opencode', 'amr', 'mimo', 'future-agent']) (
    'builds the same browser availability state for %s', (agentId) => {
      const state = buildBrowserUseRunState({
        requested: true,
        agentId,
        diagnostics: collectBrowserUseDiscoveryFacts({
          registryPath: join(tempDir, 'missing'),
        }),
      });

      expect(state).toMatchObject({
        requested: true,
        available: false,
        reason: 'no-matching-browser-backend',
      });
    },
  );

  it('does not create browser state when no request or runtime identity is supplied', () => {
    const diagnostics = collectBrowserUseDiscoveryFacts({
      registryPath: join(tempDir, 'missing'),
    });
    expect(buildBrowserUseRunState({ requested: false, agentId: 'opencode', diagnostics })).toBeNull();
    expect(buildBrowserUseRunState({ requested: true, agentId: null, diagnostics })).toBeNull();
    expect(buildBrowserUseRunState({ requested: true, agentId: '  ', diagnostics })).toBeNull();
  });

  it('renders a prompt guard that blocks raw Chrome fallback', () => {
    const state = buildBrowserUseRunState({
      requested: true,
      agentId: 'codex',
      diagnostics: collectBrowserUseDiscoveryFacts({
        registryPath: join(tempDir, 'missing'),
      }),
    });

    const prompt = renderBrowserUseUnavailablePrompt(state);

    expect(prompt).toContain('no-matching-browser-backend');
    expect(prompt).toContain('Do not use raw Google Chrome headless');
  });
});
