import { useI18n } from '../i18n/I18n';
import { reportSkillSubmitClicked } from './pageTracking';
import { send } from './reporting';
import { trackV2ElementClicked } from './trackingV2';
import './sceneDiscovery.css';
import { RiArrowRightUpLine } from 'open-design-ui/icons';

/** The contribution guide section with the paste-ready Agent brief for a new library Skill. */
export const skillSubmissionUrl = 'https://github.com/nexu-io/openmotion/blob/main/CONTRIBUTING.md#submit-a-skill-with-your-agent';

export function SkillSubmissionLink({ explore = false }: { explore?: boolean }) {
  const { t } = useI18n();
  const handleClick = () => {
    trackV2ElementClicked(
      {
        page: 'explore',
        ...(explore ? {} : { scene: 'skills' as const }),
        area: explore ? 'explore_feed' : 'skills_library',
        element: 'open_external',
        option_value: 'submit_skill',
        nav_target: 'external',
      },
      { studio: 'motion', workType: 'motion' },
    );
    if (explore) send('ui_click', { page_name: 'explore', area: 'explore_feed', element: 'submit_skill' });
    else reportSkillSubmitClicked();
  };
  return <a className={explore ? 'om-nav-item' : 'om-gallery-submit'} data-borderless
    href={skillSubmissionUrl} target="_blank" rel="noopener noreferrer"
    onClick={handleClick}>
    {t('Submit a skill')}<RiArrowRightUpLine size={15} className="motion-icon" />
  </a>;
}
