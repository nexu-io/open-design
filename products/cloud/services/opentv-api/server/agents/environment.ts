import { turnEnvironment } from '../local-auth.ts';

// Keep the user's shell and provider settings. Desktop runtime switches and
// turn-scoped URLs must only reach children when explicitly requested.
export function buildExternalAgentEnv(base: NodeJS.ProcessEnv = process.env, mcpUrl?: string,
  runtime?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...base };
  for (const key of Object.keys(env)) {
    if (/^(ELECTRON_|OPENTV_(?!DSH_PROFILE$|DSH_PATCH$))/i.test(key) ||
        (base.OPENTV_DESKTOP_APP === '1' && /^(HOST|PORT|AMR_HOME)$/i.test(key))) delete env[key];
  }
  if (mcpUrl) env.OPENTV_MCP_URL = mcpUrl;
  return Object.assign(env, runtime, turnEnvironment(mcpUrl));
}
