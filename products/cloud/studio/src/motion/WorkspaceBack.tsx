import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { workspaceHistoryIndex } from '../utils/workspaceHistory';
import { RiArrowLeftLine } from 'open-design-ui/icons';

export function WorkspaceBack({ fallback, inline = false, onBack }: { fallback: () => void; inline?: boolean; onBack?: () => void }) {
  const { t } = useI18n();
  const back = () => {
    onBack?.();
    if ((workspaceHistoryIndex() ?? 0) > 0) window.history.back();
    else fallback();
  };
  const button = <Button variant="ghost" type="button" className="om-studio-back" size="sm" onClick={back}
    aria-label={t('Back')} title={t('Back')} icon={<RiArrowLeftLine size={16} />} />;
  return inline ? button : <div className="om-page-back-row">{button}</div>;
}
