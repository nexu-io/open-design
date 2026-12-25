import { DEFAULT_MODEL_OPTION, execAgentFile, parsePiModels } from './shared.js';
import type { RuntimeAgentDef } from '../types.js';

export const kimchiAgentDef = {
  id: 'kimchi',
  name: 'Kimchi',
  bin: 'kimchi',
  versionArgs: ['--version'],
  // Kimchi inherits pi's RPC transport, model discovery, reasoning levels,
  // and image prompting. RPC avoids the ACP mcpServers rejection issue.
  versionProbeTimeoutMs: 15_000,
  fetchModels: async (resolvedBin, env) => {
    try {
      const { stdout } = await execAgentFile(resolvedBin, ['--list-models'], {
        env,
        timeout: 60_000,
        maxBuffer: 8 * 1024 * 1024,
      });
      const parsed = parsePiModels(stdout);
      if (!parsed || parsed.length === 0) return null;
      return parsed;
    } catch {
      return null;
    }
  },
  fallbackModels: [
    DEFAULT_MODEL_OPTION,
    { id: 'kimi-k3.1-pro', label: 'kimi-k3.1-pro' },
    { id: 'minimax-m3.1-flash', label: 'minimax-m3.1-flash' },
    { id: 'deepseek-v4.1-flash-1214', label: 'deepseek-v4.1-flash-1214' },
  ],
  reasoningOptions: [
    { id: 'default', label: 'Default' },
    { id: 'off', label: 'Off' },
    { id: 'minimal', label: 'Minimal' },
    { id: 'low', label: 'Low' },
    { id: 'medium', label: 'Medium' },
    { id: 'high', label: 'High' },
    { id: 'xhigh', label: 'XHigh' },
  ],
  buildArgs: (_prompt, _imagePaths, _extraAllowedDirs = [], options = {}) => {
    const args = ['--mode', 'rpc'];
    if (options.model && options.model !== 'default') {
      args.push('--model', options.model);
    }
    if (options.reasoning && options.reasoning !== 'default') {
      args.push('--thinking', options.reasoning);
    }
    // Resource paths are supplied in the composed RPC prompt. Current Kimchi
    // does not expose a directory-authorization flag for this adapter path.
    return args;
  },
  promptViaStdin: true,
  streamFormat: 'pi-rpc',
  supportsImagePaths: true,
  installUrl: 'https://kimchi.dev',
  docsUrl: 'https://docs.kimchi.dev',
} satisfies RuntimeAgentDef;
