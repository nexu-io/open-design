import { opencodeByokModelId, openCodeUsesV2ProviderSchema } from '../byok-opencode.js';
import {
  OPENCODE_PERMISSION_CAPABILITY,
  appendOpenCodePermissionBypass,
  appendOpenCodeWorkspaceDir,
  openCodeVersionCapabilities,
} from '../opencode-permissions.js';
import { DEFAULT_MODEL_OPTION } from './shared.js';
import type { RuntimeAgentDef } from '../types.js';

export const byokOpenCodeAgentDef = {
  id: 'byok-opencode',
  name: 'BYOK OpenCode',
  bin: 'opencode-cli',
  fallbackBins: ['opencode'],
  versionArgs: ['--version'],
  ...OPENCODE_PERMISSION_CAPABILITY,
  versionCapabilities: openCodeVersionCapabilities,
  fallbackModels: [DEFAULT_MODEL_OPTION],
  buildArgs: (_prompt, _imagePaths, _extra, options = {}, runtimeContext = {}) => {
    const args = ['run', '--format', 'json'];
    // OpenCode 2.x proxies `run` to the user's background server unless asked
    // for a private one, and that server never sees the run-scoped
    // OPENCODE_CONFIG_CONTENT provider — the run then dies with
    // `provider.no-route`. `--standalone` is v2-only.
    if (openCodeUsesV2ProviderSchema()) {
      args.push('--standalone');
    }
    // OpenCode promotes nested directories to the enclosing Git worktree
    // unless its own directory flag is explicit. Managed OpenDesign
    // projects live under the development repository in local runs, so
    // relying on spawn({ cwd }) alone can make Write/Edit target the repo
    // root instead of the selected project. OpenCode v2 resolves the
    // workspace from the cwd and removed the flag, so this is gated on the
    // probed capability.
    appendOpenCodeWorkspaceDir(args, runtimeContext.cwd, 'byok-opencode');
    appendOpenCodePermissionBypass(args, 'byok-opencode');
    const model = opencodeByokModelId(options.model);
    if (model) args.push('-m', model);
    return args;
  },
  promptViaStdin: true,
  streamFormat: 'json-event-stream',
  eventParser: 'opencode',
  externalMcpInjection: 'opencode-env-content',
  supportsCustomModel: true,
} satisfies RuntimeAgentDef;
