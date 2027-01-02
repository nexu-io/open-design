import { Button } from 'open-design-ui/button';
import { useState } from 'react';
import type { WebPublishTargetKind } from '../../../../shared/web-publish';
import { useI18n } from '../../i18n/I18n';
import { RiApps2Line, RiCheckLine } from 'open-design-ui/icons';
import { htmlCommunityClient, htmlPublicationError } from './htmlCommunityClient';

export function SubmitToExploreButton({
  targetKind,
  targetId,
  filePath,
  slug,
  shareUrl,
  title,
  onNotify,
}: {
  targetKind: WebPublishTargetKind;
  targetId: string;
  filePath?: string;
  slug?: string;
  shareUrl?: string;
  title?: string;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
}) {
  const { t } = useI18n();
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  return (
    <Button
      variant="ghost"
      type="button"
      className="om-button om-web-publish-full"
      disabled={submitting || submitted}
      onClick={async () => {
        setSubmitting(true);
        try {
          await htmlCommunityClient.submitExisting({
            targetKind,
            targetId,
            filePath,
            slug,
            shareUrl,
            title,
          });
          setSubmitted(true);
          onNotify?.(t('Submitted to OpenDesign Explore for review.'), 'info');
        } catch (err) {
          onNotify?.(htmlPublicationError(err, t, t('Could not submit to community.')), 'error');
        } finally {
          setSubmitting(false);
        }
      }}
    >
      {submitted ? <RiCheckLine size={15} /> : <RiApps2Line size={15} />}
      <span>{t(submitted ? 'Submitted · Pending review' : 'Submit to OpenDesign Explore')}</span>
    </Button>
  );
}
