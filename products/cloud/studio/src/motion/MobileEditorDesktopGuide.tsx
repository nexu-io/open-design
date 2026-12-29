import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { copyTextToClipboard } from '../utils/clipboard';
import { RiCheckLine, RiComputerLine, RiFileCopyLine, RiLink } from 'open-design-ui/icons';

export type MobileEditorDesktopGuideProps = {
  href: string;
  onExplore: () => void;
  onCopyFeedback: (message: string, tone: 'info' | 'error') => void;
};

export function MobileEditorDesktopGuide({
  href,
  onExplore,
  onCopyFeedback,
}: MobileEditorDesktopGuideProps) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setCopied(false);
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };
  }, [href]);

  const handleCopyLink = async () => {
    const ok = await copyTextToClipboard(href);
    if (ok) {
      setCopied(true);
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        resetTimerRef.current = null;
      }, 2000);
      onCopyFeedback(t('Link copied. Open it on your computer.'), 'info');
    } else {
      onCopyFeedback(t('Could not copy link. Copy the address from your browser bar.'), 'error');
    }
  };

  return (
    <section className="om-mobile-editor-guide" aria-labelledby="om-mobile-editor-guide-title">
      <div className="om-mobile-editor-guide-content">
        <div className="om-mobile-editor-guide-badge" aria-hidden="true">
          <RiComputerLine size={28} />
        </div>
        <h1 id="om-mobile-editor-guide-title" className="om-mobile-editor-guide-title">
          {t('Edit on desktop')}
        </h1>
        <p className="om-mobile-editor-guide-copy">
          {t('The OpenMotion editor works best on a desktop browser. Copy this link to open it on your computer, or return to Explore.')}
        </p>
        <div className="om-mobile-editor-guide-url" title={href}>
          <RiLink size={14} className="om-mobile-editor-guide-url-icon" />
          <span className="om-mobile-editor-guide-url-text">{href}</span>
        </div>
        <div className="om-mobile-editor-guide-actions">
          <Button
            type="button"
            variant="primary"
            size="md"
            className="om-mobile-editor-guide-action"
            onClick={() => void handleCopyLink()}
          >
            {copied ? <RiCheckLine size={16} /> : <RiFileCopyLine size={16} />}
            {t(copied ? 'Link copied' : 'Copy link')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="md"
            className="om-mobile-editor-guide-action"
            onClick={onExplore}
          >
            {t('Back to Explore')}
          </Button>
        </div>
      </div>
    </section>
  );
}
