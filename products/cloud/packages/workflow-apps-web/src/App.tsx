import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { Input } from 'open-design-ui/input';
import { InputNumber } from 'open-design-ui/input-number';
import { Modal } from 'open-design-ui/modal';
import {
  BUILTIN_WORKFLOW_APPS,
  DRAMA_AD_MODEL_PRESETS,
  estimateDramaAdCost,
  extractDramaScriptSpeakers,
  parseScriptFileLocally,
  type WorkflowAppBootstrapInfo,
  type WorkflowAppDefinition,
  type WorkflowAppModelOption,
  type WorkflowAppQueueScope,
  type WorkflowAppRunMode,
  type WorkflowAppRunRecord,
} from '@open-design/workflow-apps-contracts';
import { DramaAdStage } from './components/DramaAdStage.tsx';
import { SchemaAppView } from './components/SchemaAppView.tsx';
import { ApiAuthError, createWorkflowAppsClient } from './lib/api.ts';
import {
  postToHost,
  readInitialHostState,
  readSlugFromLocation,
  subscribeHostSync,
  type HostBridgeState,
} from './lib/hostBridge.ts';
import { createTranslator } from './lib/i18n.ts';

interface DraftScript {
  readonly id: string;
  readonly title: string;
  readonly script: string;
  readonly selected: boolean;
}

function estimateMeta(script: string) {
  const lines = script.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const roles = new Set<string>();
  for (const line of lines) {
    const match = /^([^:\uff1a]{1,32})[:\uff1a]\s*(.+)$/.exec(line);
    if (match) {
      for (const name of extractDramaScriptSpeakers(match[1])) roles.add(name);
    }
  }
  return { roles: [...roles].slice(0, 6), turns: lines.length, sec: lines.length > 0 ? Math.max(15, lines.length * 6) : 0 };
}

