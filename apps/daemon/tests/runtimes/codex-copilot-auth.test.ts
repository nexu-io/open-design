import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { execFileSyncMock } = vi.hoisted(() => ({ execFileSyncMock: vi.fn() }));
vi.mock('node:child_process', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  execFileSync: execFileSyncMock,
}));

import { spawnEnvForAgent } from '../../src/runtimes/env.js';
import { probeAgentAuthStatus } from '../../src/runtimes/auth.js';

describe('Codex Copilot credentials for GUI launches', () => {
  let codexHome: string;

  function config(baseUrl = 'https://api.githubcopilot.com', envKey = 'GITHUB_TOKEN') {
    writeFileSync(path.join(codexHome, 'config.toml'), [
      'model_provider = "github_copilot"',
      '[model_providers.github_copilot]',
      `base_url = "${baseUrl}"`,
      `env_key = "${envKey}"`,
      'wire_api = "responses"',
    ].join('\n'));
  }

  beforeEach(() => {
    codexHome = mkdtempSync(path.join(tmpdir(), 'od-codex-copilot-'));
    config();
    execFileSyncMock.mockReset();
    execFileSyncMock.mockReturnValue('github-test-token\n');
  });
  afterEach(() => rmSync(codexHome, { recursive: true, force: true }));

  it('recovers the selected Copilot token from gh when a GUI environment lacks it', () => {
    const base = { CODEX_HOME: codexHome, PATH: '/usr/bin' };
    const env = spawnEnvForAgent('codex', base, {}, {});
    expect(env.GITHUB_TOKEN).toBe('github-test-token');
    expect(base).not.toHaveProperty('GITHUB_TOKEN');
    expect(execFileSyncMock).toHaveBeenCalledWith('gh', ['auth', 'token', '--hostname', 'github.com'],
      expect.objectContaining({ timeout: 2000, killSignal: 'SIGKILL', encoding: 'utf8' }));
  });

  it('preserves an explicit token and does not read another account', () => {
    expect(spawnEnvForAgent('codex', { CODEX_HOME: codexHome, GITHUB_TOKEN: 'inherited' }, {}, {}).GITHUB_TOKEN)
      .toBe('inherited');
    expect(spawnEnvForAgent('codex', { CODEX_HOME: codexHome }, { GITHUB_TOKEN: 'configured' }, {}).GITHUB_TOKEN)
      .toBe('configured');
    expect(execFileSyncMock).not.toHaveBeenCalled();
  });

  it('does not borrow host GitHub credentials in sandbox mode or when skipped', () => {
    const sandboxDataDir = mkdtempSync(path.join(tmpdir(), 'od-codex-sandbox-'));
    try {
      const sandboxEnv = spawnEnvForAgent(
        'codex',
        { CODEX_HOME: codexHome, OD_SANDBOX_MODE: '1', OD_DATA_DIR: sandboxDataDir },
        {},
        {},
      );
      expect(sandboxEnv.GITHUB_TOKEN).toBeUndefined();
    } finally {
      rmSync(sandboxDataDir, { recursive: true, force: true });
    }
    const readOnlyEnv = spawnEnvForAgent(
      'codex',
      { CODEX_HOME: codexHome },
      {},
      {},
      { skipExternalAuthLookup: true },
    );
    expect(readOnlyEnv.GITHUB_TOKEN).toBeUndefined();
    expect(execFileSyncMock).not.toHaveBeenCalled();
  });

  it('supports GH_TOKEN as the selected env_key', () => {
    config('https://api.githubcopilot.com', 'GH_TOKEN');
    const env = spawnEnvForAgent('codex', { CODEX_HOME: codexHome }, {}, {});
    expect(env.GH_TOKEN).toBe('github-test-token');
    expect(env.GITHUB_TOKEN).toBeUndefined();
  });

  it.each(['https://custom.example/v1', 'http://api.githubcopilot.com', 'https://api.githubcopilot.com.evil.test'])
    ('does not send GitHub credentials to %s', (baseUrl) => {
      config(baseUrl);
      expect(spawnEnvForAgent('codex', { CODEX_HOME: codexHome }, {}, {}).GITHUB_TOKEN).toBeUndefined();
      expect(execFileSyncMock).not.toHaveBeenCalled();
    });

  it('does not borrow a token from an unselected provider', () => {
    writeFileSync(path.join(codexHome, 'config.toml'), [
      'model_provider = "openai"',
      '[model_providers.github_copilot]',
      'base_url = "https://api.githubcopilot.com"',
      'env_key = "GITHUB_TOKEN"',
    ].join('\n'));
    expect(spawnEnvForAgent('codex', { CODEX_HOME: codexHome }, {}, {}).GITHUB_TOKEN).toBeUndefined();
    expect(execFileSyncMock).not.toHaveBeenCalled();
  });

  it.each(['', 'bad\ntoken'])('ignores empty or malformed gh output (%j)', (output) => {
    execFileSyncMock.mockReturnValue(output);
    expect(spawnEnvForAgent('codex', { CODEX_HOME: codexHome }, {}, {}).GITHUB_TOKEN).toBeUndefined();
  });

  it('leaves auth missing when gh is unavailable or not logged in', () => {
    execFileSyncMock.mockImplementation(() => { throw new Error('gh is not logged in'); });
    expect(spawnEnvForAgent('codex', { CODEX_HOME: codexHome }, {}, {}).GITHUB_TOKEN).toBeUndefined();
  });

  it('rescans credentials after an account change instead of keeping a cached token', () => {
    const base = { CODEX_HOME: codexHome };
    expect(spawnEnvForAgent('codex', base, {}, {}).GITHUB_TOKEN).toBe('github-test-token');
    execFileSyncMock.mockReturnValue('second-account-token');
    expect(spawnEnvForAgent('codex', base, {}, {}).GITHUB_TOKEN).toBe('second-account-token');
    execFileSyncMock.mockImplementation(() => { throw new Error('logged out'); });
    expect(spawnEnvForAgent('codex', base, {}, {}).GITHUB_TOKEN).toBeUndefined();
  });

  it('reports Copilot credentials rather than an unrelated OpenAI login when recovery fails', async () => {
    const result = await probeAgentAuthStatus(
      { id: 'codex', name: 'Codex CLI', authProbe: { args: ['login', 'status'] } },
      '/unused/codex',
      { CODEX_HOME: codexHome, OPENAI_API_KEY: 'unrelated-key' },
    );
    expect(result?.status).toBe('missing');
    expect(result?.message).toContain('GitHub Copilot');
    expect(result?.message).toContain('gh auth login');
    expect(result?.message).toContain('GITHUB_TOKEN');
  });

  it('uses the base classifier for a local Codex profile', async () => {
    const result = await probeAgentAuthStatus(
      { id: 'my-codex', name: 'My Codex', authProbe: { args: ['login', 'status'], classifierAgentId: 'codex' } },
      '/unused/codex',
      { CODEX_HOME: codexHome, GITHUB_TOKEN: 'explicit-token' },
    );
    expect(result).toEqual({ status: 'ok' });
  });
});
