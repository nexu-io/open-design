import { opencodeByokModelId } from '../byok-opencode.js';
import {
  OPENCODE_SKIP_PERMISSIONS_FLAG,
  OPENCODE_WORKSPACE_DIR_FLAG,
  appendOpenCodePermissionBypass,
  appendOpenCodeWorkspaceDir,
  resolveOpenCodeCapabilities,
} from '../opencode-permissions.js';
import { DEFAULT_MODEL_OPTION } from './shared.js';
import type { RuntimeAgentDef } from '../types.js';

// BYOK only sends permission bypass and workspace pinning; it never consumes
// `--pure` or `--variant`, so do not probe or advertise those keys here.
const BYOK_OPENCODE_CAPABILITY = {
  helpArgs: ['run', '--help'],
  capabilityFlags: {
    [OPENCODE_SKIP_PERMISSIONS_FLAG]: 'skipPermissions',
    [OPENCODE_WORKSPACE_DIR_FLAG]: 'workspaceDir',
  },
} satisfies Pick<RuntimeAgentDef, 'helpArgs' | 'capabilityFlags'>;

export const byokOpenCodeAgentDef = {
  id: 'byok-opencode',
  name: 'BYOK OpenCode',
  bin: 'opencode-cli',
  fallbackBins: ['opencode'],
  versionArgs: ['--version'],
  ...BYOK_OPENCODE_CAPABILITY,
  fallbackModels: [DEFAULT_MODEL_OPTION],
  buildArgs: (_prompt, _imagePaths, _extra, options = {}, runtimeContext = {}) => {
    const args = ['run', '--format', 'json'];
    const capabilities = resolveOpenCodeCapabilities(runtimeContext, 'byok-opencode');
    if (typeof runtimeContext.cwd === 'string' && runtimeContext.cwd.length > 0) {
      // OpenCode promotes nested directories to the enclosing Git worktree
      // unless its own directory flag is explicit. Managed OpenDesign
      // projects live under the development repository in local runs, so
      // relying on spawn({ cwd }) alone can make Write/Edit target the repo
      // root instead of the selected project.
      appendOpenCodeWorkspaceDir(args, runtimeContext.cwd, capabilities);
    }
    appendOpenCodePermissionBypass(args, capabilities);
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
