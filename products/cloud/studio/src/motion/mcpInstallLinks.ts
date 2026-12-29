import { DEFAULT_MCP_SERVER_NAME } from '../../../shared/desktop-builtin-rules';
import { GITHUB_REPOSITORY } from './githubRepository';
import type { IntegrationInfo } from '../../../shared/integration';

export const DSH_PLUGIN_URL = `${GITHUB_REPOSITORY}/tree/main/integrations/dsh`;

export function buildCursorDeeplink(info: IntegrationInfo | null): string | null {
  if (!info || info.transport.type !== 'stdio' || info.deployment?.type === 'docker') return null;
  const payload = {
    command: info.transport.command,
    args: info.transport.args,
    env: info.transport.env,
  };
  try {
    const json = JSON.stringify(payload);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    return `cursor://anysphere.cursor-deeplink/mcp/install?name=${DEFAULT_MCP_SERVER_NAME}&config=${encodeURIComponent(btoa(binary))}`;
  } catch {
    // fail-open: manual setup is still available when the client cannot encode a deep link.
    return null;
  }
}
