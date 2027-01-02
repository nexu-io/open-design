import { DramaPricingTable, type ComparisonInput } from './DramaPricingTable';
import { Dialog } from '@base-ui/react/dialog';
import './workflowAppsStage.css';
import { Button, buttonClasses, buttonSizes } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import type { WorkflowAppRunRecord } from '../../../shared/workflow-apps';
import { Checkbox } from '../components/ui/Checkbox';
import { useI18n } from '../i18n/I18n';
import { trackV2ElementClicked } from '../motion/trackingV2';
import { RemixIcon } from '../icons/RemixIcons';
import { DramaResilientImage } from './DramaResilientImage';
import {
  buildExportTreePreview,
  distinctRoughCut,
  type PricingComparisonRow,
} from './dramaAdHelpers';
import { workflowExportZipUrl } from './workflowAppsClient';

interface DramaAdModalsProps {
  readonly activeSlug: string;
  readonly selectedRun: WorkflowAppRunRecord | null;
  readonly comparison: ComparisonInput;
  readonly concurrencyLimit: number;
  readonly pricingRows: readonly PricingComparisonRow[];
  readonly exportModalOpen: boolean;
  readonly exportIncludes: readonly string[];
  readonly pricingModalOpen: boolean;
  readonly lightboxUrl: string | null;
  readonly onExportModalOpenChange: (open: boolean) => void;
  readonly onToggleExportInclude: (key: string, enabled: boolean) => void;
  readonly onPricingModalOpenChange: (open: boolean) => void;
  readonly onCloseLightbox: () => void;
}

export function DramaAdModals({
  activeSlug,
  selectedRun,
  comparison,
  concurrencyLimit,
  pricingRows,
  exportModalOpen,
  exportIncludes,
  pricingModalOpen,
  lightboxUrl,
  onExportModalOpenChange,
  onToggleExportInclude,
  onPricingModalOpenChange,
  onCloseLightbox,
}: DramaAdModalsProps) {
  const { t } = useI18n();
  const outputs = selectedRun?.state.outputs;
  const options = !exportModalOpen ? [] : [
    { key: 'clean', label: t('Clean cut clean.mp4 (subtitle-free, editor primary)'), available: outputs?.clean },
    { key: 'raw_clips', label: t('All raw clips (raw_clips/)'), available: selectedRun?.state.shots?.some(shot => outputs?.[shot.slot]) },
    { key: 'film', label: t('Final subtitled reference film.mp4'), available: outputs?.final },
    { key: 'subs', label: t('Timecoded subtitles subs.srt'), available: selectedRun?.state.plan?.srt },
    { key: 'cast', label: t('Character turnaround'), available: outputs?.turnaround },
    { key: 'scene', label: t('Scene image'), available: selectedRun?.state.scene || selectedRun?.input.sceneReference },
    { key: 'script', label: t('Original script'), available: selectedRun?.input.script },
    { key: 'plan', label: t('Director storyboard plan.json'), available: selectedRun?.state.plan },
    { key: 'rough_cut', label: t('Rough Cut'), available: selectedRun && distinctRoughCut(selectedRun) },
  ].filter(item => item.available);
  const selection = exportIncludes.filter(key => options.some(item => item.key === key));
  const exportTreePreview = buildExportTreePreview(selectedRun, selection, t);

  return (
    <>
      <Modal
        open={exportModalOpen && Boolean(selectedRun)}
        onOpenChange={onExportModalOpenChange}
        size="lg"
        className="translate-none od-wa-dialog-popup"
        title={t('Export Editor Handoff Pack (.zip)')}
        labels={{ close: t('Close') }}
        footer={null}
      >
        <div aria-label={t('Export ZIP')} className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
          <div className="od-wa-modal-bd">
            {options.map((item) => {
              const checked = exportIncludes.includes(item.key);
              return (
                <label key={item.key} className="od-wa-check-row">
                  <Checkbox
                    checked={checked}
                    aria-label={item.label}
                    onCheckedChange={(on) => onToggleExportInclude(item.key, on)}
                  />
                  <span>{item.label}</span>
                </label>
              );
            })}
            <pre className="od-wa-code-box">{exportTreePreview}</pre>
          </div>
          <div className="od-wa-modal-ft">
            <span className="od-wa-field-dim">{selectedRun?.title}</span>
            <div className="od-wa-head-actions">
              <Button variant="secondary" size="sm" type="button" onClick={() => onExportModalOpenChange(false)}>
                {t('Cancel')}
              </Button>
              {selectedRun && selection.length > 0 && (
                <a
                  href={workflowExportZipUrl(activeSlug, selectedRun.runId, selection)}
                  className={buttonClasses('primary', buttonSizes.sm)}
                  download
                  onClick={() => {
                    trackV2ElementClicked(
                      {
                        page: 'studio',
                        scene: 'workflows',
                        area: 'modal',
                        element: 'download_export',
                        work_id: selectedRun.runId,
                        option_value: 'zip',
                      },
                      { studio: activeSlug === 'drama-ad' ? 'tv' : 'marketing', workType: 'motion' },
                    );
                    onExportModalOpenChange(false);
                  }}
                >
                  <RemixIcon name="download-2-line" size={13} />
                  <span>{t('Download .zip')}</span>
                </a>
              )}
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={pricingModalOpen}
        onOpenChange={onPricingModalOpenChange}
        size="lg"
        className="translate-none od-wa-dialog-popup od-wa-dialog-popup-wide"
        title={t('Workspace Shared Concurrency & Model Pricing (USD)')}
        labels={{ close: t('Close') }}
        footer={null}
      >
        <div aria-label={t('Compare pricing')} className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
          <div className="od-wa-modal-bd">
            {pricingModalOpen && <DramaPricingTable rows={pricingRows} input={comparison} />}
          </div>
          <div className="od-wa-modal-ft">
            <span className="od-wa-field-dim">
              {t('Workspace concurrency limit: {limit}', { limit: concurrencyLimit })}
            </span>
            <Button variant="primary" size="sm" type="button" onClick={() => onPricingModalOpenChange(false)}>
              {t('Close')}
            </Button>
          </div>
        </div>
      </Modal>

      <Dialog.Root open={Boolean(lightboxUrl)} onOpenChange={(open) => { if (!open) onCloseLightbox(); }}>
        <Dialog.Portal>
          <Dialog.Backdrop className="od-wa-dialog-backdrop" />
          <Dialog.Popup className="od-wa-lightbox-popup" aria-label={t('Zoom preview')}>
            {lightboxUrl && (
              <DramaResilientImage
                src={lightboxUrl}
                alt={t('Zoom preview')}
                className="od-wa-lightbox-img"
                onClick={onCloseLightbox}
              />
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
