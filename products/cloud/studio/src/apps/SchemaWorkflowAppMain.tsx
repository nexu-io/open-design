import { useContext, useEffect } from 'react';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import type { WorkflowAppDefinition, WorkflowAppRunRecord } from '../../../shared/workflow-apps';
import { Select } from '../components/ui/Select';
import { RouteBriefsContext, useUnsentContent } from '../motion/unsentContent';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { getRunStatusLabel, statusTagClass } from './dramaAdHelpers';
import { workflowArtifactDownloadUrl } from './workflowAppsClient';

interface SchemaWorkflowAppMainProps {
  readonly activeSlug: string;
  readonly activeApp: WorkflowAppDefinition;
  readonly formTitle: string;
  readonly formValues: Readonly<Record<string, string>>;
  readonly runs: readonly WorkflowAppRunRecord[];
  readonly submitting: boolean;
  readonly onFormTitleChange: (value: string) => void;
  readonly onFormValueChange: (key: string, value: string) => void;
  readonly onSubmit: () => void;
  readonly onRefresh: () => void;
}

export function SchemaWorkflowAppMain({
  activeSlug,
  activeApp,
  formTitle,
  formValues,
  runs,
  submitting,
  onFormTitleChange,
  onFormValueChange,
  onSubmit,
  onRefresh,
}: SchemaWorkflowAppMainProps) {
  const { t } = useI18n();
  const workflows = useContext(RouteBriefsContext)?.workflows;
  const draft = workflows?.get(activeSlug);
  const { fields, sampleInput } = activeApp.config;
  const initialTitle = sampleInput?.title ?? activeApp.name;
  function hasEdits(title: string, values: Readonly<Record<string, string>>) {
    if (title.trim() && title.trim() !== initialTitle.trim()) return true;
    return fields?.some(field => {
      const value = values[field.key]?.trim();
      return field.type !== 'select' && value && value !== (sampleInput?.values?.[field.key] ?? field.defaultValue ?? '').trim();
    }) ?? false;
  }
  useUnsentContent(() => hasEdits(formTitle, formValues));
  function remember(title: string, values: Readonly<Record<string, string>>) {
    if (hasEdits(title, values)) workflows?.set(activeSlug, { title, values });
    else workflows?.delete(activeSlug);
  }
  function updateValue(key: string, value: string) {
    remember(formTitle, { ...formValues, [key]: value });
    onFormValueChange(key, value);
  }
  // Wait for the workbench to install the app's defaults before restoring edits.
  useEffect(() => {
    if (!draft || formTitle !== initialTitle || activeApp.slug !== activeSlug) return;
    if (draft.title !== formTitle) onFormTitleChange(draft.title);
    for (const { key } of fields ?? []) {
      const value = draft.values[key];
      if (value !== undefined && value !== formValues[key]) onFormValueChange(key, value);
    }
  }, [draft, initialTitle, activeApp.slug, activeSlug, fields, formTitle, formValues, onFormTitleChange, onFormValueChange]);

  return (
    <main className="od-wa-generic-main">
      <div className="od-wa-generic-grid">
        <section className="od-wa-card">
          <h1 className="od-wa-heading">{t(activeApp.headline)}</h1>
          <p className="od-wa-subtitle">{t(activeApp.subtitle)}</p>

          {activeApp.uiMode === 'design_share' && activeApp.designShareSlug && (
            <iframe
              title={activeApp.name}
              src={`/design-shares/${encodeURIComponent(activeApp.designShareSlug)}`}
              className="od-wa-design-frame"
              sandbox="allow-scripts allow-forms allow-downloads"
            />
          )}

          <div className="od-wa-field-group">
            <label className="od-wa-field-lbl" htmlFor="od-wa-run-title">
              {t('Run title')}
            </label>
            <Input
              id="od-wa-run-title"
              type="text"
              size="default"
              className="od-wa-input-text"
              inputClassName="px-0"
              value={formTitle}
              onChange={(e) => { remember(e.target.value, formValues); onFormTitleChange(e.target.value); }}
              placeholder={t(activeApp.name)}
            />
          </div>

          {(activeApp.config.fields ?? []).map((field) => (
            <div key={field.key} className="od-wa-field-group">
              <label className="od-wa-field-lbl" htmlFor={`od-wa-field-${field.key}`}>
                {t(field.label)}
              </label>
              {field.type === 'select' ? (
                <Select
                  label={t(field.label)}
                  value={formValues[field.key] ?? ''}
                  options={(field.options ?? []).map((opt) => ({
                    value: opt.value,
                    label: t(opt.label),
                  }))}
                  onCommit={(next) => updateValue(field.key, next)}
                />
              ) : field.type === 'textarea' ? (
                <textarea
                  id={`od-wa-field-${field.key}`}
                  className="od-wa-textarea-sm"
                  value={formValues[field.key] ?? ''}
                  placeholder={field.placeholder ? t(field.placeholder) : undefined}
                  onChange={(e) => updateValue(field.key, e.target.value)}
                />
              ) : (
                <Input
                  id={`od-wa-field-${field.key}`}
                  type="text"
                  size="default"
                  className="od-wa-input-text"
                  inputClassName="px-0"
                  value={formValues[field.key] ?? ''}
                  placeholder={field.placeholder ? t(field.placeholder) : undefined}
                  onChange={(e) => updateValue(field.key, e.target.value)}
                />
              )}
            </div>
          ))}

          <div className="od-wa-field-group">
            <Button
              variant="primary"
              size="lg"
              type="button"
              className="od-wa-cta-full"
              loading={submitting}
              icon={<RemixIcon name="sparkling-line" size={15} />}
              disabled={submitting}
              onClick={onSubmit}
            >
              {submitting ? t('Submitting...') : t('Run in cloud')}
            </Button>
          </div>
        </section>

        <section className="od-wa-card">
          <div className="od-wa-tray-hd">
            <span>{t('Cloud Runs ({count})', { count: runs.length })}</span>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              icon={<RemixIcon name="refresh-line" size={13} />}
              onClick={onRefresh}
            >
              {t('Refresh')}
            </Button>
          </div>
          <div className="od-wa-q-list">
            {runs.map((run) => (
              <div key={run.runId} className="od-wa-trace-item">
                <div className="od-wa-foot-row">
                  <strong>{run.title}</strong>
                  <span className={statusTagClass(run.status)}>{getRunStatusLabel(run.status, t)}</span>
                </div>
                <div className="od-wa-dl-row">
                  {Object.values(run.state.outputs).map((art) => (
                    <a
                      key={art.slot}
                      href={workflowArtifactDownloadUrl(activeSlug, run.runId, art.slot, true)}
                      className="od-wa-dl-link"
                      download
                    >
                      <RemixIcon name="download-2-line" size={12} />
                      <span>{t(art.label)}</span>
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
