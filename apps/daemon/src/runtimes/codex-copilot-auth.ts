import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter } from 'node:path';

import { extractCodexProviderAuthConfig, resolveCodexConfigPath } from '../codex-config-normalize.js';
import { userToolchainBinDirs } from './executables.js';

/** Only the selected HTTPS Copilot provider may borrow GitHub CLI credentials. */
export function codexCopilotEnvKey(env: NodeJS.ProcessEnv): string | null {
  try {
    const config = extractCodexProviderAuthConfig(readFileSync(resolveCodexConfigPath(env), 'utf8'));
    if (!config?.baseUrl || !['GITHUB_TOKEN', 'GH_TOKEN'].includes(config.envKey ?? '')) return null;
    const url = new URL(config.baseUrl);
    return url.protocol === 'https:' && url.hostname === 'api.githubcopilot.com' && !url.port
      ? config.envKey
      : null;
  } catch {
    return null;
  }
}

/**
 * GUI launches do not inherit shell exports. Use gh's existing login for
 * Copilot without executing shell startup files, replacing explicit tokens,
 * changing Codex config, or persisting credentials in OpenDesign.
 * Apply to each launch so rescans observe login/logout and account changes.
 */
export function applyCodexCopilotAuth(env: NodeJS.ProcessEnv): void {
  const key = codexCopilotEnvKey(env);
  if (!key || env[key]?.trim()) return;
  try {
    const token = execFileSync('gh', ['auth', 'token', '--hostname', 'github.com'], {
      env: {
        ...env,
        HOME: env.HOME?.trim() || homedir(),
        PATH: [...new Set([...(env.PATH ?? '').split(delimiter), ...userToolchainBinDirs()])]
          .filter(Boolean).join(delimiter),
      },
      encoding: 'utf8',
      cwd: tmpdir(),
      timeout: 2000,
      killSignal: 'SIGKILL',
      maxBuffer: 16 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (token && !/\s/.test(token)) env[key] = token;
  } catch {
    // A missing gh login must remain an auth failure; never expose its output.
  }
}

export function codexCopilotAuthGuidance(envKey: string): string {
  return `Codex is configured to use GitHub Copilot, but ${envKey} is missing from the OpenDesign process environment. Sign in to GitHub CLI with \`gh auth login --hostname github.com\`, then rescan, or launch OpenDesign with ${envKey} set. \`codex login\` does not configure this provider.`;
}
