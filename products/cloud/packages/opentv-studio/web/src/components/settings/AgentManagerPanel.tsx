import { BRAND } from '@shared/brand';
import { useState } from 'react';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { AgentAvatar } from '../common/BrandIcons';

export function AgentManagerPanel() {
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const localAgents = useAppStore((s) => s.localAgents);
  const refreshAgents = useAppStore((s) => s.refreshAgents);
  const addCustomAgent = useAppStore((s) => s.addCustomAgent);
  const pushToast = useAppStore((s) => s.pushToast);

  const [showCustomForm, setShowCustomForm] = useState(false);
  const [label, setLabel] = useState('');
  const [bin, setBin] = useState('');
  const [args, setArgs] = useState('--prompt {prompt}');
  const [description, setDescription] = useState('');

  const handleAdd = async () => {
    if (!label.trim() || !bin.trim()) return;
    await addCustomAgent({
      id: `custom-${Date.now().toString(36)}`,
      label: label.trim(),
      bin: bin.trim(),
      installed: true,
      models: [],
      supportsMcp: true,
      isCustom: true,
      argsTemplate: args.split(/\s+/).filter(Boolean),
      description: description.trim() || undefined,
    });
    setLabel('');
    setBin('');
    setDescription('');
    setShowCustomForm(false);
    pushToast(locale === 'zh-CN' ? '已添加本地 CLI Agent' : 'Custom CLI agent saved', 'success');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-16)' }} data-testid="agent-manager-panel">
      <div className="otv-form-row" style={{ flexWrap: 'wrap', gap: 'var(--od-space-10)' }}>
        <div style={{ minWidth: 0, flex: '1 1 220px' }}>
          <div style={{ fontWeight: 600, fontSize: 'var(--od-text-body)' }}>
            {locale === 'zh-CN' ? '本地 Agent CLI 发现与配置' : 'Local CLI Agent Discovery & Custom Agents'}
          </div>
          <div className="otv-muted" style={{ fontSize: 'var(--od-text-sm)', marginTop: 'var(--od-space-2)' }}>
            {locale === 'zh-CN'
              ? '自动扫描本机已安装的 Codex、Antigravity、Claude Code、OpenCode 并支持自定义 CLI Agent'
              : 'Detects Codex, Antigravity, Claude Code, OpenCode and supports custom local CLI agents'}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 'var(--od-space-8)', flexWrap: 'wrap', flexShrink: 0 }}>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            icon={<RiRefreshLine size={13} aria-hidden="true" />}
            onClick={() => void refreshAgents()}
          >
            <span>{t.app.refresh}</span>
          </Button>
          <Button
            type="button"
            variant="primary"
            size="lg"
            icon={<RiAddLine size={13} aria-hidden="true" />}
            onClick={() => setShowCustomForm((v) => !v)}
          >
            <span>{locale === 'zh-CN' ? '添加自定义 Agent' : 'Add Custom Agent'}</span>
          </Button>
        </div>
      </div>

      {showCustomForm && (
        <div className="otv-card otv-card-pad" style={{ background: 'var(--otv-surface-2)', gap: 'var(--od-space-10)' }}>
          <div className="otv-grid-2">
            <div className="otv-form-stack">
              <label className="otv-muted" style={{ fontSize: 'var(--od-text-xs)' }}>Label</label>
              <Input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="My Local Agent"
              />
            </div>
            <div className="otv-form-stack">
              <label className="otv-muted" style={{ fontSize: 'var(--od-text-xs)' }}>Binary / Command</label>
              <Input
                value={bin}
                onChange={(e) => setBin(e.target.value)}
                placeholder="/usr/local/bin/my-agent"
              />
            </div>
            <div className="otv-form-stack">
              <label className="otv-muted" style={{ fontSize: 'var(--od-text-xs)' }}>Args Template</label>
              <Input
                value={args}
                onChange={(e) => setArgs(e.target.value)}
              />
            </div>
            <div className="otv-form-stack">
              <label className="otv-muted" style={{ fontSize: 'var(--od-text-xs)' }}>Description</label>
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--od-space-8)' }}>
            <Button type="button" variant="secondary" size="lg" onClick={() => setShowCustomForm(false)}>
              {t.app.cancel}
            </Button>
            <Button type="button" variant="primary" size="lg" onClick={() => void handleAdd()}>
              {t.app.save}
            </Button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-8)' }}>
        <div
          className="otv-card otv-card-pad"
          style={{ background: 'var(--otv-surface-2)', gap: 'var(--od-space-6)' }}
        >
          <div className="otv-form-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)' }}>
              <AgentAvatar agentId="opentv-native" size="sm" />
              <strong>{locale === 'zh-CN' ? `${BRAND.displayName} 内置创作 Agent` : `${BRAND.displayName} Native Creative Agent`}</strong>
            </div>
            <span className="otv-badge otv-badge-success">Built-in</span>
          </div>
          <div className="otv-muted" style={{ fontSize: 'var(--od-text-sm)' }}>
            {locale === 'zh-CN'
              ? '原生集成画布工具调用（添加节点、连线、运行、FFmpeg 合成），支持任何已配置的文本大模型。'
              : 'Native function-calling agent operating directly on canvas nodes, DAG runs, and FFmpeg stitching.'}
          </div>
        </div>

        {localAgents.map((agent) => (
          <div
            key={agent.id}
            className="otv-card otv-card-pad"
            style={{ background: 'var(--otv-surface-2)', gap: 'var(--od-space-6)' }}
          >
            <div className="otv-form-row" style={{ flexWrap: 'wrap', gap: 'var(--od-space-8)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)', flexWrap: 'wrap', minWidth: 0 }}>
                <AgentAvatar agent={agent} size="sm" />
                <strong>{agent.label}</strong>
                {agent.version && <span className="otv-badge">{agent.version}</span>}
                {agent.supportsMcp && <span className="otv-badge otv-badge-cyan">MCP</span>}
              </div>
              <span className={`otv-badge ${agent.installed ? 'otv-badge-success' : ''}`}>
                {agent.installed ? t.plugins.installed : t.plugins.notInstalled}
              </span>
            </div>
            <div
              className="otv-subtle"
              style={{
                fontSize: 'var(--od-text-xs)',
                fontFamily: 'var(--otv-font-mono)',
                wordBreak: 'break-all',
              }}
            >
              bin: {agent.bin} {agent.auth ? `· auth: ${agent.auth}` : ''}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
