import { BRAND } from '@shared/brand';
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import RiArrowGoBackLine from 'open-design-ui/icons/arrow-go-back-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import type {
  AgentId,
  AgentModelsStatus,
  AgentStatus,
  PreviewResult,
  RestoreResult,
} from '@shared/agent-models';
import { api, ApiError, type AgentModel } from '../../api/client';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { AgentAvatar, ProviderAvatar } from '../common/BrandIcons';

function canRestore(agent: AgentStatus) {
  return agent.state === 'switched' || agent.state === 'drifted';
}

function describeState(agent: AgentStatus, zh: boolean) {
  switch (agent.state) {
    case 'not-installed': return zh ? '未安装' : 'Not installed';
    case 'unsupported': return zh ? '不支持' : 'Unsupported';
    case 'original': return zh ? '原配置' : 'Original configuration';
    case 'drifted': return zh ? '配置被外部改动' : 'Configuration changed externally';
    case 'switched':
      if (!agent.model) return zh ? '已保存 GO 配置' : 'GO configuration saved';
      return [zh ? '已切到 GO' : 'Using GO', agent.model].join(' · ');
  }
}

function errorCode(error: unknown) {
  if (error instanceof ApiError) {
    return (error.body as { error?: { code?: string } } | undefined)?.error?.code;
  }
}

function describeError(code: string | undefined, zh: boolean) {
  switch (code) {
    case 'not_signed_in': return zh ? '请先登录 OpenDesign GO。' : 'Sign in to OpenDesign GO first.';
    case 'key_missing': return zh ? '请重新授权 OpenDesign GO。' : 'Reauthorize OpenDesign GO to continue.';
    case 'unsupported': return zh ? '此 Agent 暂不支持切换。' : 'This Agent does not support switching.';
    case 'conflict': return zh ? '配置已变动，请刷新后重试。' : 'Configuration changed. Refresh and try again.';
    case 'preview_expired': return zh ? '预览已过期，请重新预览。' : 'Preview expired. Preview the changes again.';
    case 'link_failed': return zh ? '拉取 GO 模型失败，请检查网络后重试。' : 'Could not load GO models. Check your connection and try again.';
    case 'forbidden': return zh ? `仅允许从本机 ${BRAND.displayName} 页面操作。` : `Use the ${BRAND.displayName} page on this computer to make changes.`;
    case 'invalid_request': return zh ? '请求无效，请刷新页面后重试。' : 'Invalid request. Refresh the page and try again.';
    case 'invalid_state': return zh ? '切换记录已损坏或版本不受支持。' : 'The saved switching data is damaged or uses an unsupported version.';
    case 'recovery_failed': return zh ? '部分配置文件恢复失败，请检查备份后重试。' : 'Some configuration files could not be recovered. Check the backups and try again.';
    case 'lock_lost': return zh ? '配置文件锁已失效，请刷新状态后重试。' : 'The configuration lock was lost. Refresh the status and try again.';
    case 'write_failed': return zh ? '无法写入配置，请检查文件权限或配置文件格式。' : 'Could not save changes. Check file permissions or the configuration format.';
    default: return zh ? '操作失败，请刷新状态后重试。' : 'Operation failed. Refresh the status and try again.';
  }
}

