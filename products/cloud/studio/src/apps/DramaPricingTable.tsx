import { useMemo } from 'react';
import { dramaDurationTarget } from '../../../shared/drama-ad-target';
import type { Model } from '../../../shared/gateway';
import { MAX_BATCH_ITEMS } from '../../../shared/workflow-apps';
import { useI18n } from '../i18n/I18n';
import {
  analyzeDraft, clipSummary, fmtUsd, productPhotoWarning, targetDurationWarning,
  type DramaAspectRatio, type PlannedDraft, type PricingComparisonRow,
} from './dramaAdHelpers';
import { clipPrices, draftSpecs } from './dramaDraftPrices';
import { shouldGenerateScene, visualWarning } from './dramaProduction';
import { useDramaQuotes } from './useDramaQuotes';

export interface ComparisonInput {
  image?: Model;
  ratio: DramaAspectRatio;
  production: boolean;
  hasScripts: boolean;
  plan: (model: Model) => readonly PlannedDraft[];
}

// No script yet. Compare an explicitly labelled example, using each model's
// supported durations. This virtual draft never enters the user's editor.
function example(model: Model, input: ComparisonInput): PlannedDraft {
  const draft = analyzeDraft({ id: 'example', script: '', title: '', selected: true, aspectRatio: input.ratio });
  const target = dramaDurationTarget(30, model);
  const nearest = typeof target.issue === 'object' ? target.issue.suggestedSec : undefined;
  const durations = nearest ? dramaDurationTarget(nearest, model).durations : target.durations;
  const shots = durations.map(durationSec => ({ durationSec, lines: [] }));
  return { ...draft, plan: { ...draft.plan, shots },
    generateScene: input.production && shouldGenerateScene(draft, input.image, model) };
}

export function DramaPricingTable({ rows, input }: {
  rows: readonly PricingComparisonRow[];
  input: ComparisonInput;
}) {
  const { t } = useI18n();
  const plans = useMemo(() => rows.map(row => {
    const model = row.model;
    if (!model || model.source !== 'live') return { row };
    const drafts = input.hasScripts ? input.plan(model).filter(draft => draft.selected && draft.script.trim())
      : [example(model, input)];
    if (!drafts.length || drafts.length > MAX_BATCH_ITEMS || drafts.some(draft => !draft.plan.shots.length) ||
      targetDurationWarning(drafts, t) ||
      productPhotoWarning(drafts, input.image, model, t) || visualWarning(drafts, input.production, input.image, t)) return { row };
    return { row, specs: draftSpecs(drafts, input.image, model), summary: clipSummary(drafts.flatMap(d => d.plan.shots), t) };
  }), [rows, input, t]);
  const quotes = useDramaQuotes(plans.flatMap(plan => plan.specs?.all ?? []));
  const unavailable = quotes.loading ? t('Estimating…') : t('Estimate unavailable');
  return (
    <div className="od-wa-price-wrap">
      <div className="od-wa-field-dim">
        {input.hasScripts ? t('Based on selected scripts. Totals include newly generated images.')
          : t('Example near 30s · {ratio}. Totals include newly generated images.', { ratio: input.ratio })}
        {' '}{t('Actual charges may vary.')}
      </div>
      <table className="od-wa-price-tbl">
        <thead><tr>
          <th scope="col">{t('Video engine')}</th>
          <th scope="col">{t('Est. per clip')}</th>
          <th scope="col">{input.hasScripts ? t('Est. per batch') : t('Est. per ad')}</th>
        </tr></thead>
        <tbody>
          {plans.map(({ row, specs, summary }) => {
            const total = specs && quotes.total(specs.all);
            const range = specs && clipPrices(specs.clips, quotes);
            return (
              <tr key={row.key} className={row.isSelected ? 'od-wa-price-row-active' : undefined}>
                <td>
                  <strong>{row.translateLabel ? t(row.label) : row.label}</strong>
                  {row.description && <div className="od-wa-field-dim">{row.description}</div>}
                  {summary && <div className="od-wa-field-dim">{summary}</div>}
                </td>
                <td>{range ?? '—'}</td>
                <td>{total === undefined ? <span className="od-wa-field-dim">{unavailable}</span>
                  : <span className="od-wa-mono">{fmtUsd(total)}</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
