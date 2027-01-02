import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useRef, useState } from 'react';
import { briefMarkdown, scriptOutline } from '../../../../shared/scenario-content';
import { scenarioStepPrompt } from '../../../../shared/scenario-prompts';
import { findOutputIteration, type StepIteration } from '../../../../shared/scenario-runs';
import type { ScenarioBriefField } from '../../../../shared/scenarios';
import { MenuItem } from '../../components/ui';
import { CoverPlaceholder } from '../../components/ui/CoverPlaceholder';
import { FieldInput, FieldTextarea } from '../../components/ui/FormField';
import { BriefChoiceField } from './BriefChoiceField';
import { Skeleton } from '../../components/ui/Skeleton';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { gemini4Spotlight } from '../../motion/gemini4Spotlight';
import { gemini4Videos } from '../../motion/gemini4Videos';
import { useIntegrationInfo } from '../../motion/useIntegrationInfo';
import { useMediaCatalog } from '../../motion/useMediaCatalog';
import { briefSnapshot, formatBriefFieldValue } from '../briefVersion';
import { downloadText } from '../scenarioClient';
import type { StepProps } from '../stepContract';
import { cleanBriefForSave, useBriefAutosave } from '../useBriefAutosave';
import type { BriefPreset } from './briefPresets';
import { BriefPromptComposer } from './BriefPromptComposer';
import { StepCapabilityBar, StepMediaOutputs } from './StepCapabilityBar';
import {
  buildStepAgentPrompt,
  computeDiscountSummary,
  copyText,
  extractErrorMessage,
  isScenarioConflictError,
} from './stepUtils';
import { useStepEdits } from './useStepEdits';
import { RiAddLine, RiArrowDownSLine, RiArrowRightSLine, RiCheckLine, RiCheckboxCircleFill, RiCloseLine, RiDownload2Line, RiEqualizerLine, RiExternalLinkLine, RiFileCopyLine, RiMovieLine, RiPlugLine, RiSaveLine, RiSparklingLine, RiVoiceprintLine } from 'open-design-ui/icons';

function initialBriefValues(
  fields: readonly ScenarioBriefField[],
  brief: Record<string, string | string[]> | undefined,
  locale: string,
): Record<string, string | string[]> {
  const next: Record<string, string | string[]> = {};
  for (const field of fields) {
    const existing = brief?.[field.id];
    if (field.kind === 'list' || field.kind === 'multi') {
      next[field.id] = Array.isArray(existing) ? [...existing] : [];
    } else if (typeof existing === 'string') {
      next[field.id] = existing;
    } else if (field.id === 'language') {
      next[field.id] = locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
    } else {
      next[field.id] = '';
    }
  }
  return next;
}

