import { HomeInspirationIcon } from '../composer/HomePromptInput';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { type SoundTabId } from './soundTabs';

export function SoundPromptMeta({ home, onInspire, onClear, effectiveTab, estimatedSeconds, promptLength, promptMaxLength, busy }: {
  home: boolean;
  onInspire: () => void;
  onClear: () => void;
  effectiveTab: SoundTabId;
  estimatedSeconds: number;
  promptLength: number;
  promptMaxLength: number;
  busy: boolean;
}) {
  const { t, locale } = useI18n();
  return (
    <div className="om-sound-prompt-meta">
      <Button
        type="button"
        variant="plain"
        className={home ? 'om-sa-inspire-btn om-creation-mode-trigger' : 'om-nav-item'}
        onClick={onInspire}
      >
        {home ? <HomeInspirationIcon /> : <RemixIcon name="sparkling-line" size={14} />}
        <span>{t('Random inspiration')}</span>
      </Button>
      {effectiveTab === 'speech' && estimatedSeconds > 0 && (
        <span className="om-badge om-sound-estimate" title={t('Estimated speaking duration')}>
          ~{t('{value}s', { value: estimatedSeconds })}
        </span>
      )}
      {(effectiveTab === 'sfx' ? promptLength >= 300 : promptLength >= 1000) && (
        <span className="om-eyebrow om-sound-char-count">{promptLength.toLocaleString(locale)} / {promptMaxLength.toLocaleString(locale)}</span>
      )}
      {promptLength > 0 && (
        <Button
          type="button"
          variant="plain"
          className="om-nav-item om-sound-clear-btn"
          disabled={busy}
          onClick={onClear}
        >
          {t('Clear')}
        </Button>
      )}
    </div>
  );
}
