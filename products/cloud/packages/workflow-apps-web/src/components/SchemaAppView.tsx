import { useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import type { WorkflowAppDefinition, WorkflowAppRunRecord } from '@open-design/workflow-apps-contracts';
import type { createWorkflowAppsClient } from '../lib/api.ts';

interface SchemaAppViewProps {
  readonly app: WorkflowAppDefinition;
  readonly runs: readonly WorkflowAppRunRecord[];
  readonly api: ReturnType<typeof createWorkflowAppsClient>;
  readonly submitting: boolean;
  readonly t: (key: string) => string;
  readonly onSubmit: (title: string, values: Record<string, string>) => Promise<void>;
  readonly onRefresh: () => void;
}

export function SchemaAppView({ app, runs, api, submitting, t, onSubmit, onRefresh }: SchemaAppViewProps) {
  const fields = app.config.fields ?? [];
  const [title, setTitle] = useState(app.config.sampleInput?.title ?? app.name);
  const [values, setValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const f of fields) {
      init[f.key] = app.config.sampleInput?.values?.[f.key] ?? f.defaultValue ?? '';
    }
    return init;
  });

  return (
    <div className="wf-grid" data-queue="true" data-stage="false">
      <section className="wf-pane">
        <div className="wf-pane-head">
          <strong>{app.name}</strong>
        </div>
        <div className="wf-pane-body">
          <div className="wf-muted">{app.subtitle}</div>
          <label>
            <div className="wf-muted" style={{ marginBottom: 4 }}>{t('Script title')}</div>
            <Input className="wf-od-field" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          {fields.map((field) => (
            <label key={field.key}>
              <div className="wf-muted" style={{ marginBottom: 4 }}>{field.label}</div>
              {field.type === 'textarea' ? (
                <textarea
                  className="wf-textarea"
                  value={values[field.key] ?? ''}
                  placeholder={field.placeholder}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                />
              ) : field.type === 'select' ? (
                <select
                  className="wf-select"
                  value={values[field.key] ?? ''}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                >
                  {(field.options ?? []).map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              ) : (
                <Input
                  className="wf-od-field"
                  value={values[field.key] ?? ''}
                  placeholder={field.placeholder}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                />
              )}
            </label>
          ))}
        </div>
        <div className="wf-pane-foot">
          <Button
            variant="plain"
            type="button"
            className="wf-btn wf-btn-primary"
            disabled={submitting}
            onClick={() => void onSubmit(title, values)}
          >
            {submitting ? t('Submitting...') : t('Submit')}
          </Button>
        </div>
      </section>

      <section className="wf-pane">
        <div className="wf-pane-head">
          <strong>{t('24h Queue')} ({runs.length})</strong>
          <Button variant="plain" type="button" className="wf-btn" onClick={onRefresh}>{t('Refresh')}</Button>
        </div>
        <div className="wf-pane-body">
          {runs.map((run) => (
            <div key={run.runId} className="wf-card">
              <div className="wf-between">
                <strong>{run.title}</strong>
                <span className="wf-badge" data-status={run.status}>{run.status}</span>
              </div>
              {run.errorMessage && <div style={{ color: 'var(--wf-danger)' }}>{run.errorMessage}</div>}
              {Object.values(run.state.outputs).map((art) =>
                art.kind === 'video' ? (
                  <video key={art.slot} className="wf-video" controls src={api.artifactUrl(app.slug, run.runId, art.slot)} />
                ) : art.kind === 'image' ? (
                  <img key={art.slot} className="wf-img" alt={art.label} src={api.artifactUrl(app.slug, run.runId, art.slot)} />
                ) : null,
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
