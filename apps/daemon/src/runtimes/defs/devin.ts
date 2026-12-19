import { detectAcpModels, DEFAULT_MODEL_OPTION } from './shared.js';
import type { RuntimeAgentDef } from '../types.js';

export const devinAgentDef = {
    id: 'devin',
    name: 'Devin for Terminal',
    bin: 'devin',
    versionArgs: ['--version'],
    fetchModels: async (resolvedBin, env) =>
      detectAcpModels({
        bin: resolvedBin,
        args: [
          '--permission-mode',
          'dangerous',
          '--respect-workspace-trust',
          'false',
          'acp',
        ],
        env,
        timeoutMs: 15_000,
        defaultModelOption: DEFAULT_MODEL_OPTION,
      }),
    // Fallback aliases from Devin for Terminal docs
    // (https://cli.devin.ai/docs/models): `adaptive` appears in the config example;
    // `opus`, `sonnet`, `swe`, `codex`, `gemini`, and `gpt` are documented
    // as short model-family names / recommended picks.
    fallbackModels: [
      DEFAULT_MODEL_OPTION,
      { id: 'adaptive', label: 'adaptive' },
      { id: 'swe', label: 'swe' },
      { id: 'opus', label: 'opus' },
      { id: 'sonnet', label: 'sonnet' },
      { id: 'codex', label: 'codex' },
      { id: 'gpt', label: 'gpt' },
      { id: 'gemini', label: 'gemini' },
    ],
    buildArgs: (_prompt, _imagePaths, _extra, options = {}) => {
      const args = [
        '--permission-mode',
        'dangerous',
        '--respect-workspace-trust',
        'false',
        'acp',
      ];
      // `--model` is an `acp` subcommand flag accepting the same fuzzy names as
      // the interactive `/model` — including effort variants the ACP catalog
      // does not list (e.g. `swe-2-1-xhigh`). Passing it at spawn time sets the
      // default model for every new session in this process, bypassing the
      // strict catalog validation `session/set_config_option` applies. When the
      // id IS in the catalog the daemon's later set_config_option succeeds
      // anyway; when it is not, that call fails recoverably (-32602) and the
      // session simply keeps this spawn-time default.
      if (options.model && options.model !== 'default') {
        args.push('--model', options.model);
      }
      return args;
    },
    streamFormat: 'acp-json-rpc',
    externalMcpInjection: 'acp-merge',
} satisfies RuntimeAgentDef;
