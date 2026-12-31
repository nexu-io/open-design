import { useEffect, useMemo, useState } from 'react';
import type { IntegrationInfo } from '../../../../shared/integration';
import type { McpHttpStatus } from '../../../../shared/mcp-http';
import { ensureActiveLocaleNamespaces, useI18n } from '../../i18n/I18n';
import { copyTextToClipboard } from '../../utils/clipboard';
import { buildHtmlCommunityMcpSnippets, type HtmlMcpTabId } from './htmlCommunityMcp';

type CopyTarget = 'endpoint' | 'snippet';

export function useHtmlMcpTabs(info: IntegrationInfo | null, status: McpHttpStatus | null, open: boolean) {
  const { t } = useI18n();
  const [selection, setSelection] = useState<HtmlMcpTabId | null>(null);
  const [copied, setCopied] = useState<{ target: CopyTarget; value: string } | null>(null);
  useEffect(() => {
    if (!open) {
      setSelection(null);
      setCopied(null);
      return;
    }
    void ensureActiveLocaleNamespaces(['mcp']).catch(error => console.warn('Failed to load MCP translations', error));
  }, [open]);

  const snippets = useMemo(() => buildHtmlCommunityMcpSnippets(info, status, t), [info, status, t]);
  // Follow late discovery until the user picks a tab.
  const active = selection && snippets[selection] ? selection : snippets.prompt ? 'prompt' : 'remote';
  const valueFor = (target: CopyTarget) => target === 'endpoint' ? snippets.endpoint : snippets[active];
  const copiedTarget = copied && copied.value === valueFor(copied.target) ? copied.target : null;

  const select = (tab: HtmlMcpTabId) => {
    setSelection(tab);
    setCopied(null);
  };

  const copyValue = async (target: CopyTarget) => {
    const next = { target, value: valueFor(target) };
    if (!await copyTextToClipboard(next.value)) return;
    setCopied(next);
    setTimeout(() => setCopied(prev => (prev === next ? null : prev)), 2000);
  };

  return { snippets, active, select, copiedTarget, copyValue };
}