export function AgentModelsPanel({ status, setStatus }: {
  status?: AgentModelsStatus;
  setStatus: Dispatch<SetStateAction<AgentModelsStatus | undefined>>;
}) {
  const zh = useAppStore((s) => s.locale === 'zh-CN');
  const setSection = useAppStore((s) => s.setSettingsSection);
  const generation = useRef(0);
  const restoring = useRef(false);
  const [writing, setWriting] = useState(false);
  const [selected, setSelected] = useState<AgentStatus>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [conflicts, setConflicts] = useState<RestoreResult['conflicts']>([]);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (restoring.current) return;
    const request = ++generation.current;
    setBusy(true);
    setError('');
    setNotice('');
    setConflicts([]);
    api.getAgentModelsStatus().then((result) => {
      if (!Array.isArray(result?.agents)) throw new Error('Invalid Agent status');
      if (generation.current === request) setStatus(result);
    }).catch(() => {
      if (generation.current === request) {
        setError(zh ? '无法读取本机 Agent 状态，请刷新重试。' : 'Could not load Agent status. Refresh to retry.');
      }
    }).finally(() => {
      if (generation.current === request) setBusy(false);
    });
    return () => { generation.current++; };
  }, [refresh, zh, setStatus]);

  function updateAgents(updates: AgentStatus[]) {
    void useAppStore.getState().refreshAgents();
    // A single-agent restore can return only the affected row.
    setStatus((prev) => prev && ({
      ...prev,
      agents: prev.agents.map((row) => updates.find((item) => item.id === row.id) ?? row),
    }));
  }

  async function restore(id: AgentId | 'all') {
    if (restoring.current) return;
    restoring.current = true;
    generation.current++;
    setWriting(true);
    setBusy(true);
    setError('');
    setNotice('');
    setConflicts([]);
    try {
      const result = await api.restoreAgentModels(id);
      updateAgents(result.agents);
      setConflicts(result.conflicts);
      if (!result.conflicts.length) {
        setNotice(zh ? '已恢复原配置。' : 'Original configuration restored.');
      }
    } catch (err) {
      setError(describeError(errorCode(err), zh));
    } finally {
      restoring.current = false;
      setWriting(false);
      setBusy(false);
    }
  }

  if (!status) {
    if (!error) return null;
    return (
      <div role="alert" className="otv-sc-section-bar otv-go-notice">
        {error}
        <Button variant="secondary" disabled={busy} onClick={() => setRefresh(n => n + 1)}>
          {zh ? '重试' : 'Retry'}
        </Button>
      </div>
    );
  }

  const feedback = (
    <>
      {error && <div role="alert" className="otv-go-notice">{error}</div>}
      {notice && <div role="status" className="otv-go-notice otv-go-success">{notice}</div>}
      {conflicts.length > 0 && (
        <div role="alert" className="otv-go-notice">
          {conflicts.map(({ agent, file, field }) => (
            <div key={JSON.stringify([agent, file, field])}>
              <strong>{status?.agents.find((a) => a.id === agent)?.displayName ?? agent}</strong>
              {' · '}<code>{file} · {field}</code>
              <div>{zh ? '已保留这个字段的用户修改，未自动恢复。' : 'Your change to this field was kept and was not restored automatically.'}</div>
            </div>
          ))}
        </div>
      )}
    </>
  );

  if (!status.enabled) {
    const saved = status.agents.filter(canRestore);
    if (!saved.length) return null;
    return (
      <section className="otv-sc-card">
        {feedback}
        {saved.map(agent => (
          <div className="otv-sc-row" key={agent.id} data-agent={agent.id}>
            <div className="otv-sc-detail-title-row">
              <AgentAvatar agentId={agent.id} size="sm" />
              <strong className="otv-sc-row-label">{agent.displayName}</strong>
            </div>
            <Button variant="secondary" disabled={writing} onClick={() => void restore(agent.id)}>
              {zh ? '恢复原配置' : 'Restore original'}
            </Button>
          </div>
        ))}
      </section>
    );
  }

  const authError = !status?.signedIn ? 'not_signed_in' : !status.keyReady ? 'key_missing' : undefined;
  const refreshLabel = zh ? '刷新状态' : 'Refresh status';
  return (
    <>
      <div className="otv-sc-page-header otv-sc-page-header--with-icon">
        <ProviderAvatar providerId="opendesign" size="lg" />
        <div>
          <h1 className="otv-sc-page-title">OpenDesign GO</h1>
          <p className="otv-sc-page-desc">
            {zh ? '为本机 Agent 切换默认模型。终端中也会生效，可随时恢复原配置。'
              : 'Change default models on this computer, including in the terminal. Restore your original settings anytime.'}
          </p>
        </div>
      </div>
      {status && authError && (
        <div className="otv-sc-section-bar otv-go-notice">
          {describeError(authError, zh)}
          <Button variant="secondary" onClick={() => setSection('account')}>
            {zh ? '前往账号设置' : 'Account settings'}
          </Button>
        </div>
      )}
      {feedback}
      <section className="otv-sc-card otv-go">
        <div className="otv-sc-card-head">
          <div className="otv-sc-row-actions">
            <h2 className="otv-sc-card-title">{zh ? '本机 Agent' : 'Local Agents'}</h2>
            <Button variant="ghost" size="sm" title={refreshLabel} aria-label={refreshLabel}
              icon={<RiRefreshLine size={13} />} disabled={busy} onClick={() => setRefresh((n) => n + 1)} />
          </div>
          <Button variant="secondary" icon={<RiArrowGoBackLine size={13} />}
            disabled={writing || !status?.agents.some(canRestore)} onClick={() => void restore('all')}>
            {zh ? '全部恢复' : 'Restore all'}
          </Button>
        </div>
        {status?.agents.length === 0 && (
          <div className="otv-sc-empty">
            {zh ? '暂无可管理的 Agent。' : 'No Agents available to manage.'}
          </div>
        )}
        {status?.agents.map((agent) => (
          <div key={agent.id} className="otv-sc-row" data-agent={agent.id}>
            <div className="otv-sc-row-info">
              <div className="otv-sc-detail-title-row">
                <AgentAvatar agentId={agent.id} size="sm" />
                <strong className="otv-sc-row-label">{agent.displayName}</strong>
                {agent.installed ? (
                  <span className="otv-sc-pill otv-sc-pill--success">{zh ? '已安装' : 'Installed'}</span>
                ) : canRestore(agent) && (
                  <span className="otv-sc-pill">{zh ? '未安装' : 'Not installed'}</span>
                )}
              </div>
              <div className="otv-sc-row-desc" data-state={agent.state}>{describeState(agent, zh)}</div>
              {agent.notes.map((note, i) => <div key={i} className="otv-sc-row-desc">{note}</div>)}
            </div>
            {canRestore(agent) && (
              <Button variant="secondary" disabled={writing} onClick={() => void restore(agent.id)}>
                {zh ? '恢复原配置' : 'Restore original'}
              </Button>
            )}
            {agent.state !== 'switched' && (
              <Button variant="primary" disabled={busy || !!authError || !agent.installed || !['original', 'drifted'].includes(agent.state)}
                onClick={() => setSelected(agent)}>
                {zh ? '使用 OpenDesign GO' : 'Use OpenDesign GO'}
              </Button>
            )}
          </div>
        ))}
      </section>
      {selected && (
        <SwitchDialog agent={selected} zh={zh} onClose={() => setSelected(undefined)}
          onAuthError={(signedIn) => {
            setStatus((prev) => prev && ({ ...prev, signedIn, keyReady: false }));
            setSelected(undefined);
          }}
          onEnabled={(agent) => {
            generation.current++;
            setBusy(false);
            updateAgents([agent]);
            setSelected(undefined);
            setConflicts([]);
            setError('');
            setNotice([agent.displayName, describeState(agent, zh), agent.restartHint].filter(Boolean).join(' · '));
          }} />
      )}
    </>
  );
}

