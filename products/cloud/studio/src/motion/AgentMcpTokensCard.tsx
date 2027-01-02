import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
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
import { getPrivateStorageEpoch, subscribePrivateStorageInvalidation } from './swrCache';
import { usePendingAction } from './usePendingAction';
import { SettingsError } from './settingsPrimitives';
import { copyTextToClipboard } from '../utils/clipboard';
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
  const { pending, run } = usePendingAction();
  const copy = usePendingAction();
  const [failed, setFailed] = useState(false);
  const latestRead = useRef(0);
  const creating = pending === 'create';
  const copyDisabled = copy.pending !== null || pending?.startsWith('revoke:');
  const [created, setCreated, isCurrent] = useOneTimeCredential<CreatedMcpToken>();
  const epoch = useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateStorageEpoch);

  async function loadStatus(manual = false) {
    if (epoch !== getPrivateStorageEpoch()) return;
    const request = ++latestRead.current;
    try {
      const response = await fetch(MCP_STATUS_API);
      if (request !== latestRead.current || epoch !== getPrivateStorageEpoch()) return;
      if (response.status === 403) {
        setManagementRestricted(true);
        setCreated(null);
        setFailed(manual);
        if (manual) showToast(t('Could not load settings'), 'error');
        return;
      }
      const data = response.ok ? await response.json() as Partial<McpHttpStatus> : null;
      if (request !== latestRead.current || epoch !== getPrivateStorageEpoch()) return;
      if (!data || typeof data.publicEndpoint !== 'string' || !Array.isArray(data.tokens)) {
        throw new Error('Invalid MCP status');
      }
      setStatus(data as McpHttpStatus);
      setManagementRestricted(false);
      setFailed(false);
    } catch {
      if (request !== latestRead.current || epoch !== getPrivateStorageEpoch()) return;
      setFailed(true);
      if (manual) showToast(t('Could not load settings'), 'error');
    }
  }

  const refreshStatus = useEffectEvent(() => {
    setStatus(null);
    setFailed(false);
    setManagementRestricted(false);
    void loadStatus();
    return () => { latestRead.current++; };
  });
  useLayoutEffect(() => refreshStatus(), [epoch]);

  async function copyText(text: string) {
    try {
      if (!isCurrent()) return;
      if (!await copyTextToClipboard(text)) throw new Error('Clipboard unavailable');
      if (!isCurrent()) return;
      showToast(t('Copied to clipboard'), 'info');
      setPostCopyCount(count => count + 1);
    } catch {
      if (!isCurrent()) return;
      showToast(t('Could not copy. Select and copy the text manually.'), 'error');
    }
  }

  async function handleCreateToken() {
    try {
      const response = await fetch(MCP_TOKENS_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: label.trim() || 'Remote MCP Client',
          scope,
        }),
      });
      if (!isCurrent() || epoch !== getPrivateStorageEpoch()) return;
      if (response.status === 403) setManagementRestricted(true);
      if (!response.ok) throw new Error();
      const next = (await response.json()) as CreatedMcpToken;
      if (!isCurrent() || epoch !== getPrivateStorageEpoch()) return;
      if (!next?.summary?.id || !next.configs?.streamableHttpJson || !next.configs.claudeCli) throw new Error();
      setCreated(next);
      setLabel('');
      showToast(t('MCP access token ready. Copy it now — it is shown once.'), 'info');
      await loadStatus();
    } catch {
      if (!isCurrent()) return;
      showToast(t('Could not create MCP token'), 'error');
    }
  }

  async function handleRevokeToken(id: string) {
    try {
      const response = await fetch(`${MCP_TOKENS_API}/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!isCurrent() || epoch !== getPrivateStorageEpoch()) return;
      if (response.status === 403) setManagementRestricted(true);
      if (!response.ok) {
        throw new Error('Could not revoke MCP token');
      }
      if (created?.summary.id === id) {
        setCreated(null);
      }
      showToast(t('MCP access token revoked'), 'info');
      await loadStatus();
    } catch {
      if (!isCurrent()) return;
      showToast(t('Could not revoke MCP token'), 'error');
    }
  }

  const statusError = failed && (
    <SettingsError retry={() => void run('retry', () => loadStatus(true))} loading={pending === 'retry'} />
  );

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
        {statusError}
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
            icon={<RiFileCopyLine size={14} />}
            disabled={copyDisabled}
            loading={copy.pending === 'url'}
            onClick={() => void copy.run('url', () => copyText(status.publicEndpoint))}
          >
            {t('Copy MCP URL')}
          </Button>
        )}
      </div>

      {statusError}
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
          icon={<RiPlugLine size={14} />}
          disabled={pending !== null || copy.pending !== null || !status || failed}
          loading={creating || (!status && !failed)}
          onClick={() => void run('create', handleCreateToken)}
        >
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
                icon={<RiFileCopyLine size={14} />}
                disabled={copyDisabled}
                loading={copy.pending === 'json'}
                onClick={() => void copy.run('json', () => copyText(created.configs.streamableHttpJson))}
              >
                {t('Copy MCP JSON')}
              </Button>
              <Button size="sm"
                variant="ghost"
                className="om-button"
                icon={<RiTerminalBoxLine size={14} />}
                disabled={copyDisabled}
                loading={copy.pending === 'cli'}
                onClick={() => void copy.run('cli', () => copyText(created.configs.claudeCli))}
              >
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
                  icon={<RiDeleteBinLine size={14} />}
                  disabled={pending !== null || copy.pending !== null || failed}
                  loading={pending === `revoke:${token.id}`}
                  onClick={() => void run(`revoke:${token.id}`, () => handleRevokeToken(token.id))}
                >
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
