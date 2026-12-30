import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { getPrivateStorageEpoch, subscribePrivateStorageInvalidation } from './swrCache';
import {
  MCP_STATUS_API,
  MCP_TOKENS_API,
  type CreatedMcpToken,
  type McpHttpStatus,
  type McpTokenScope,
} from '../../../shared/mcp-http';
import { Select } from '../components/ui/Select';
import type { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import { RiDeleteBinLine, RiFileCopyLine, RiPlugLine, RiShieldCheckLine, RiTerminalBoxLine } from 'open-design-ui/icons';
import { useOneTimeCredential } from './useOneTimeCredential';
import { useAccountSummary } from './AccountSettings';
import { McpPostCopyUpsellCard } from './monetization/McpPostCopyUpsellCard';

export function AgentMcpTokensCard({
  showToast,
}: {
  showToast: ReturnType<typeof useToast>['showToast'];
}) {
  const { t } = useI18n();
  const { account } = useAccountSummary({ eager: false });
  const [postCopyCount, setPostCopyCount] = useState(0);
  const [status, setStatus] = useState<McpHttpStatus | null>(null);
  const [managementRestricted, setManagementRestricted] = useState(false);
  const [label, setLabel] = useState('');
  const [scope, setScope] = useState<McpTokenScope>('write');
  const [creating, setCreating] = useState(false);
  const [created, setCreated, isCurrent] = useOneTimeCredential<CreatedMcpToken>();
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const epoch = useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateStorageEpoch);
  const loadStatus = useCallback(async () => {
    if (epoch !== getPrivateStorageEpoch()) return;
    try {
      const response = await fetch(MCP_STATUS_API);
      if (epoch !== getPrivateStorageEpoch()) return;
      if (response.status === 403) setManagementRestricted(true);
      if (!response.ok) return;
      const data = (await response.json()) as Partial<McpHttpStatus>;
      if (epoch !== getPrivateStorageEpoch()) return;
      if (data && typeof data.publicEndpoint === 'string' && Array.isArray(data.tokens)) {
        setStatus(data as McpHttpStatus);
        setManagementRestricted(false);
      }
    } catch {
      // Optional status card stays quiet when offline or unmocked.
    }
  }, [epoch]);

  useLayoutEffect(() => {
    setStatus(null);
    setManagementRestricted(false);
    void loadStatus();
  }, [loadStatus]);

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(t('Copied to clipboard'), 'info');
      setPostCopyCount(count => count + 1);
    } catch {
      showToast(t('Could not copy. Select and copy the text manually.'), 'error');
    }
  }

  async function handleCreateToken() {
    setCreating(true);
    try {
      const response = await fetch(MCP_TOKENS_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: label.trim() || 'Remote MCP Client',
          scope,
        }),
      });
      if (!isCurrent()) return;
      if (response.status === 403) setManagementRestricted(true);
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err?.error || 'Could not create MCP token');
      }
      const next = (await response.json()) as CreatedMcpToken;
      if (!isCurrent()) return;
      setCreated(next);
      setLabel('');
      showToast(t('MCP access token ready. Copy it now — it is shown once.'), 'info');
      void loadStatus();
    } catch (error) {
      if (!isCurrent()) return;
      showToast(error instanceof Error ? error.message : t('Could not create MCP token'), 'error');
    } finally {
      setCreating(false);
    }
  }

  async function handleRevokeToken(id: string) {
    setRevokingId(id);
    try {
      const response = await fetch(`${MCP_TOKENS_API}/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (response.status === 403) setManagementRestricted(true);
      if (!response.ok) {
        throw new Error('Could not revoke MCP token');
      }
      if (created?.summary.id === id) {
        setCreated(null);
      }
      showToast(t('MCP access token revoked'), 'info');
      void loadStatus();
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('Could not revoke MCP token'), 'error');
    } finally {
      setRevokingId(null);
    }
  }

  if (managementRestricted) {
    return (
      <section className="om-card om-runtime-card">
        <div className="om-runtime-card-head">
          <h2 className="om-subtitle">{t('Remote MCP Server')}</h2>
        </div>
        <a
          className="om-text-link"
          href="https://github.com/nexu-io/opengame/blob/cloud/main/docs/mcp-phase1-tools.md#provision-tokens-for-an-authenticated-gateway"
          target="_blank"
          rel="noreferrer"
        >
          {t('Connection guide')}
        </a>
      </section>
    );
  }

  const tokens = status?.tokens ?? [];
  const activeTokens = tokens.filter(item => !item.revoked);

  return (
    <section className="om-card om-runtime-card">
      <div className="om-runtime-card-head">
        <div className="om-runtime-row-title">
          <h2 className="om-subtitle">{t('Remote MCP Server')}</h2>
          <span className="om-badge">
            {t(status?.authRequired ? 'Bearer token required' : 'Local & Bearer')}
          </span>
        </div>
        {status?.publicEndpoint && (
          <Button size="sm"
            variant="ghost"
            className="om-button"
            onClick={() => void copyText(status.publicEndpoint)}
          >
            <RiFileCopyLine size={14} />
            {t('Copy MCP URL')}
          </Button>
        )}
      </div>

      {status?.publicEndpoint && (
        <p className="om-muted">
          <code>{status.publicEndpoint}</code> · {t('{count} active sessions', { count: status.activeSessions ?? 0 })}
        </p>
      )}

      <div className="om-runtime-inline-form">
        <Input
          className="om-runtime-label-input"
          prefix={<RiShieldCheckLine size={15} className="text-text-muted" />}
          type="text"
          maxLength={80}
          value={label}
          onChange={event => setLabel(event.target.value)}
          placeholder={t('Client label (e.g. Cloud Agent)')}
          aria-label={t('MCP token label')}
        />
        <Select
          label={t('Scope')}
          value={scope}
          onCommit={value => setScope(value as McpTokenScope)}
          options={[
            { value: 'read', label: t('Read only') },
            { value: 'write', label: t('Read & write') },
            { value: 'admin', label: t('Admin') },
          ]}
        />
        <Button size="sm"
          variant="ghost"
          className="om-button"
          data-primary
          disabled={creating || !status}
          onClick={() => void handleCreateToken()}
        >
          <RiPlugLine size={14} />
          {t(creating ? 'Creating…' : 'Issue MCP token')}
        </Button>
      </div>

      {created && (
        <div className="om-runtime-bundle">
          <div className="om-runtime-card-head">
            <span className="om-muted">{t('Token created ({label})', { label: created.summary.label })}</span>
            <div className="om-runtime-row-actions">
              <Button size="sm"
                variant="ghost"
                className="om-button"
                data-primary
                onClick={() => void copyText(created.configs.streamableHttpJson)}
              >
                <RiFileCopyLine size={14} />
                {t('Copy MCP JSON')}
              </Button>
              <Button size="sm"
                variant="ghost"
                className="om-button"
                onClick={() => void copyText(created.configs.claudeCli)}
              >
                <RiTerminalBoxLine size={14} />
                {t('Copy Claude CLI')}
              </Button>
            </div>
          </div>
          <pre className="om-code-block">{created.configs.streamableHttpJson}</pre>
        </div>
      )}

      <McpPostCopyUpsellCard triggerCount={postCopyCount} account={account} clientKey="pat" compact />

      {activeTokens.length > 0 && (
        <div className="om-runtime-list">
          {activeTokens.map(token => (
            <div key={token.id} className="om-runtime-row">
              <div className="om-runtime-row-lead">
                <span className="om-runtime-row-icon" aria-hidden="true">
                  <RiShieldCheckLine size={15} />
                </span>
                <div className="om-runtime-row-main">
                  <div className="om-runtime-row-title">
                    <strong>{token.label}</strong>
                    <span className="om-badge">{token.scope}</span>
                    <code>{token.prefix}…</code>
                  </div>
                </div>
              </div>
              <div className="om-runtime-row-actions">
                <Button size="sm"
                  variant="ghost"
                  className="om-button"
                  disabled={revokingId === token.id}
                  onClick={() => void handleRevokeToken(token.id)}
                >
                  <RiDeleteBinLine size={14} />
                  {t('Revoke token')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
