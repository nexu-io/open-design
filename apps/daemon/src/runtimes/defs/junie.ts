import { detectAcpModels, DEFAULT_MODEL_OPTION } from './shared.js';
import type { RuntimeAgentDef } from '../types.js';

export const junieAgentDef = {
  id: 'junie',
  name: 'Junie',
  bin: 'junie',
  versionArgs: ['--version'],
  // Junie CLI speaks ACP over stdio via `--acp=true` and advertises its live
  // model catalog in `session/new` `configOptions` (using ACP grouped select
  // options for default presets and JetBrains AI / BYOK models). Model
  // switching is handled in-session via `session/set_config_option` rather than
  // CLI flags so the ACP value ids stay authoritative.
  fetchModels: async (resolvedBin, env) =>
    detectAcpModels({
      bin: resolvedBin,
      args: ['--acp=true'],
      env,
      timeoutMs: 15_000,
      defaultModelOption: DEFAULT_MODEL_OPTION,
    }),
  fallbackModels: [DEFAULT_MODEL_OPTION],
  buildArgs: () => ['--acp=true'],
  streamFormat: 'acp-json-rpc',
  externalMcpInjection: 'acp-merge',
  installUrl: 'https://junie.jetbrains.com/cli',
  docsUrl: 'https://junie.jetbrains.com/docs/junie-cli-acp.html',
} satisfies RuntimeAgentDef;
