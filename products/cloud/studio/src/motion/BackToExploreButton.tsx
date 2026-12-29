import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { RiArrowLeftLine } from 'open-design-ui/icons';

export function BackToExploreButton({ onClick, label }: { onClick: () => void; label?: string }) {
  const { t } = useI18n();
  return <Button variant="plain" type="button" className="om-nav-item om-back-to-explore" onClick={onClick}>
    <RiArrowLeftLine size={16} />{label ?? t('Back to Explore')}
  </Button>;
}