export function App() {
  const [slug] = useState(readSlugFromLocation);
  const [host, setHost] = useState<HostBridgeState>(readInitialHostState);
  const hostWorkspaceRef = useRef<string | undefined>(host.workspaceId);
  hostWorkspaceRef.current = host.workspaceId;

  const api = useMemo(() => createWorkflowAppsClient(() => hostWorkspaceRef.current), []);
  const t = useMemo(() => createTranslator(host.locale), [host.locale]);

  const [apps, setApps] = useState<WorkflowAppDefinition[]>([...BUILTIN_WORKFLOW_APPS]);
  const [bootstrap, setBootstrap] = useState<WorkflowAppBootstrapInfo | null>(null);
  const [models, setModels] = useState<WorkflowAppModelOption[]>([]);
  const [runs, setRuns] = useState<WorkflowAppRunRecord[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [authRequired, setAuthRequired] = useState(host.guest);
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'error' } | null>(null);

  const [drafts, setDrafts] = useState<DraftScript[]>([{ id: 'initial', title: '', script: '', selected: true }]);
  const [activeDraftId, setActiveDraftId] = useState('initial');
  const [runMode, setRunMode] = useState<WorkflowAppRunMode>('confirm_turnaround');
  const [modelPresetId, setModelPresetId] = useState(DRAMA_AD_MODEL_PRESETS[0].id);
  const [imageModelId, setImageModelId] = useState('seedream-5.0-flash');
  const [videoModelId, setVideoModelId] = useState(DRAMA_AD_MODEL_PRESETS[0].modelId);
  const [adaptationNote, setAdaptationNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [queueOpen, setQueueOpen] = useState(true);
  const [stageOpen, setStageOpen] = useState(false);
  const [queueScope, setQueueScope] = useState<WorkflowAppQueueScope>('team');
  const [queueFilter, setQueueFilter] = useState<'all' | 'review' | 'running' | 'done' | 'failed'>('all');
  const [pricingOpen, setPricingOpen] = useState(false);
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneCount, setCloneCount] = useState(3);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const notify = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', host.theme);
    document.documentElement.style.setProperty('--stage-inset', `${host.stageInsetPx}px`);
  }, [host.theme, host.stageInsetPx]);

  useEffect(() => {
    postToHost({ type: 'app_ready', slug });
    return subscribeHostSync((patch) => setHost((prev) => ({ ...prev, ...patch })));
  }, [slug]);

  const loadAll = useCallback(async () => {
    try {
      const [appList, info, runList] = await Promise.all([
        api.listApps(),
        api.getBootstrap(slug),
        api.listRuns(slug, { limit: 100, scope: queueScope }),
      ]);
      setAuthRequired(false);
      if (appList.length > 0) setApps(appList);
      setBootstrap(info);
      setRuns(runList);
      setSelectedRunId((prev) => (prev && runList.some((r) => r.runId === prev) ? prev : runList[0]?.runId ?? null));
    } catch (err) {
      if (err instanceof ApiAuthError) {
        setAuthRequired(true);
        return;
      }
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [api, slug, queueScope, notify]);

  useEffect(() => {
    if (host.guest) {
      setAuthRequired(true);
      setRuns([]);
      return;
    }
    setAuthRequired(false);
    void loadAll();
    void api.listModels(slug).then((live) => {
      if (live.length > 0) {
        setModels(live);
        const firstImg = live.find((m) => m.modality === 'image');
        const firstVid = live.find((m) => m.modality === 'video');
        if (firstImg) setImageModelId(firstImg.modelId);
        if (firstVid) setVideoModelId(firstVid.modelId);
      }
    }).catch(() => {
      // fail-open: preset fallback list remains active when live models cannot load.
    });
  }, [loadAll, api, slug, host.workspaceId, host.guest]);

  // Bounded visibility-aware polling while runs are active
  useEffect(() => {
    const hasActive = runs.some((r) => r.status === 'queued' || r.status === 'running');
    if (!hasActive || authRequired) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadAll();
      }
    }, 4_000);
    return () => clearInterval(timer);
  }, [runs, authRequired, loadAll]);

  const activeApp = useMemo(
    () => apps.find((a) => a.slug === slug) ?? BUILTIN_WORKFLOW_APPS[0],
    [apps, slug],
  );
  const activeDraft = useMemo(
    () => drafts.find((d) => d.id === activeDraftId) ?? drafts[0] ?? null,
    [drafts, activeDraftId],
  );
  const selectedRun = useMemo(
    () => runs.find((r) => r.runId === selectedRunId) ?? runs[0] ?? null,
    [runs, selectedRunId],
  );

  const imageModels = useMemo(() => models.filter((m) => m.modality === 'image'), [models]);
  const videoModels = useMemo(() => models.filter((m) => m.modality === 'video'), [models]);

  const selectedDrafts = useMemo(
    () => drafts.filter((d) => d.selected && d.script.trim().length > 0),
    [drafts],
  );
  const estimate = useMemo(
    () => estimateDramaAdCost({ modelPresetId, mode: runMode, count: selectedDrafts.length }),
    [modelPresetId, runMode, selectedDrafts.length],
  );

  const filteredRuns = useMemo(() => {
    if (queueFilter === 'all') return runs;
    if (queueFilter === 'review') return runs.filter((r) => r.status === 'awaiting_confirmation');
    if (queueFilter === 'running') return runs.filter((r) => r.status === 'queued' || r.status === 'running');
    if (queueFilter === 'done') return runs.filter((r) => r.status === 'succeeded');
    return runs.filter((r) => r.status === 'failed' || r.status === 'cancelled');
  }, [runs, queueFilter]);

  const pendingReviewRuns = useMemo(
    () => runs.filter((r) => r.status === 'awaiting_confirmation'),
    [runs],
  );

  const handleFiles = async (fileList: readonly File[]) => {
    if (fileList.length === 0) return;
    const parsed: DraftScript[] = [];
    for (const file of fileList) {
      try {
        const res = await parseScriptFileLocally(file);
        parsed.push({
          id: `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          title: res.title,
          script: res.script,
          selected: true,
        });
      } catch (err) {
        notify(err instanceof Error ? err.message : String(err), 'error');
      }
    }
    if (parsed.length > 0) {
      setDrafts((prev) => [
        ...prev.filter((d) => d.id !== 'initial' || d.title.trim() || d.script.trim()),
        ...parsed,
      ]);
      setActiveDraftId(parsed[0].id);
      notify(t('Parsed {count} script file(s) locally.', { count: parsed.length }));
    }
  };

  const onFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const snapshot = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (snapshot.length > 0) void handleFiles(snapshot);
  };

  const onDropFiles = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    const snapshot = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (snapshot.length > 0) void handleFiles(snapshot);
  };

  const handleSubmitBatch = async () => {
    if (selectedDrafts.length === 0) return;
    setSubmitting(true);
    try {
      const created = await api.submitBatch(slug, {
        mode: runMode,
        modelPresetId,
        imageModel: imageModelId,
        videoModel: videoModelId,
        adaptationNote: adaptationNote.trim() || undefined,
        items: selectedDrafts.map((d, idx) => ({
          title: d.title.trim() || `Script ${idx + 1}`,
          script: d.script.trim(),
        })),
      });
      setQueueOpen(true);
      if (created[0]) {
        setSelectedRunId(created[0].runId);
        setStageOpen(true);
      }
      notify(t('Submitted {count} job(s) to the 24h cloud queue.', { count: created.length }));
      await loadAll();
    } catch (err) {
      if (err instanceof ApiAuthError) {
        setAuthRequired(true);
        postToHost({ type: 'request_login', hookId: 'studio_generate' });
      } else {
        notify(err instanceof Error ? err.message : String(err), 'error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const activeMeta = activeDraft ? estimateMeta(activeDraft.script) : { roles: [], turns: 0, sec: 0 };

  return (
    <div className="wf-page">
      <header className="wf-topbar">
        <div className="wf-topbar-title">
          <span>{t(activeApp.headline)}</span>
        </div>
        <div className="wf-topbar-right">
          {activeApp.uiMode === 'drama_ad_workbench' && (
            <Button variant="plain" type="button" className="wf-btn" onClick={() => setQueueOpen((o) => !o)}>
              {t('24h Queue')} {pendingReviewRuns.length > 0 ? `(${t('Pending')} ${pendingReviewRuns.length})` : ''}
            </Button>
          )}
          <Button variant="plain" type="button" className="wf-btn" onClick={() => setPricingOpen(true)}>
            {t('Slots')} <strong className="wf-mono">{`${bootstrap?.activeRuns ?? 0}/${bootstrap?.concurrencyLimit ?? 3}`}</strong>
          </Button>
          <Button
            variant="plain"
            type="button"
            className="wf-btn"
            onClick={() => {
              void navigator.clipboard?.writeText(`${window.location.origin}/apps/${slug}`);
              notify(t('Share link copied.'));
            }}
          >
            {t('Copy share link')}
          </Button>
        </div>
      </header>

      {authRequired && (
        <div className="wf-banner" role="status">
          <span>{t('Sign in to OpenDesign to submit 24h cloud jobs and view your team queue.')}</span>
          <Button
            variant="plain"
            type="button"
            className="wf-btn wf-btn-primary"
            onClick={() => {
              if (host.embedded) {
                postToHost({ type: 'request_login', hookId: 'header_signin' });
              } else {
                window.location.href = `/auth/login?returnTo=${encodeURIComponent(`/apps/${slug}`)}`;
              }
            }}
          >
            {t('Sign in now')}
          </Button>
        </div>
      )}

      {toast && (
        <div className="wf-toast" role={toast.tone === 'error' ? 'alert' : 'status'} data-tone={toast.tone}>
          {toast.text}
        </div>
      )}

      {activeApp.uiMode === 'drama_ad_workbench' ? (
        <main className="wf-grid" data-queue={String(queueOpen)} data-stage={String(stageOpen && Boolean(selectedRun))}>
          <section className="wf-pane" aria-label={t('Script Intake')}>
            <div className="wf-pane-head">
              <strong>1 · {t('Script Intake')}</strong>
              <Button
                variant="plain"
                type="button"
                className="wf-btn"
                onClick={() => {
                  const id = `draft_${Date.now()}`;
                  setDrafts((prev) => [...prev, { id, title: '', script: '', selected: true }]);
                  setActiveDraftId(id);
                }}
              >
                + {t('New script')}
              </Button>
            </div>

            <div className="wf-pane-body">
              <input
                ref={fileInputRef}
                type="file"
                accept=".docx,.txt,.md,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                multiple
                className="wf-file-input"
                onChange={onFileInputChange}
              />
              <Button
                variant="plain"
                type="button"
                className="wf-drop"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={onDropFiles}
              >
                {t('Drop DOCX / TXT · Auto-split batch')}
              </Button>

              {drafts.length > 1 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {drafts.map((d, i) => (
                    <div key={d.id} className="wf-card" data-active={String(d.id === activeDraft?.id)} style={{ padding: '6px 10px' }}>
                      <div className="wf-between">
                        <div className="wf-row" style={{ flex: 1, minWidth: 0 }}>
                          <Checkbox
                            aria-label={d.title.trim() || `Script ${i + 1}`}
                            checked={d.selected}
                            onChange={(e) =>
                              setDrafts((prev) => prev.map((x) => (x.id === d.id ? { ...x, selected: e.target.checked } : x)))
                            }
                          />
                          <Button
                            variant="plain"
                            type="button"
                            className="wf-script-title"
                            onClick={() => setActiveDraftId(d.id)}
                          >
                            {d.title.trim() || `Script ${i + 1}`}
                          </Button>
                        </div>
                        <Button
                          variant="plain"
                          type="button"
                          className="wf-btn"
                          aria-label={t('Remove')}
                          onClick={() => {
                            const next = drafts.filter((x) => x.id !== d.id);
                            setDrafts(next.length ? next : [{ id: 'initial', title: '', script: '', selected: true }]);
                            setActiveDraftId(next[0]?.id ?? 'initial');
                          }}
                        >
                          ×
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {activeDraft && (
                <div className="wf-card">
                  <Input
                    className="wf-od-field"
                    value={activeDraft.title}
                    placeholder={t('Script title')}
                    onChange={(e) =>
                      setDrafts((prev) => prev.map((d) => (d.id === activeDraft.id ? { ...d, title: e.target.value } : d)))
                    }
                  />
                  <textarea
                    className="wf-textarea"
                    value={activeDraft.script}
                    placeholder={t('One line per dialogue turn: Character: Line...')}
                    onChange={(e) =>
                      setDrafts((prev) => prev.map((d) => (d.id === activeDraft.id ? { ...d, script: e.target.value } : d)))
                    }
                  />
                  {activeMeta.turns > 0 && (
                    <div className="wf-between wf-muted">
                      <span>
                        {activeMeta.roles.length > 0
                          ? t('Cast: {roles}', { roles: activeMeta.roles.join(', ') })
                          : t('Cast auto-detected')}
                      </span>
                      <span className="wf-mono">{t('{turns} lines · ~{sec}s', { turns: activeMeta.turns, sec: activeMeta.sec })}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="wf-card">
                <div className="wf-between">
                  <span>{t('Execution mode')}</span>
                  <span className="wf-muted">{t('Zero dialogue alteration')}</span>
                </div>
                <div className="wf-tabs" style={{ width: '100%' }}>
                  <Button
                    variant="plain"
                    type="button"
                    className="wf-tab"
                    style={{ flex: 1 }}
                    data-active={runMode === 'confirm_turnaround'}
                    onClick={() => setRunMode('confirm_turnaround')}
                  >
                    {t('Review cast first')}
                  </Button>
                  <Button
                    variant="plain"
                    type="button"
                    className="wf-tab"
                    style={{ flex: 1 }}
                    data-active={runMode === 'auto'}
                    onClick={() => setRunMode('auto')}
                  >
                    {t('Full auto 24h')}
                  </Button>
                </div>

                <label>
                  <div className="wf-muted" style={{ marginBottom: 4 }}>{t('Turnaround image model')}</div>
                  <select className="wf-select" value={imageModelId} onChange={(e) => setImageModelId(e.target.value)}>
                    {imageModels.length > 0 ? (
                      imageModels.map((m) => (
                        <option key={m.id} value={m.modelId}>{m.label}</option>
                      ))
                    ) : (
                      <option value="seedream-5.0-flash">Seedream 5.0 Flash</option>
                    )}
                  </select>
                </label>

                <div>
                  <div className="wf-between" style={{ marginBottom: 4 }}>
                    <label htmlFor="wf-video-model" className="wf-muted">{t('Video model engine')}</label>
                    <Button variant="plain" type="button" className="wf-tab" onClick={() => setPricingOpen(true)}>{t('Compare pricing')}</Button>
                  </div>
                  <select
                    id="wf-video-model"
                    className="wf-select"
                    value={videoModelId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setVideoModelId(nextId);
                      const matchedPreset = DRAMA_AD_MODEL_PRESETS.find((p) => p.modelId === nextId);
                      if (matchedPreset) setModelPresetId(matchedPreset.id);
                    }}
                  >
                    {videoModels.length > 0
                      ? videoModels.map((m) => <option key={m.id} value={m.modelId}>{m.label}</option>)
                      : DRAMA_AD_MODEL_PRESETS.map((p) => <option key={p.id} value={p.modelId}>{p.label}</option>)}
                  </select>
                </div>

                <Input
                  className="wf-od-field"
                  value={adaptationNote}
                  placeholder={t('Adaptation note (optional)')}
                  onChange={(e) => setAdaptationNote(e.target.value)}
                />
              </div>
            </div>

            <div className="wf-pane-foot">
              <div className="wf-muted">
                {runMode === 'confirm_turnaround'
                  ? t('Stage 1 est. · ${stage} now · ${rem} after approval', {
                      stage: estimate.stageNowUsd.toFixed(2),
                      rem: estimate.remainingAfterApprovalUsd.toFixed(2),
                    })
                  : t('Est. total ${total} · Charged on success', { total: estimate.totalUsd.toFixed(2) })}
              </div>
              <Button
                variant="plain"
                type="button"
                className="wf-btn wf-btn-primary"
                disabled={submitting || selectedDrafts.length === 0}
                onClick={() => void handleSubmitBatch()}
              >
                {submitting
                  ? t('Submitting...')
                  : runMode === 'confirm_turnaround'
                    ? t('Generate turnarounds & queue ({count})', { count: selectedDrafts.length })
                    : t('Submit 24h auto batch ({count})', { count: selectedDrafts.length })}
              </Button>
            </div>
          </section>

          {queueOpen && (
            <section className="wf-pane" aria-label={t('24h Queue')}>
              <div className="wf-pane-head">
                <strong>2 · {t('24h Queue')}</strong>
                <div className="wf-row">
                  <select className="wf-select" style={{ width: 'auto', padding: '4px 8px' }} value={queueScope} onChange={(e) => setQueueScope(e.target.value as WorkflowAppQueueScope)}>
                    <option value="team">{t('Team')}</option>
                    <option value="mine">{t('Mine')}</option>
                  </select>
                  <Button variant="plain" type="button" className="wf-btn" onClick={() => void loadAll()}>{t('Refresh')}</Button>
                </div>
              </div>
              <div className="wf-pane-body">
                <div className="wf-tabs" style={{ flexWrap: 'wrap' }}>
                  {(['all', 'review', 'running', 'done', 'failed'] as const).map((key) => (
                    <Button variant="plain" key={key} type="button" className="wf-tab" data-active={queueFilter === key} onClick={() => setQueueFilter(key)}>
                      {key === 'all' ? t('All') : key === 'review' ? t('Pending') : key === 'running' ? t('Running') : key === 'done' ? t('Done') : t('Failed')}
                    </Button>
                  ))}
                </div>

                {pendingReviewRuns.length > 1 && (
                  <Button
                    variant="plain"
                    type="button"
                    className="wf-btn wf-btn-primary"
                    onClick={() =>
                      void api
                        .approveBatch(slug, pendingReviewRuns.map((r) => r.runId))
                        .then(() => {
                          notify(t('Turnaround approved; rendering clips in cloud.'));
                          return loadAll();
                        })
                        .catch((err) => notify(err instanceof Error ? err.message : String(err), 'error'))
                    }
                  >
                    {t('Approve all pending ({count})', { count: pendingReviewRuns.length })}
                  </Button>
                )}

                {filteredRuns.length === 0 ? (
                  <div className="wf-card wf-muted">
                    {t('Add or import scripts in Script Intake to queue a 24h cloud batch.')}
                  </div>
                ) : (
                  filteredRuns.map((run) => {
                    const shots = run.state.shots ?? [];
                    const doneShots = shots.filter((s) => s.status === 'succeeded').length;
                    const badgeText =
                      run.status === 'awaiting_confirmation'
                        ? t('Awaiting turnaround review')
                        : run.status === 'succeeded'
                          ? t('Completed')
                          : run.status === 'failed'
                            ? t('Failed')
                            : run.status === 'cancelled'
                              ? t('Cancelled')
                              : run.status === 'queued'
                                ? t('Queued')
                                : t('Running');
                    return (
                      <div
                        key={run.runId}
                        className="wf-card"
                        data-active={String(selectedRun?.runId === run.runId)}
                        style={{ cursor: 'pointer' }}
                        onClick={() => {
                          setSelectedRunId(run.runId);
                          setStageOpen(true);
                        }}
                      >
                        <div className="wf-between">
                          <strong>{run.title}</strong>
                          <span className="wf-badge" data-status={run.status}>{badgeText}</span>
                        </div>
                        <div className="wf-muted">
                          {run.input.videoModel ?? run.input.modelPresetId ?? 'seedance26'}
                          {shots.length > 0 ? ` · ${doneShots}/${shots.length}` : ''}
                        </div>
                        {run.errorMessage && <div style={{ color: 'var(--wf-danger)', fontSize: 11.5 }}>{run.errorMessage}</div>}
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          )}

          {stageOpen && selectedRun && (
            <DramaAdStage
              key={selectedRun.runId}
              slug={slug}
              run={selectedRun}
              api={api}
              t={t}
              onConfirm={(run) =>
                void api
                  .confirmRun(slug, run.runId)
                  .then(() => {
                    notify(t('Turnaround approved; rendering clips in cloud.'));
                    return loadAll();
                  })
                  .catch((err) => notify(err instanceof Error ? err.message : String(err), 'error'))
              }
              onRerollCast={(run, note) =>
                void api
                  .rerollCast(slug, run.runId, note)
                  .then(() => {
                    notify(t('Queued turnaround regeneration.'));
                    return loadAll();
                  })
                  .catch((err) => notify(err instanceof Error ? err.message : String(err), 'error'))
              }
              onRerollShot={(run, shotIndex, retryAllFailed) =>
                void api
                  .rerollShot(slug, run.runId, shotIndex, retryAllFailed)
                  .then(() => {
                    notify(t('Queued shot reroll.'));
                    return loadAll();
                  })
                  .catch((err) => notify(err instanceof Error ? err.message : String(err), 'error'))
              }
              onRetryStitch={(run) =>
                void api
                  .retryStitch(slug, run.runId)
                  .then(() => {
                    notify(t('Queued restitch.'));
                    return loadAll();
                  })
                  .catch((err) => notify(err instanceof Error ? err.message : String(err), 'error'))
              }
              onCancel={(run) =>
                void api
                  .cancelRun(slug, run.runId)
                  .then(() => {
                    notify(t('Run cancelled.'));
                    return loadAll();
                  })
                  .catch((err) => notify(err instanceof Error ? err.message : String(err), 'error'))
              }
              onOpenClone={() => setCloneOpen(true)}
              onClose={() => setStageOpen(false)}
            />
          )}
        </main>
      ) : (
        <SchemaAppView
          app={activeApp}
          runs={runs}
          api={api}
          submitting={submitting}
          t={t}
          onRefresh={() => void loadAll()}
          onSubmit={async (title, values) => {
            setSubmitting(true);
            try {
              await api.submitBatch(slug, { mode: 'auto', items: [{ title, values }] });
              notify(t('Submitted {count} job(s) to the 24h cloud queue.', { count: 1 }));
              await loadAll();
            } catch (err) {
              notify(err instanceof Error ? err.message : String(err), 'error');
            } finally {
              setSubmitting(false);
            }
          }}
        />
      )}

      {pricingOpen && (
        <Modal
          open
          size="lg"
          title={t('Pricing Comparison')}
          footer={null}
          labels={{ close: t('Close') }}
          onOpenChange={(next) => {
            if (!next) setPricingOpen(false);
          }}
        >
          <table className="wf-table">
            <thead>
              <tr>
                <th>Model</th>
                <th>Resolution</th>
                <th>Est. Total</th>
                <th>Use Case</th>
              </tr>
            </thead>
            <tbody>
              {DRAMA_AD_MODEL_PRESETS.map((p) => (
                <tr key={p.id}>
                  <td>{p.label}</td>
                  <td>{p.resolution}</td>
                  <td className="wf-mono">${(p.castUsd + p.videoUsd).toFixed(2)}</td>
                  <td>{p.useCase}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal>
      )}

      {cloneOpen && selectedRun && (
        <Modal
          open
          size="sm"
          title={t('Clone Variants')}
          labels={{ close: t('Close') }}
          onOpenChange={(next) => {
            if (!next) setCloneOpen(false);
          }}
          footer={
            <Button
              variant="plain"
              type="button"
              className="wf-btn wf-btn-primary"
              onClick={() =>
                void api
                  .cloneVariants(slug, selectedRun.runId, {
                    count: cloneCount,
                    scenes: ['Warm Daylight Studio', 'Cozy Home Kitchen', 'Modern Street Cafe'],
                    personas: ['Energetic Host', 'Deadpan Friend', 'Enthusiastic Reviewer'],
                    mode: runMode,
                  })
                  .then((created) => {
                    setCloneOpen(false);
                    notify(t('Queued {count} cloned variant(s).', { count: created.length }));
                    return loadAll();
                  })
                  .catch((err) => notify(err instanceof Error ? err.message : String(err), 'error'))
              }
            >
              {t('Generate Variants')}
            </Button>
          }
        >
          <label>
            <div className="wf-muted" style={{ marginBottom: 'var(--od-space-4)' }}>Count (1–20)</div>
            <InputNumber
              min={1}
              max={20}
              className="wf-od-field"
              value={cloneCount}
              onValueChange={(next) => setCloneCount(Math.max(1, Math.min(20, next ?? 1)))}
            />
          </label>
        </Modal>
      )}
    </div>
  );
}