interface SwitchDialogProps {
  agent: AgentStatus;
  zh: boolean;
  onClose: () => void;
  onAuthError: (signedIn: boolean) => void;
  onEnabled: (agent: AgentStatus) => void;
}

function SwitchDialog({ agent, zh, onClose, onAuthError, onEnabled }: SwitchDialogProps) {
  const t = useI18n();
  const mountedRef = useRef(false);
  const advancing = useRef(false);
  const [models, setModels] = useState<AgentModel[]>([]);
  const [model, setModel] = useState('');
  const [preview, setPreview] = useState<PreviewResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    api.listAgentModels(agent.id).then(({ models }) => {
      if (cancelled) return;
      setModels(models);
      setModel((models.find((m) => m.recommended) ?? models[0])?.id ?? '');
      if (!models.length) setError(zh ? '暂无可用模型。' : 'No models available.');
    }).catch((err) => {
      if (!cancelled) handleFailure(err);
    });
    return () => {
      mountedRef.current = false;
      cancelled = true;
    };
  }, [agent.id]);

  function handleFailure(err: unknown) {
    const code = errorCode(err);
    if (code === 'not_signed_in' || code === 'key_missing') {
      onAuthError(code === 'key_missing');
      return;
    }
    setPreview(undefined);
    setError(describeError(code, zh));
  }

  async function advance() {
    if (advancing.current || !mountedRef.current) return;
    advancing.current = true;
    setBusy(true);
    setError('');
    try {
      if (preview) {
        const enabled = await api.enableAgentModel(agent.id, model, preview.previewId);
        if (mountedRef.current) onEnabled(enabled);
      } else {
        const changes = await api.previewAgentModel(agent.id, model);
        if (mountedRef.current) setPreview(changes);
      }
    } catch (err) {
      if (mountedRef.current) handleFailure(err);
    } finally {
      advancing.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  return (
    <Modal
      open
      size="lg"
      title={(
        <span id="go-title">
          {agent.displayName} · {preview ? (zh ? '确认切换' : 'Confirm switch') : (zh ? '选择模型' : 'Choose a model')}
        </span>
      )}
      confirmLoading={busy}
      labels={{ close: t.app.close }}
      className="otv-go-dialog"
      onOpenChange={(open) => {
        if (!open && !advancing.current && mountedRef.current) {
          mountedRef.current = false;
          onClose();
        }
      }}
      footer={(
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{zh ? '取消' : 'Cancel'}</Button>
          {preview && <Button variant="secondary" disabled={busy} onClick={() => setPreview(undefined)}>
            {zh ? '上一步' : 'Back'}
          </Button>}
          <Button variant="primary" loading={busy} disabled={busy || !model || (!!preview && !preview.previewId)}
            onClick={() => void advance()}>
            {preview ? (zh ? '确认切换' : 'Confirm switch') : (zh ? '预览更改' : 'Preview changes')}
          </Button>
        </>
      )}
    >
      <div
        className="otv-go-dialog-body"
        onKeyDown={(event) => {
          if (event.key !== 'Escape') event.stopPropagation();
        }}
      >
        {preview ? (
          <>
            <p>{zh
              ? `将把这台电脑上 ${agent.displayName} 的默认模型改为 ${model}（OpenDesign GO），终端里也会生效。可随时恢复原配置。`
              : `This changes the default model for ${agent.displayName} on this computer to ${model} (OpenDesign GO), including in the terminal. You can restore the original configuration anytime.`}</p>
            <div className="otv-go-notice">
              <div>{zh ? '套餐额度用完后，会从钱包按量扣费。' : 'Once your plan allowance runs out, usage will be charged to your wallet.'}</div>
              {agent.id === 'antigravity' && (
                <div>{zh ? '使用 OpenDesign GO 期间，Antigravity 无法使用 Google 登录。' : 'Google sign-in is unavailable in Antigravity while using OpenDesign GO.'}</div>
              )}
              {preview.warnings.map((warning, i) => <div key={i}>{warning}</div>)}
            </div>
            <h3 className="otv-sc-card-title">{zh ? '配置变更预览' : 'Configuration changes'}</h3>
            {preview.files.map(({ path, changes }) => (
              <div key={path} className="otv-go-file">
                <strong>{path}</strong>
                {changes.map(({ field, before, after }, i) => {
                  const sensitive = /key|token|secret|password|credential|auth|bearer|cookie/i.test(field)
                    || [before, after].some(value => /^\s*(sk-|Bearer\s)/i.test(value ?? ''));
                  return (
                    <div key={i}>
                      <code>{field}</code>
                      <span>{sensitive ? '••••••' : `${before ?? '—'} → ${after ?? '—'}`}</span>
                    </div>
                  );
                })}
              </div>
            ))}
          </>
        ) : (
          <label className="otv-sc-field">
            <span>{zh ? 'OpenDesign GO 模型' : 'OpenDesign GO model'}</span>
            <select className="otv-sc-input" value={model} disabled={busy || !models.length}
              onChange={(event) => setModel(event.target.value)}>
              {!models.length && <option value="">{error ? '—' : zh ? '加载中…' : 'Loading…'}</option>}
              {models.map((m) => (
                <option value={m.id} key={m.id}>
                  {m.name || m.id}{m.recommended ? (zh ? '（推荐）' : ' (Recommended)') : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        {error && <div role="alert" className="otv-go-notice">{error}</div>}
      </div>
    </Modal>
  );
}
