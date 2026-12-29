import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';
import { useState } from 'react';
import { estimateDramaVideoUsd, type DramaAdModelPreset, type WorkflowAppRunRecord } from '../../../shared/workflow-apps';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { fmtUsd, runPricingPreset } from './dramaAdHelpers';
import './DramaQueueActions.css';

type Rename = (run: WorkflowAppRunRecord, change: { title: string }) => Promise<boolean>;

export interface QueueActionsProps {
  readonly runs?: readonly WorkflowAppRunRecord[];
  readonly ownerId?: string;
  readonly presets?: readonly DramaAdModelPreset[];
  readonly production?: boolean;
  readonly onRename?: Rename;
  readonly onBatchApprove: () => void | Promise<void>;
}

export function RenameQueueTask({ run, onRename }: { run: WorkflowAppRunRecord; onRename: Rename }) {
  const { t } = useI18n();
  const [name, setName] = useState<string>();
  const [saving, setSaving] = useState(false);
  const title = name?.trim();
  const invalid = !title || title === run.title || title.length > 200;
  async function save() {
    if (saving || invalid || !title) return;
    setSaving(true);
    try {
      if (await onRename(run, { title })) setName(undefined);
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <div className="od-wa-queue-rename">
        <Tooltip label={t('Rename task')} side="top">
          <Button type="button" variant="ghost" size="xs" icon={<RemixIcon name="edit-line" size={14} />}
            aria-label={t('Rename "{name}"', { name: run.title })} onClick={() => setName(run.title)} />
        </Tooltip>
      </div>
      {name !== undefined && (
        <Modal open title={t('Rename task')} labels={{ close: t('Close') }}
          onOpenChange={open => { if (!open && !saving) setName(undefined); }}
          footer={(
            <>
              <Button type="button" variant="outline" disabled={saving} onClick={() => setName(undefined)}>{t('Cancel')}</Button>
              <Button type="button" variant="primary" loading={saving} disabled={invalid} onClick={save}>{t('Save')}</Button>
            </>
          )}>
          <Input autoFocus aria-label={t('Task name')} value={name} onValueChange={setName} maxLength={200}
            disabled={saving} onFocus={event => event.currentTarget.select()}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              void save();
            }} />
        </Modal>
      )}
    </>
  );
}

function quote(run: WorkflowAppRunRecord, presets?: readonly DramaAdModelPreset[]) {
  const preset = runPricingPreset(run, presets);
  const { shots, turnaround, scene } = run.state;
  const pending = shots?.filter(s => s.status === 'pending' && !s.mediaJobId && s.stage !== 'recovery_only') ?? [];
  const price = preset && pending.length && Number.isFinite(preset.shotUsd) && preset.shotUsd >= 0
    ? estimateDramaVideoUsd(preset, pending.length) : undefined;
  return {
    runId: run.runId, workspace: run.workspaceId, owner: run.userId, title: run.title,
    model: preset?.modelId, label: preset?.label, unit: preset?.shotUsd, price,
    cast: turnaround?.version, scene: scene?.version,
    images: [turnaround, scene].map(s => [s?.assetId, s?.versionId]),
    clips: pending.map(s => [s.slot, s.version, s.durationSec]),
  };
}

export function ApproveQueueTasks({
  runs, ownerId, presets, batchBlocked, onBatchApprove,
}: Pick<QueueActionsProps, 'runs' | 'ownerId' | 'presets' | 'onBatchApprove'> & { batchBlocked: boolean }) {
  const { t } = useI18n();
  const rows = runs?.filter(run => ownerId && run.userId === ownerId && run.status === 'awaiting_confirmation')
    .map(run => quote(run, presets)) ?? [];
  if (!rows.length) return null;
  const warning = batchBlocked ? t('Review each image before approving all tasks.')
    : rows.some(row => row.price === undefined) ? t('Price unavailable. Review each task separately.') : undefined;
  return (
    <div className="od-wa-review-banner">
      <span>{warning ?? t('{count} of your tasks await approval', { count: rows.length })}</span>
      {warning ? (
        <Button variant="primary" size="sm" type="button" disabled>{t('Approve all')}</Button>
      ) : (
        // Remount on any change to the order the user reviewed. A blocked
        // preview unmounts the modal even if the next poll restores it.
        <BatchApproval key={JSON.stringify(rows)} rows={rows} onBatchApprove={onBatchApprove} />
      )}
    </div>
  );
}

function BatchApproval({ rows, onBatchApprove }: {
  rows: ReturnType<typeof quote>[];
  onBatchApprove: QueueActionsProps['onBatchApprove'];
}) {
  const { t } = useI18n();
  const total = rows.reduce((sum, row) => sum + row.price!, 0);
  return (
    <Modal title={t('Confirm generation charges')}
      trigger={<Button variant="primary" size="sm" type="button">{t('Approve all')}</Button>}
      labels={{ close: t('Close'), cancel: t('Cancel'), confirm: t('Confirm and generate') }}
      onConfirm={onBatchApprove}>
      <ul className="od-wa-queue-quotes">
        {rows.map(row => (
          <li key={row.runId}>
            <div className="min-w-0">
              <strong>{row.title}</strong>
              <div>{row.label} · {t('{count} clips', { count: row.clips.length })}</div>
              <div>{t('Turnaround')} V{row.cast}{row.scene && <> · {t('Scene image')} V{row.scene}</>}</div>
            </div>
            <span className="tabular-nums">{fmtUsd(row.price!)}</span>
          </li>
        ))}
      </ul>
      <strong>{t('Est. {usd}', { usd: fmtUsd(total) })}</strong>{' '}{t('Actual charges may vary.')}
    </Modal>
  );
}