function InspirationPoster({ src, title }: { src: string; title: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <CoverPlaceholder fill />;
  return <img src={src} alt={title} loading="lazy" onError={() => setFailed(true)} />;
}

export function BriefStep({
  scenario,
  step,
  state,
  run,
  active,
  api,
  pool,
  toast,
  briefSaveRef,
  nav,
  renderExportMenu,
  renderIterations,
  renderCapabilityBar,
}: StepProps) {
  const edits = useStepEdits(api, step.id);
  const { t, locale } = useI18n();
  const { info: integration } = useIntegrationInfo();
  const isGemini = scenario.id === 'gemini-4-neon';
  const isBlackFriday = scenario.id === 'black-friday';
  const isAiInfluencer = scenario.id === 'ai-influencer';

  const geminiHub = isGemini ? gemini4Spotlight : null;
  const { catalog: geminiCatalog, failed: geminiCatalogFailed, retry: retryGeminiCatalog } = useMediaCatalog(active && isGemini);

  const { edit, resetBrief, flushBrief: flushBriefSave, flushInBackground, scheduleAutosave } = useBriefAutosave(scenario.briefFields, api, briefSaveRef);
  const [values, setValues] = useState<Record<string, string | string[]>>(() =>
    initialBriefValues(scenario.briefFields, { ...run?.brief, ...edit.retry?.values, ...edit.values }, locale),
  );
  const [editorMode, setEditorMode] = useState<'guided' | 'form'>('guided');
  const [promptsExpanded, setPromptsExpanded] = useState(false);
  const [geminiExpanded, setGeminiExpanded] = useState(false);
  const activeFieldRef = useRef<string | null>(null);
  const latestValuesRef = useRef(values);
  latestValuesRef.current = values;

  // Script state for AI Influencer
  const activeScriptFromRun = useMemo(
    () => (isAiInfluencer
      ? findOutputIteration(state, 'script')?.outputs.find(out => out.type === 'script')?.text ?? ''
      : ''),
    [isAiInfluencer, state],
  );
  const [scriptText, setScriptText] = useState(edits.script ?? activeScriptFromRun);
  const [scriptExpanded, setScriptExpanded] = useState(() => Boolean((edits.script ?? activeScriptFromRun).trim()));

  useEffect(() => {
    if (edits.script === undefined) {
      setScriptText(activeScriptFromRun);
      if (activeScriptFromRun.trim()) {
        setScriptExpanded(true);
      }
    }
  }, [activeScriptFromRun]);

  // Reset form when scenario or run id changes
  const runId = run?.id ?? null;
  const form = useRef({ scenarioId: scenario.id, runId });
  useEffect(() => {
    const previous = form.current;
    form.current = { scenarioId: scenario.id, runId };
    const ownDraft = previous.runId === null && runId === api.draftRunId;
    if (previous.scenarioId === scenario.id && (previous.runId === runId || ownDraft)) return;
    resetBrief();
    delete edits.script;
    setScriptText(activeScriptFromRun);
    setValues(initialBriefValues(scenario.briefFields, run?.brief, locale));
    setPromptsExpanded(false);
    setGeminiExpanded(false);
    setScriptExpanded(Boolean(activeScriptFromRun.trim()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenario.id, runId]);

  // Merge remote brief updates without clobbering active or dirty user inputs
  useEffect(() => {
    if (!run?.brief) return;
    setValues(prev => {
      const next = { ...prev };
      let changed = false;
      for (const field of scenario.briefFields) {
        if (field.id in edit.values || activeFieldRef.current === field.id) continue;
        const remote = edit.retry?.values[field.id] ?? run.brief[field.id];
        if (remote === undefined) continue;
        const prevSerialized = JSON.stringify(prev[field.id] ?? '');
        const nextSerialized = JSON.stringify(remote);
        if (prevSerialized !== nextSerialized) {
          next[field.id] = Array.isArray(remote) ? [...remote] : remote;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [run?.brief, run?.revision, scenario.briefFields, edit.retry]);

  const updateField = (fieldId: string, value: string | string[]) => {
    const next = { ...latestValuesRef.current, [fieldId]: value };
    latestValuesRef.current = next;
    setValues(next);
    scheduleAutosave({ [fieldId]: value });
  };

  const handleApplyPreset = (preset: BriefPreset) => {
    const merged = initialBriefValues(scenario.briefFields, preset.values, locale);
    latestValuesRef.current = merged;
    setValues(merged);
    scheduleAutosave(merged);
    toast.showToast(t('Example applied'), 'info', 'feedback');
  };

  const handleClearAll = () => {
    const cleared = initialBriefValues(scenario.briefFields, {}, locale);
    latestValuesRef.current = cleared;
    setValues(cleared);
    scheduleAutosave(cleared);
  };

  const [savingRevision, setSavingRevision] = useState(false);
  const handleSaveRevision = async () => {
    setSavingRevision(true);
    try {
      await flushBriefSave(true);
      const cleaned = cleanBriefForSave(scenario.briefFields, latestValuesRef.current);
      await api.mutate('brief-revision', 'add_iteration', {
        stepId: step.id,
        iteration: {
          source: 'manual',
          outputs: [{ type: 'brief', values: cleaned }],
        },
      });
      toast.showToast(t('Version saved'), 'info', 'feedback');
    } catch (error) {
      if (!isScenarioConflictError(error)) {
        toast.showToast(extractErrorMessage(error, t('Could not save brief version.')), 'error', 'feedback');
      }
    } finally {
      setSavingRevision(false);
    }
  };

  const restoring = api.busy.has('brief-restore');
  // History renders outside the step and can still have the previous render's handler.
  const revision = useRef(run?.revision);
  revision.current = run?.revision;
  const restoreFocus = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (restoring) return;
    if (document.activeElement === document.body) restoreFocus.current?.focus();
    restoreFocus.current = null;
  }, [restoring]);

  const handleRestoreBrief = async (id: string, savedValues: Record<string, string | string[]>, button: HTMLButtonElement) => {
    if (edit.restore || revision.current === undefined) return;
    edit.restore = { id, revision: revision.current };
    if (document.activeElement === button) restoreFocus.current = button;
    const merged = initialBriefValues(scenario.briefFields, savedValues, locale);
    const retry = edit.retry && 'restoreId' in edit.retry && edit.retry.restoreId === id ? edit.retry : undefined;
    const brief = retry?.values ?? cleanBriefForSave(scenario.briefFields, merged);
    if (!edit.pending && !retry) resetBrief(edit.conflict ? undefined : edit.unanswered);
    const versionBase = edit.versionBase;
    try {
      const result = await api.mutate('brief-restore', 'update_brief', { brief });
      if (edit.versionBase !== versionBase) return;
      resetBrief();
      setValues(initialBriefValues(scenario.briefFields, result?.run?.brief ?? merged, locale));
      toast.showToast(t('Brief restored'), 'info', 'feedback');
    } catch (error) {
      if (!isScenarioConflictError(error)) {
        toast.showToast(extractErrorMessage(error, t('Could not restore brief.')), 'error', 'feedback');
      }
    } finally {
      edit.restore = undefined;
      if (edit.versionBase && edit.versionBase !== versionBase) flushInBackground();
    }
  };

  // Downstream prompts
  const downstreamSteps = useMemo(
    () => scenario.steps
      .filter(s => s.promptTemplate)
      .map(s => ({
        step: s,
        filled: scenarioStepPrompt(scenario, s, values, locale),
        userEdited: Boolean(run?.steps[s.id]?.draft?.promptEdited),
      })),
    [scenario, values, run?.steps, locale],
  );

  const [applyingPrompts, setApplyingPrompts] = useState(false);
  const handleApplyAllPrompts = async () => {
    setApplyingPrompts(true);
    let updatedCount = 0;
    try {
      for (const entry of downstreamSteps) {
        if (entry.userEdited || !entry.filled) continue;
        await api.mutate(`seed-prompt:${entry.step.id}`, 'update_step', {
          stepId: entry.step.id,
          draft: { prompt: entry.filled, promptLocale: locale },
        });
        updatedCount += 1;
      }
      if (updatedCount > 0) {
        toast.showToast(t('Updated prompts for {count} steps', { count: updatedCount }), 'info', 'feedback');
      } else {
        toast.showToast(t('All later steps already have custom prompts.'), 'info', 'feedback');
      }
    } catch (error) {
      if (!isScenarioConflictError(error)) {
        toast.showToast(extractErrorMessage(error, t('Could not apply prompts.')), 'error', 'feedback');
      }
    } finally {
      setApplyingPrompts(false);
    }
  };

  // AI influencer script actions
  const [generatingScript, setGeneratingScript] = useState(false);
  const handleGenerateScriptOutline = async () => {
    setScriptExpanded(true);
    setGeneratingScript(true);
    try {
      const lang = typeof values.language === 'string' && values.language ? values.language : locale;
      const generated = scriptOutline(values, lang);
      setScriptText(generated);
      edits.script = generated;
      await api.mutate('brief-script-outline', 'add_iteration', {
        stepId: step.id,
        iteration: {
          source: 'local',
          outputs: [{ type: 'script', text: generated }],
        },
      });
      if (edits.script === generated) delete edits.script;
      toast.showToast(t('Script outline generated'), 'info', 'feedback');
    } catch (error) {
      if (!isScenarioConflictError(error)) {
        toast.showToast(extractErrorMessage(error, t('Could not generate script outline.')), 'error', 'feedback');
      }
    } finally {
      setGeneratingScript(false);
    }
  };

  const [savingScript, setSavingScript] = useState(false);
  const handleSaveScript = async () => {
    const trimmed = scriptText.trim();
    if (!trimmed) return;
    setSavingScript(true);
    try {
      await api.mutate('brief-script-save', 'add_iteration', {
        stepId: step.id,
        iteration: {
          source: 'manual',
          outputs: [{ type: 'script', text: trimmed }],
        },
      });
      if (edits.script === scriptText) delete edits.script;
      toast.showToast(t('Script saved'), 'info', 'feedback');
    } catch (error) {
      if (!isScenarioConflictError(error)) {
        toast.showToast(extractErrorMessage(error, t('Could not save script.')), 'error', 'feedback');
      }
    } finally {
      setSavingScript(false);
    }
  };

  const briefStepPrompt = useMemo(() => {
    const parts = [
      typeof values.productName === 'string' ? values.productName.trim() : '',
      typeof values.personaName === 'string' ? values.personaName.trim() : '',
      typeof values.concept === 'string' ? values.concept.trim() : '',
      typeof values.idea === 'string' ? values.idea.trim() : '',
      typeof values.visualStyle === 'string' ? values.visualStyle.trim() : '',
    ].filter(Boolean);
    return parts.join(' — ');
  }, [values]);

  const handleCopyScriptHandoff = async () => {
    let ensuredRun = run;
    if (!ensuredRun) {
      try {
        ensuredRun = await api.ensureRun();
      } catch {
        ensuredRun = null;
      }
    }
    const base = buildStepAgentPrompt(scenario, ensuredRun, {
      stepId: step.id,
      stepPrompt: briefStepPrompt || undefined,
      locale,
      integration,
    });
    const prompt = `${base}\n\nFocus on writing a tight, natural spoken episode script and save it via openmotion_assets_use action=scenario command=add_iteration (stepId=${step.id}, outputs=[{ type: "script", text }]).`;
    const ok = await copyText(prompt);
    toast.showToast(
      ok ? t('Copied. Paste into your Agent.') : t('Could not copy to clipboard.'),
      ok ? 'info' : 'error',
      'feedback',
    );
  };

  // Black Friday live discount badge
  const discountSummary = useMemo(
    () => (isBlackFriday ? computeDiscountSummary(values.originalPrice, values.salePrice, values.discountPercent) : null),
    [isBlackFriday, values.originalPrice, values.salePrice, values.discountPercent],
  );

  // Gemini 4 Neon availability & inspiration
  const geminiInspiration = useMemo(
    () => gemini4Videos.slice(0, 8),
    [],
  );
  const geminiServedModels = useMemo(() => {
    if (!geminiHub || !geminiCatalog) return [];
    return geminiCatalog.models.filter(
      model => geminiHub.modelPattern.test(model.id) || geminiHub.modelPattern.test(model.modelId),
    );
  }, [geminiHub, geminiCatalog]);
  const geminiProvider = useMemo(
    () => (geminiHub ? geminiCatalog?.status.providers.find(p => p.id === geminiHub.provider) : undefined),
    [geminiHub, geminiCatalog],
  );

  // Step export actions
  const handleCopyBrief = async () => {
    const md = briefMarkdown(scenario, values);
    const ok = await copyText(md);
    toast.showToast(ok ? t('Brief copied') : t('Could not copy to clipboard.'), ok ? 'info' : 'error', 'feedback');
  };

  const handleDownloadBrief = () => {
    downloadText('brief.md', briefMarkdown(scenario, values), 'text/markdown;charset=utf-8');
    toast.showToast(t('Downloaded brief.md'), 'info', 'feedback');
  };

  const exportMenuExtras = (
    <>
      <MenuItem icon={<RiFileCopyLine size={14} />} onClick={() => void handleCopyBrief()}>
        {t('Copy brief')}
      </MenuItem>
      <MenuItem icon={<RiDownload2Line size={14} />} onClick={handleDownloadBrief}>
        {t('Download brief.md')}
      </MenuItem>
    </>
  );

  const hasSourceUrl = typeof values.pageUrl === 'string' && values.pageUrl.trim().length > 0;

  const renderField = (field: ScenarioBriefField) => {
    const raw = values[field.id];
    const stringVal = typeof raw === 'string' ? raw : '';
    const arrayVal = Array.isArray(raw) ? raw : [];
    const effectiveRequired = Boolean(field.required && !hasSourceUrl);
    const missingRequired = Boolean(effectiveRequired && (field.kind === 'list' || field.kind === 'multi' ? arrayVal.length === 0 : !stringVal.trim()));

    const sharedInputProps = {
      id: `brief-${scenario.id}-${field.id}`,
      value: stringVal,
      maxLength: field.maxLength,
      placeholder: field.placeholder ? t(field.placeholder) : undefined,
      required: effectiveRequired,
      onFocus: () => { activeFieldRef.current = field.id; },
      onBlur: () => {
        activeFieldRef.current = null;
        flushInBackground();
      },
      onChange: (e: { target: { value: string } }) => updateField(field.id, e.target.value),
    };

    return (
      <div key={field.id} className="om-step-field" data-brief-field={field.id}>
        <div className="om-step-field-label-row">
          <label className="om-step-field-label" htmlFor={sharedInputProps.id}>
            {t(field.label)}
            {effectiveRequired && <span className="om-step-required" aria-hidden="true">*</span>}
          </label>
          {missingRequired && <span className="om-step-field-hint">{t('Required')}</span>}
        </div>

        {field.kind === 'textarea' && (
          <FieldTextarea {...sharedInputProps} className="om-step-textarea" rows={3} />
        )}

        {(field.kind === 'text' || field.kind === 'url' || field.kind === 'price') && (
          <FieldInput {...sharedInputProps} className="om-step-input" type={field.kind === 'url' ? 'url' : 'text'} />
        )}

        {(field.kind === 'select' || field.kind === 'multi') && (
          <BriefChoiceField field={field} stringVal={stringVal} arrayVal={arrayVal} t={t} onUpdate={updateField} />
        )}

        {field.kind === 'list' && (
          <div className="om-step-list-field">
            {(arrayVal.length ? arrayVal : ['']).map((entry, idx) => (
              <div key={idx} className="om-step-list-row">
                <FieldInput
                  className="om-step-input"
                  value={entry}
                  maxLength={field.maxLength}
                  placeholder={field.placeholder ? t(field.placeholder) : undefined}
                  aria-label={`${t(field.label)} ${idx + 1}`}
                  onFocus={() => { activeFieldRef.current = field.id; }}
                  onBlur={() => { activeFieldRef.current = null; }}
                  onChange={e => {
                    const next = arrayVal.length ? [...arrayVal] : [''];
                    next[idx] = e.target.value;
                    updateField(field.id, next);
                  }}
                />
                {arrayVal.length > 1 && (
                  <Button
                    size="xs" className="size-ctl-sm"
                    variant="ghost"
                    aria-label={t('Remove item')}
                    icon={<RiCloseLine size={14} />}
                    onClick={() => {
                      const next = arrayVal.filter((_, i) => i !== idx);
                      updateField(field.id, next);
                    }}
                  />
                )}
              </div>
            ))}
            {arrayVal.length < 5 && (
              <Button
                variant="ghost"
                size="xs"
                icon={<RiAddLine size={14} />}
                onClick={() => updateField(field.id, [...(arrayVal.length ? arrayVal : ['']), ''])}
              >
                {t('Add item')}
              </Button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <fieldset
      className="om-step-body"
      data-step-body="brief"
      disabled={restoring}
      aria-busy={restoring}
      inert={api.busy.has('create-new-run')}
    >
      {renderExportMenu(exportMenuExtras)}

      {editorMode === 'guided' ? (
        <BriefPromptComposer
          scenario={scenario}
          values={values}
          discountBadge={isBlackFriday ? discountSummary?.label : undefined}
          savingRevision={savingRevision}
          autosaving={api.busy.has('brief-autosave')}
          onUpdateField={updateField}
          onFocusField={fieldId => {
            activeFieldRef.current = fieldId;
            if (fieldId === null) {
              flushInBackground();
            }
          }}
          onApplyPreset={handleApplyPreset}
          onClearAll={handleClearAll}
          onSaveRevision={() => void handleSaveRevision()}
          onSwitchToForm={() => setEditorMode('form')}
        />
      ) : (
        <section className="om-step-card om-brief-form-card" data-brief-composer="form" aria-label={t('Brief details')}>
          <div className="om-brief-composer-head">
            <div className="om-step-toolbar-group">
              <Button
                variant="ghost"
                size="xs"
                icon={<RiSaveLine size={14} />}
                loading={savingRevision}
                onClick={() => void handleSaveRevision()}
              >
                {t('Save version')}
              </Button>
              {api.busy.has('brief-autosave') && (
                <span className="om-step-muted">{t('Saving…')}</span>
              )}
            </div>
            <div className="om-brief-composer-head-actions">
              {isBlackFriday && discountSummary && (
                <span className="om-step-badge om-step-badge--accent" data-discount-badge="true">
                  {discountSummary.label}
                </span>
              )}
              <div className="om-step-segmented" role="group" aria-label={t('Brief editor mode')}>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-pressed={false}
                  icon={<RiSparklingLine size={13} />}
                  onClick={() => setEditorMode('guided')}
                >
                  {t('Fill in the blanks')}
                </Button>
                <Button
                  variant="secondary"
                  size="xs"
                  aria-pressed={true}
                  icon={<RiEqualizerLine size={13} />}
                  onClick={() => {}}
                >
                  {t('All fields')}
                </Button>
              </div>
            </div>
          </div>
          <div className="om-step-form-grid">
            {scenario.briefFields.map(renderField)}
          </div>
        </section>
      )}

      {isAiInfluencer && (
        <section className="om-step-disclosure" data-script-disclosure="true" aria-label={t('Episode script')}>
          <div className="om-step-disclosure-row">
            <Button
              variant="ghost"
              size="xs"
              className="om-step-disclosure-trigger"
              aria-expanded={scriptExpanded}
              icon={(scriptExpanded ? <RiArrowDownSLine size={14} /> : <RiArrowRightSLine size={14} />)}
              onClick={() => setScriptExpanded(prev => !prev)}
            >
              <span>
                {t('Episode script')} · {scriptExpanded ? t('Hide script') : t('Write or generate script')}
              </span>
            </Button>
            {!scriptExpanded && (
              <Button
                variant="ghost"
                size="xs"
                icon={<RiSparklingLine size={14} />}
                loading={generatingScript}
                onClick={() => void handleGenerateScriptOutline()}
              >
                {t('Generate script outline')}
              </Button>
            )}
          </div>
          {scriptExpanded && (
            <div className="om-step-disclosure-body om-step-disclosure-panel">
              <div className="om-step-section-head">
                <div className="om-brief-composer-lead">
                  <span className="om-brief-composer-icon" data-tone="audio" aria-hidden="true">
                    <RiVoiceprintLine size={16} />
                  </span>
                  <div>
                    <h3 className="om-step-section-title">{t('Episode script')}</h3>
                    <p className="om-step-muted">{t('Used automatically as the speech prompt in the voiceover step.')}</p>
                  </div>
                </div>
                <div className="om-step-toolbar-group">
                  <Button
                    variant="secondary"
                    size="xs"
                    icon={<RiSparklingLine size={14} />}
                    loading={generatingScript}
                    onClick={() => void handleGenerateScriptOutline()}
                  >
                    {t('Generate script outline')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    icon={<RiPlugLine size={14} />}
                    onClick={() => void handleCopyScriptHandoff()}
                  >
                    {t('Write script via MCP')}
                  </Button>
                </div>
              </div>
              <FieldTextarea
                className="om-step-textarea"
                rows={6}
                aria-label={t('Episode script')}
                placeholder={t('Generate an outline or write your spoken script here.')}
                value={scriptText}
                onChange={e => {
                  edits.script = e.target.value;
                  setScriptText(e.target.value);
                }}
              />
              <div className="om-step-actions-end">
                <Button
                  variant="secondary"
                  size="xs"
                  icon={<RiSaveLine size={14} />}
                  loading={savingScript}
                  disabled={!scriptText.trim()}
                  onClick={() => void handleSaveScript()}
                >
                  {t('Save script version')}
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      {(() => {
        const capabilityNode = (
          <StepCapabilityBar
            scenario={scenario}
            step={step}
            state={state}
            run={run}
            active={active}
            api={api}
            pool={pool}
            toast={toast}
            nav={nav}
            stepPrompt={briefStepPrompt}
            allowQuickMedia
            compact
          />
        );
        return renderCapabilityBar ? renderCapabilityBar(capabilityNode) : capabilityNode;
      })()}

      {isGemini && geminiHub && (
        <section className="om-step-disclosure" data-gemini-disclosure="true" aria-label={t('Gemini 4 availability')}>
          <div className="om-step-disclosure-row">
            <Button
              variant="ghost"
              size="xs"
              className="om-step-disclosure-trigger"
              aria-expanded={geminiExpanded}
              icon={(geminiExpanded ? <RiArrowDownSLine size={14} /> : <RiArrowRightSLine size={14} />)}
              onClick={() => setGeminiExpanded(prev => !prev)}
            >
              <span>
                {t('Gemini 4 & Neon inspiration')} · {geminiExpanded ? t('Hide details') : t('View details')}
              </span>
            </Button>
            {geminiCatalogFailed ? (
              <span className="om-step-badge" data-gemini-status="error">
                {t('Could not check model availability.')}
              </span>
            ) : geminiCatalog ? (
              <span
                className="om-step-badge"
                data-status={geminiServedModels.length > 0 ? 'done' : undefined}
                data-gemini-status="true"
              >
                {geminiServedModels.length > 0
                  ? t('{count} Gemini 4 models ready', { count: geminiServedModels.length })
                  : geminiProvider?.available
                    ? t('Gemini connected')
                    : t('Not configured')}
              </span>
            ) : null}
          </div>
          {geminiExpanded && (
            <div className="om-step-disclosure-body">
              <div className="om-step-disclosure-panel">
                <div className="om-step-section-head">
                  <div className="om-brief-composer-lead">
                    <span className="om-brief-composer-icon" data-tone="video" aria-hidden="true">
                      <RiSparklingLine size={16} />
                    </span>
                    <div>
                      <h3 className="om-step-section-title">{t('Gemini 4 availability')}</h3>
                      <p className="om-step-muted">{t(geminiHub.summary)}</p>
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="xs"
                    icon={<RiPlugLine size={14} />}
                    onClick={() => nav.openProviders('gemini')}
                  >
                    {t('Connect Gemini')}
                  </Button>
                </div>
                {geminiCatalogFailed ? (
                  <div className="om-step-inline-error">
                    <span>{t('Could not check model availability.')}</span>
                    <Button variant="ghost" size="xs" onClick={retryGeminiCatalog}>{t('Retry')}</Button>
                  </div>
                ) : !geminiCatalog ? (
                  <Skeleton className="om-step-availability-skeleton" />
                ) : geminiServedModels.length > 0 ? (
                  <div className="om-step-status-row">
                    <RiCheckboxCircleFill size={16} />
                    <span>{t('{count} Gemini 4 models ready', { count: geminiServedModels.length })}</span>
                  </div>
                ) : (
                  <p className="om-step-muted">
                    {geminiProvider?.available
                      ? t('Gemini provider is connected. {model} appears here once your key has access.', { model: geminiHub.modelName })
                      : t('{model} is not configured yet. Connect Gemini or send the brief to your Agent.', { model: geminiHub.modelName })}
                  </p>
                )}
              </div>

              <div className="om-step-section" aria-label={t('Gemini 4 Neon inspiration')}>
                <div className="om-step-section-head">
                  <div className="om-brief-composer-lead">
                    <span className="om-brief-composer-icon" data-tone="video" aria-hidden="true">
                      <RiMovieLine size={16} />
                    </span>
                    <div>
                      <h3 className="om-step-section-title">{t('Gemini 4 Neon inspiration')}</h3>
                      <p className="om-step-muted">{t('Explore community code animations in the Gemini 4 hub.')}</p>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="xs"
                    icon={<RiExternalLinkLine size={14} />}
                    onClick={() => nav.openModelHub('gemini-4')}
                  >
                    {t('Open Gemini 4 hub')}
                  </Button>
                </div>
                <div className="om-step-inspiration-rail">
                  {geminiInspiration.map(video => (
                    <Button
                      key={video.id}
                      variant="plain"
                      type="button"
                      className="om-step-inspiration-card"
                      onClick={() => nav.openModelHub('gemini-4')}
                    >
                      <span className="om-step-inspiration-thumb">
                        <InspirationPoster src={video.poster} title={video.title} />
                      </span>
                      <span className="om-step-inspiration-copy">
                        <strong>{video.title}</strong>
                        <small>{video.authorName} · {video.variant}</small>
                      </span>
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {downstreamSteps.length > 0 && (
        <section className="om-step-disclosure" aria-label={t('Step prompts')}>
          <Button
            variant="ghost"
            size="xs"
            className="om-step-disclosure-trigger"
            aria-expanded={promptsExpanded}
            icon={(promptsExpanded ? <RiArrowDownSLine size={14} /> : <RiArrowRightSLine size={14} />)}
            onClick={() => setPromptsExpanded(prev => !prev)}
          >
            <span>
              {t('Later steps use this brief automatically')} · {promptsExpanded ? t('Hide prompts') : t('View prompts')}
            </span>
          </Button>
          {promptsExpanded && (
            <div className="om-step-disclosure-body">
              <div className="om-step-prompt-list">
                {downstreamSteps.map(({ step: target, filled, userEdited }) => (
                  <div key={target.id} className="om-step-prompt-row">
                    <div className="om-step-prompt-meta">
                      <span className="om-step-inline-icon" data-step-type={target.type} aria-hidden="true">
                        <RemixIcon name={target.icon} size={14} />
                      </span>
                      <strong>{t(target.title)}</strong>
                      {userEdited && <span className="om-step-badge">{t('Edited')}</span>}
                    </div>
                    <p className="om-step-prompt-preview">{filled || t('Fill brief fields to seed this prompt.')}</p>
                  </div>
                ))}
              </div>
              <div className="om-step-disclosure-actions">
                <Button
                  variant="secondary"
                  size="xs"
                  icon={<RiCheckLine size={14} />}
                  loading={applyingPrompts}
                  onClick={() => void handleApplyAllPrompts()}
                >
                  {t('Apply to all steps')}
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      {state.iterations.length > 0 && renderIterations({
        renderOutput: (iteration: StepIteration) => {
          const savedBrief = briefSnapshot(iteration);
          const scriptOut = iteration.outputs.find(
            (out): out is { type: 'script'; text: string } => out.type === 'script',
          );
          if (savedBrief) {
            const listFormat = new Intl.ListFormat(locale, { style: 'short', type: 'unit' });
            const entries = scenario.briefFields
              .flatMap(field => {
                const value = formatBriefFieldValue(field, savedBrief[field.id], t, listFormat);
                return value ? [t('{label}: {value}', { label: t(field.label), value })] : [];
              })
              .slice(0, 3);
            return (
              <div className="om-step-iter-text">
                <p>{entries.join(' · ') || t('Empty brief snapshot')}</p>
                <Button
                  variant="ghost"
                  size="xs"
                  loading={edit.restore?.id === iteration.id}
                  disabled={Boolean(edit.restore)}
                  onClick={event => void handleRestoreBrief(iteration.id, savedBrief, event.currentTarget)}
                >
                  {t('Restore')}
                </Button>
              </div>
            );
          }
          if (scriptOut) {
            return (
              <div className="om-step-iter-text">
                <p>{scriptOut.text.slice(0, 180)}{scriptOut.text.length > 180 ? '…' : ''}</p>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setScriptText(scriptOut.text);
                    delete edits.script;
                    setScriptExpanded(true);
                  }}
                >
                  {t('Load script')}
                </Button>
              </div>
            );
          }
          return (
            <StepMediaOutputs iteration={iteration} pool={pool} fallback={t('Version')} />
          );
        },
      })}
    </fieldset>
  );
}
