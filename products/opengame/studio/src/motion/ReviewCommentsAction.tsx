import { MenuItem } from '../components/ui/Menu';
import { useDockLayoutStore } from '../components/dock/dockLayoutStore';
import { useI18n } from '../i18n/I18n';
import { useReviewPresentationStore } from './reviewPresentationStore';
import { RiClipboardLine } from 'open-design-ui/icons';

export function ReviewCommentsAction() {
  const { t } = useI18n();
  const activate = useDockLayoutStore(state => state.activatePanel);
  const controller = useDockLayoutStore(state => state.controller);
  const unavailable = useDockLayoutStore(state => state.controller?.canExpandSide?.('comments') === false);
  const count = useReviewPresentationStore(state => state.count);
  return <MenuItem aria-label={t('Review list')} disabled={!controller || unavailable}
    title={unavailable ? t('Screen too small to expand this panel') : undefined}
    onClick={() => { activate('comments'); controller?.rememberWorkspace?.(); }}
    icon={<RiClipboardLine size={16} />}
    shortcut={count > 0 ? String(count) : undefined}>{t('Review list')}</MenuItem>;
}
