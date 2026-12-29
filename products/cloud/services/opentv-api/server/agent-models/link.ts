import { createLinkCatalog, isLinkTextOutputModel, parseUpstreamAvailability } from '../providers/link.ts';
import { getAgentLinkProfile } from '../providers/opendesign.ts';
import { SwitchError } from './error.ts';
import type { AgentId } from './types.ts';

const recommended: Record<AgentId, string> = {
  codex: 'gpt-5.4',
  claude: 'claude-sonnet-4-6',
  antigravity: 'gemini-3.1-pro-preview',
  opencode: 'gpt-5.4',
  hermes: 'gpt-5.4',
};

export function createLink(profile = getAgentLinkProfile) {
  const fetchCatalog = createLinkCatalog();
  async function loadCatalog(signal?: AbortSignal) {
    const account = await profile();
    if (!account) throw new SwitchError('not_signed_in');
    const apiKey = account.runtimeKey;
    if (!apiKey) throw new SwitchError('key_missing');
    try {
      const workspaceId = 'workspaceId' in account && typeof account.workspaceId === 'string'
        ? account.workspaceId
        : undefined;
      const catalog = await fetchCatalog(account.linkBaseUrl, apiKey, { signal, workspaceId });
      return { ...catalog, apiKey };
    } catch {
      signal?.throwIfAborted();
      throw new SwitchError('link_failed');
    }
  }
  return {
    profile,
    loadCatalog,
    async load(agent: AgentId) {
      const { linkBaseUrl, apiKey, data } = await loadCatalog();
      const models = data
        .filter(
          (item) =>
            isLinkTextOutputModel(item) &&
            parseUpstreamAvailability(item as unknown as Record<string, unknown>).available,
        )
        .map(({ id, name }) => ({
          id, name: name || id, recommended: recommended[agent] === id,
        }));
      return { linkBaseUrl, apiKey, models };
    },
  };
}
