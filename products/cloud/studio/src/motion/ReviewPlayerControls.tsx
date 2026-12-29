import { Button } from 'open-design-ui/button';
import { Menu, MenuItem, MenuSeparator } from '../components/ui/Menu';
import { useI18n } from '../i18n/I18n';
import { useReviewPresentationStore } from './reviewPresentationStore';
import { ReviewCommentsAction } from './ReviewCommentsAction';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { RiChat1Line, RiEditLine, RiMovieLine } from 'open-design-ui/icons';

export function ReviewCommentsListSlot() {
  return <div ref={useReviewPresentationStore.getState().setListHost} className="h-full min-h-0" />;
}

/** One stable trigger keeps review actions out of the player's time display. */
export function ReviewPlayerControls({ projectId, disabled }: { projectId: string; disabled: boolean }) {
  const { t } = useI18n();
  const reviewCommentsEnabled = useCloudFeatureEnabled('reviewComments');
  const mode = useReviewPresentationStore(state => state.mode);
  const busy = useReviewPresentationStore(state => state.busy);
  const request = useReviewPresentationStore.getState().request;
  if (!reviewCommentsEnabled) return null;
  const label = t('Comments');
  return <div className="motion-review-player flex shrink-0 items-center" data-review-player data-studio-keyboard-owner>
    <Menu modal={false} align="start" side="top" aria-label={label} tooltip={label}
      trigger={<Button size="xs" className="size-ctl-sm" aria-label={label} aria-pressed={Boolean(mode)} variant={mode ? 'primary' : 'ghost'}
        icon={<RiChat1Line size={16} />}
        onKeyDown={event => {
          if (event.key === 'Escape' && mode && !busy && event.currentTarget.getAttribute('aria-expanded') !== 'true') {
            event.stopPropagation();
            request(projectId, 'cancel');
          }
        }} />}>
      <MenuItem disabled={disabled || busy} icon={<RiChat1Line size={16} />}
        onClick={() => request(projectId, 'comment')}>{t('Comment here')}</MenuItem>
      <MenuItem disabled={disabled || busy} icon={<RiEditLine size={16} />}
        onClick={() => request(projectId, 'annotate')}>{t('Draw a comment')}</MenuItem>
      <MenuItem disabled={disabled || busy || Boolean(mode)} icon={<RiMovieLine size={16} />}
        onClick={() => request(projectId, 'project')}>{t('Comment on the whole video')}</MenuItem>
      <MenuSeparator />
      <ReviewCommentsAction />
    </Menu>
  </div>;
}
