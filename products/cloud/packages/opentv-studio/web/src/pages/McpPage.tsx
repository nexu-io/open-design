import { useEffect, useState } from 'react';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiFileCopyLine from 'open-design-ui/icons/file-copy-line';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiFolderLine from 'open-design-ui/icons/folder-line';
import RiKey2Line from 'open-design-ui/icons/key-2-line';
import RiPlugLine from 'open-design-ui/icons/plug-line';
import { Alert } from 'open-design-ui/alert';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { remoteMcpPath, workspaceHeader } from '@shared/cloud-contracts';
import { cloudScope, isCloud } from '../api/cloud';
import { api, type CloudCredential } from '../api/client';
import { useI18n } from '../store/useI18n';
import { LazyStyle } from '../components/common/LazyStyle';
import mcpHubCss from '../components/home/mcp-hub.css?inline';
import { McpView } from '../components/home/McpView';
import { useProjectActions } from '../components/chrome/ProjectActions';
import { useAppStore } from '../store/useAppStore';

function CopyField({ label, value, copiedKey, activeKey, copyLabel, copiedLabel, onCopy }: {
  label: string;
  value: string;
  copiedKey: string;
  activeKey: string | null;
  copyLabel: string;
  copiedLabel: string;
  onCopy: (key: string, text: string) => void;
}) {
  const isCopied = activeKey === copiedKey;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-6)' }}>
      <span style={{ fontSize: 'var(--od-text-caption)', color: 'var(--otv-text-muted)' }}>{label}</span>
      <div
        className="otv-kv-copy"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 'var(--od-space-8)',
          padding: 'var(--od-space-8) var(--od-space-12)',
          borderRadius: 'var(--otv-radius-md)',
          background: 'var(--otv-surface-2)',
          border: '1px solid var(--otv-border-subtle)',
        }}
      >
        <code style={{ fontSize: 'var(--od-text-caption)', wordBreak: 'break-all' }}>{value}</code>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          icon={isCopied ? <RiCheckLine size={13} /> : <RiFileCopyLine size={13} />}
          onClick={() => onCopy(copiedKey, value)}
        >
          {isCopied ? copiedLabel : copyLabel}
        </Button>
      </div>
    </div>
  );
}

