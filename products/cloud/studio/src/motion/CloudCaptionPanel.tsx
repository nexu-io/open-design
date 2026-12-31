import { useState } from 'react';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { AutoCaptionsPanel } from './AutoCaptionsPanel';
import { ManualTextPanel } from './ManualTextPanel';
import { useTranscriptServiceAvailable } from './useTranscriptServiceAvailable';
import './cloudCaptionPanel.css';

export function CloudCaptionPanel() {
  const { t } = useI18n();
  const canTranscribe = useTranscriptServiceAvailable();
  const [automatic, setAutomatic] = useState(false);
  const showAuto = canTranscribe && automatic;

  return <section aria-label={t('Captions')} className="om-cloud-captions flex h-full min-h-0 flex-col text-step-12 text-text-1">
    {canTranscribe && <div className="flex shrink-0 flex-wrap gap-1 px-4 pt-3" role="tablist" aria-label={t('Caption tools')}>
      <Button size="sm" role="tab" aria-selected={!showAuto} variant={showAuto ? 'ghost' : 'secondary'}
        onClick={() => setAutomatic(false)}>{t('Manual captions')}</Button>
      <Button size="sm" role="tab" aria-selected={showAuto} variant={showAuto ? 'secondary' : 'ghost'}
        onClick={() => setAutomatic(true)}>{t('Auto captions')}</Button>
    </div>}
    <div className={showAuto ? 'hidden' : 'min-h-0 flex-1 overflow-y-auto overscroll-contain p-4'}>
      <ManualTextPanel compact kind="caption" allowSubtitleImport />
    </div>
    {canTranscribe && <div className={showAuto ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
      <AutoCaptionsPanel visible={showAuto} />
    </div>}
  </section>;
}
