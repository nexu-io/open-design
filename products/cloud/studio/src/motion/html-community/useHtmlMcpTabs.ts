import { useEffect, useMemo, useState } from 'react';
import type { IntegrationInfo } from '../../../../shared/integration';
import type { McpHttpStatus } from '../../../../shared/mcp-http';
import { ensureActiveLocaleNamespaces, useI18n } from '../../i18n/I18n';
import { buildHtmlCommunityMcpSnippets, type HtmlMcpTabId } from './htmlCommunityMcp';

export function useHtmlMcpTabs(info: IntegrationInfo | null, status: McpHttpStatus | null, open: boolean) {
  const { t } = useI18n();
  const [selection, select] = useState<HtmlMcpTabId | null>(null);
  useEffect(() => {
    if (!open) {
      select(null);
      return;
    }
    void ensureActiveLocaleNamespaces(['mcp']).catch(error => console.warn('Failed to load MCP translations', error));
  }, [open]);

  const snippets = useMemo(() => buildHtmlCommunityMcpSnippets(info, status, t), [info, status, t]);
  // Follow late discovery until the user picks a tab.
  const active = selection && snippets[selection] ? selection : snippets.prompt ? 'prompt' : 'remote';
  return { snippets, active, select };
}