function RemoteMcpDetail({ projectId, projectName }: { projectId: string; projectName: string }) {
  const t = useI18n();
  const [credentials, setCredentials] = useState<CloudCredential[]>([]);
  const [secret, setSecret] = useState('');
  const [write, setWrite] = useState(false);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const scope = cloudScope()!;

  const endpointUrl = new URL(remoteMcpPath, window.location.origin).href;
  const snippetJson = JSON.stringify(
    {
      mcpServers: {
        opentv: {
          type: 'http',
          url: endpointUrl,
          headers: {
            Authorization: `Bearer ${secret || '<YOUR_PROJECT_PAT>'}`,
            [workspaceHeader]: scope.id,
          },
        },
      },
    },
    null,
    2,
  );

  useEffect(() => {
    let current = true;
    void api
      .listCredentials(projectId)
      .then(data => {
        if (current) setCredentials(data.credentials);
      })
      .catch(() => {
        if (current) setFailed(true);
      })
      .finally(() => {
        if (current) setBusy(false);
      });
    return () => {
      current = false;
    };
  }, [projectId]);

  function handleCopy(key: string, text: string) {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(cur => (cur === key ? null : cur)), 1800);
  }

  async function mutateToken(revokeId?: string) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    setSecret('');
    try {
      if (revokeId) {
        await api.revokeCredential(projectId, revokeId);
      } else {
        setSecret((await api.createCredential(projectId, write)).token);
      }
      scope.controller.signal.throwIfAborted();
      setCredentials((await api.listCredentials(projectId)).credentials);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const activeTokens = credentials.filter(item => !item.revokedAt);

  return (
    <div className="otv-mcp-detail">
      <div className="otv-mcp-detail-main" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-16)' }}>
        <div className="otv-mcp-detail-head">
          <div className="otv-mcp-detail-title-wrap">
            <h2 className="otv-mcp-detail-title">{projectName}</h2>
            <span className="otv-badge otv-badge-accent">Streamable HTTP</span>
            <span className="otv-badge otv-badge-success">{t.cloud.mcpActiveTokens(activeTokens.length)}</span>
          </div>
        </div>

        <div className="otv-mcp-note">{t.cloud.mcpNote}</div>

        <CopyField
          label={t.cloud.mcpEndpointLabel}
          value={endpointUrl}
          copiedKey="url"
          activeKey={copiedKey}
          copyLabel={t.cloud.copy}
          copiedLabel={t.cloud.copied}
          onCopy={handleCopy}
        />

        <CopyField
          label={t.cloud.mcpHeaderLabel}
          value={`${workspaceHeader}: ${scope.id}`}
          copiedKey="header"
          activeKey={copiedKey}
          copyLabel={t.cloud.copy}
          copiedLabel={t.cloud.copied}
          onCopy={handleCopy}
        />

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-8)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 'var(--od-text-caption)', color: 'var(--otv-text-muted)' }}>
              {t.cloud.mcpSnippetLabel}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              icon={copiedKey === 'json' ? <RiCheckLine size={13} /> : <RiFileCopyLine size={13} />}
              onClick={() => handleCopy('json', snippetJson)}
            >
              {copiedKey === 'json' ? t.cloud.copied : t.cloud.copyJson}
            </Button>
          </div>
          <pre
            style={{
              margin: 0,
              padding: 'var(--od-space-12)',
              borderRadius: 'var(--otv-radius-md)',
              background: 'var(--otv-surface-2)',
              border: '1px solid var(--otv-border-subtle)',
              fontSize: 'var(--od-text-caption)',
              overflowX: 'auto',
            }}
          >
            {snippetJson}
          </pre>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 'var(--od-space-12)',
            paddingTop: 'var(--od-space-12)',
            borderTop: '1px solid var(--otv-border-subtle)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-12)' }}>
            <span style={{ fontWeight: 600, fontSize: 'var(--od-text-body)' }}>{t.cloud.mcpPatTitle}</span>
            <Checkbox checked={write} onChange={e => setWrite(e.target.checked)}>
              <span>{t.cloud.write}</span>
            </Checkbox>
          </div>
          <Button
            type="button"
            variant="primary"
            size="md"
            icon={<RiKey2Line size={14} />}
            disabled={busy}
            onClick={() => void mutateToken()}
          >
            {t.cloud.token}
          </Button>
        </div>

        {failed && <Alert variant="error">{t.cloud.failed}</Alert>}

        {secret && (
          <Alert variant="success">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-8)', width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--od-space-8)' }}>
                <strong>{t.cloud.secret}</strong>
                <div style={{ display: 'flex', gap: 'var(--od-space-6)' }}>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    icon={copiedKey === 'pat' ? <RiCheckLine size={13} /> : <RiFileCopyLine size={13} />}
                    onClick={() => handleCopy('pat', secret)}
                  >
                    {copiedKey === 'pat' ? t.cloud.copied : t.cloud.copyToken}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setSecret('')}>
                    {t.app.close}
                  </Button>
                </div>
              </div>
              <code style={{ wordBreak: 'break-all', fontSize: 'var(--od-text-caption)' }}>{secret}</code>
            </div>
          </Alert>
        )}

        {activeTokens.length === 0 ? (
          <div style={{ fontSize: 'var(--od-text-caption)', color: 'var(--otv-text-muted)', padding: 'var(--od-space-8) 0' }}>
            {t.cloud.mcpNoTokens}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-8)' }}>
            {activeTokens.map(item => (
              <div
                key={item.credentialId}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 'var(--od-space-12)',
                  padding: 'var(--od-space-10) var(--od-space-12)',
                  borderRadius: 'var(--otv-radius-md)',
                  background: 'var(--otv-surface-2)',
                  border: '1px solid var(--otv-border-subtle)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)', minWidth: 0, flexWrap: 'wrap' }}>
                  <code style={{ fontSize: 'var(--od-text-caption)' }}>{item.credentialId}</code>
                  <span className={`otv-badge ${item.canWrite ? 'otv-badge-accent' : 'otv-badge-success'}`}>
                    {item.canWrite ? t.cloud.write : t.cloud.read}
                  </span>
                  <time style={{ fontSize: 'var(--od-text-caption)', color: 'var(--otv-text-muted)' }}>
                    {t.cloud.mcpExpires}{new Date(item.expiresAt).toLocaleString()}
                  </time>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  icon={<RiDeleteBinLine size={13} />}
                  disabled={busy}
                  onClick={() => void mutateToken(item.credentialId)}
                >
                  {t.cloud.revoke}
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function McpPage() {
  const projects = useAppStore(s => s.projects);
  const locale = useAppStore(s => s.locale);
  const { busy: creatingProject, handleQuickNew } = useProjectActions();
  const t = useI18n();
  const [selected, select] = useState('');
  const project = projects.find(p => p.id === selected) ?? projects[0];
  const refreshAgents = useAppStore(s => s.refreshAgents);
  const refreshMcpConfig = useAppStore(s => s.refreshMcpConfig);

  useEffect(() => {
    if (isCloud()) return;
    void refreshAgents();
    void refreshMcpConfig();
  }, [refreshAgents, refreshMcpConfig]);

  if (isCloud()) {
    return (
      <div className="otv-mcp-page" data-testid="mcp-hub-view">
        <LazyStyle id="mcp-hub" css={mcpHubCss} />
        <div className="otv-mcp-header">
          <h1 className="otv-page-title">
            <RiPlugLine size={20} style={{ marginRight: 'var(--od-space-8)', verticalAlign: 'text-bottom' }} />
            {t.app.mcp}
          </h1>
          <div className="otv-page-subtitle">{t.cloud.mcpSubtitle}</div>
        </div>

        {project ? (
          <section className="otv-card otv-mcp-split" data-testid="mcp-setup-wizard">
            <aside className="otv-mcp-rail" data-testid="mcp-host-matrix">
              <div className="otv-mcp-rail-bar">
                <span style={{ fontWeight: 600, fontSize: 'var(--od-text-caption)' }}>
                  {t.cloud.mcpSelectProject}
                </span>
                <span className="otv-badge otv-badge-accent">{projects.length}</span>
              </div>
              <div className="otv-mcp-rail-list" role="listbox" aria-label={t.app.projects}>
                {projects.map(p => (
                  <Button
                    key={p.id}
                    type="button"
                    variant="plain"
                    role="option"
                    aria-selected={p.id === project.id}
                    className={`otv-mcp-host-row ${p.id === project.id ? 'is-active' : ''}`}
                    onClick={() => select(p.id)}
                  >
                    <span className="otv-mcp-host-ident">
                      <RiFolderLine size={14} aria-hidden="true" />
                      <span className="otv-mcp-host-name" title={p.name}>{p.name}</span>
                    </span>
                  </Button>
                ))}
              </div>
            </aside>
            <RemoteMcpDetail key={project.id} projectId={project.id} projectName={project.name} />
          </section>
        ) : (
          <section
            className="otv-card"
            style={{
              padding: 'var(--od-space-32)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 'var(--od-space-12)',
              color: 'var(--otv-text-muted)',
              textAlign: 'center',
            }}
          >
            <p style={{ margin: 0 }}>
              {locale === 'zh-CN'
                ? '还没有云端项目，先新建一个项目即可获取专属 MCP 接入地址与配置。'
                : 'No cloud projects yet. Create a project first to generate its MCP connection config.'}
            </p>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={creatingProject}
              icon={<RiAddLine size={14} aria-hidden="true" />}
              data-testid="mcp-empty-new-project-btn"
              onClick={() => void handleQuickNew()}
            >
              <span>{t.home.projectActions.newProject}</span>
            </Button>
          </section>
        )}
      </div>
    );
  }
  return <McpView />;
}

export default McpPage;
