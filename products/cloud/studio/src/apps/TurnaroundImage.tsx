import { createContext, useContext, useState, type ReactNode } from 'react';
import { DramaResilientImage } from './DramaResilientImage';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { WorkflowAppRunRecord, WorkflowAppTurnaroundVersion } from '../../../shared/workflow-apps';
import { useI18n } from '../i18n/I18n';
import { publicUrl } from '../utils/publicBase';

type Sheet = Pick<WorkflowAppTurnaroundVersion, 'assetId' | 'versionId' | 'url'>;
type Run = Pick<WorkflowAppRunRecord, 'runId' | 'state' | 'status'> & Partial<Pick<WorkflowAppRunRecord, 'input'>>;
type View = 'preview' | 'queue';
type ReviewStatus = 'preview-error' | 'queue-error' | 'preview-ready';

const ImageReview = createContext<{
  batchBlocked: boolean;
  blocked: (run: Run) => boolean;
  report: (key: string, view: View, failed: boolean) => void;
}>({ batchBlocked: false, blocked: () => false, report: () => {} });

export const useImageReview = () => useContext(ImageReview);

function reviewKey(run: Run) {
  return run.runId + ':' + run.state.turnaround?.version;
}

export function TurnaroundReview({ runs, children }: { runs: readonly Run[]; children: ReactNode }) {
  const [reviews, setReviews] = useState<ReadonlyMap<string, ReviewStatus>>(new Map());
  const blocked = (run: Run) => {
    const status = reviews.get(reviewKey(run));
    return !sheetUrl(run.state.turnaround) || status === 'queue-error' || status === 'preview-error';
  };
  const batchBlocked = runs.some(run => run.status === 'awaiting_confirmation' && blocked(run));
  const report = (key: string, view: View, failed: boolean) => {
    setReviews(previous => {
      const status = previous.get(key);
      // A late thumbnail result must never override the full preview shown for approval.
      if (view === 'queue' && (status === 'preview-error' || status === 'preview-ready')) return previous;
      const result = view === 'preview' ? (failed ? 'preview-error' : 'preview-ready') : (failed ? 'queue-error' : undefined);
      if (status === result) return previous;
      const next = new Map(previous);
      if (result) next.set(key, result);
      else next.delete(key);
      return next;
    });
  };
  return <ImageReview.Provider value={{ batchBlocked, blocked, report }}>{children}</ImageReview.Provider>;
}

function sheetUrl(sheet?: Sheet): string | undefined {
  if (sheet?.assetId && sheet.versionId) return assetMediaUrl(sheet.assetId, sheet.versionId);
  return sheet?.url;
}

interface TurnaroundImageProps {
  run: Run;
  sheet?: Sheet;
  version?: number;
  label?: string;
  onZoom?: (url: string) => void;
}

export function TurnaroundImage({ run, sheet, version, label, onZoom }: TurnaroundImageProps) {
  const { report } = useImageReview();
  const { t } = useI18n();
  const original = sheetUrl(sheet);
  if (!original) {
    return onZoom
      ? <div className="od-wa-stage-empty" role="status">{t('Image failed to load')}</div>
      : <span className="od-wa-mono">{run.input?.aspectRatio ?? '9:16'}</span>;
  }
  const url = publicUrl(original);
  const key = reviewKey(run);
  const reviewing = run.status === 'awaiting_confirmation' &&
    (version === undefined || version === run.state.turnaround?.version);
  return (
    <DramaResilientImage
      key={JSON.stringify([key, version, url, reviewing])}
      src={url}
      thumbnailSpec={onZoom ? 'w960_webp' : 'w320'}
      compact={!onZoom}
      className={onZoom ? 'od-wa-cast-img' : undefined}
      alt={onZoom ? label ?? t('Character turnaround') : ''}
      onClick={onZoom && (() => onZoom(url))}
      onLoadChange={reviewing ? loaded => report(key, onZoom ? 'preview' : 'queue', !loaded) : undefined}
    />
  );
}
