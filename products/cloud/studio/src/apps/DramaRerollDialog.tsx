import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { useState } from 'react';
import { dramaShotEditor, MAX_DRAMA_SHOT_EDIT, type DramaShotEdit } from '../../../shared/drama-ad-shot-edit';
import type { Model } from '../../../shared/gateway';
import type { WorkflowAppRunRecord } from '../../../shared/workflow-apps';
import { useI18n } from '../i18n/I18n';
import { dramaVideoWarning, fmtUsd } from './dramaAdHelpers';
import { runVideoSpecs } from './dramaQuoteSpecs';
import { useDramaQuotes, type DramaQuoteSpec } from './useDramaQuotes';

export interface RerollCharge {
  readonly scope: string;
  readonly target: string;
  readonly specs: readonly (DramaQuoteSpec | undefined)[];
  readonly shot?: { index: number; batch: boolean };
}

interface DramaRerollDialogProps {
  readonly run: WorkflowAppRunRecord;
  readonly charge: RerollCharge;
  readonly model: Model | undefined;
  readonly onClose: () => void;
  readonly onConfirm: (edit?: DramaShotEdit) => void;
}

export function DramaRerollDialog({ run, charge, model, onClose, onConfirm }: DramaRerollDialogProps) {
  const { t } = useI18n();
  const shot = charge.shot && !charge.shot.batch
    ? run.state.shots?.find(item => item.index === charge.shot?.index)
    : undefined;
  const { turnaround, plan } = run.state;
  const editor = shot && plan && turnaround && dramaShotEditor(shot, plan);
  const [draft, setDraft] = useState(editor?.text ?? '');
  const prompt = draft.trim();
  const edited = Boolean(editor && prompt !== editor.text);
  const warning = edited && shot ? dramaVideoWarning(model, [shot], t, [], [run.input.aspectRatio ?? '9:16']) : undefined;
  const invalid = edited && (!prompt || draft.length > MAX_DRAMA_SHOT_EDIT || Boolean(warning));
  const specs = edited && shot ? runVideoSpecs(run, model, [{ ...shot, promptEdited: true }]) : charge.specs;
  const seconds = charge.shot && specs.length ? specs.reduce<number | undefined>(
    (sum, spec) => sum !== undefined && spec?.durationSec ? sum + spec.durationSec : undefined, 0,
  ) : undefined;
  const quotes = useDramaQuotes(specs);
  const estimate = specs.length ? quotes.total(specs) : undefined;
  const disabled = invalid || quotes.loading;
  const confirm = () => {
    if (disabled || !quotes.current()) return false;
    onConfirm(edited && shot && turnaround
      ? { slot: shot.slot, version: shot.version, turnaroundVersion: turnaround.version, prompt }
      : undefined);
  };
  return (
    <Modal
      open
      size={editor ? 'lg' : 'md'}
      title={t('Billed again')}
      labels={{ close: t('Close'), cancel: t('Cancel'), confirm: t('Reroll') }}
      onOpenChange={open => { if (!open) onClose(); }}
      onConfirm={confirm}
      footer={(
        <>
          <Button type="button" variant="outline" onClick={onClose}>{t('Cancel')}</Button>
          <Button type="button" variant="primary" disabled={disabled} onClick={confirm}>{t('Reroll')}</Button>
        </>
      )}
    >
      <strong>{run.title}</strong>
      <div>
        {charge.target}
        {seconds !== undefined && <span className="tabular-nums"> · {seconds}s · {run.input.aspectRatio ?? '9:16'}</span>}
      </div>
      {editor && shot && (
        <div className="my-3">
          <label className="block">
            <span className="font-medium">{t('Clip prompt')}</span>
            <textarea
              className="mt-1 block w-full resize-y rounded-lg border border-border bg-(--motion-inset) p-2 text-text-0"
              rows={6}
              aria-invalid={invalid}
              maxLength={MAX_DRAMA_SHOT_EDIT}
              value={draft}
              onChange={event => setDraft(event.target.value)}
            />
          </label>
          <div className="flex justify-between gap-2 text-text-muted">
            <span>{seconds !== undefined && seconds === shot.durationSec && t('Only this clip changes. Dialogue and duration stay the same.')}</span>
            <span className="shrink-0 tabular-nums">{draft.length}/{MAX_DRAMA_SHOT_EDIT}</span>
          </div>
          {warning && <div role="alert">{warning}</div>}
        </div>
      )}
      <div>
        {quotes.loading ? t('Estimating…')
          : estimate === undefined ? t('Estimate unavailable') : t('Est. {usd}', { usd: fmtUsd(estimate) })}
        {' '}{t('Actual charges may vary.')}
      </div>
    </Modal>
  );
}
