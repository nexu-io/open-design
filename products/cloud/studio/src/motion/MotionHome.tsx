import { Button } from 'open-design-ui/button';
import { useState } from 'react';
import { useI18n } from '../i18n/I18n';
import { HomeTemplates } from './HomeTemplates';
import { useWorkspaceChrome, WorkspaceMenuButton } from './WorkspaceFrame';
import { HomeComposer } from './ProjectConversation';
import type { GalleryTemplate } from '../../../shared/catalog';
import { trackMotion, flushMotionTracking } from './tracking';
import { RiAddLine, RiArrowRightLine, RiArrowRightUpLine, RiFilmLine } from 'open-design-ui/icons';

export function MotionHome() {
  const { t, formatDate } = useI18n();
  const { workspace, switchingDisabled } = useWorkspaceChrome();
  const [showAll, setShowAll] = useState(false);
  const [template, setTemplate] = useState<GalleryTemplate>();
  const sessions = workspace.sessions;
  return <div className="motion-home">
    <div className="motion-home-navigation"><WorkspaceMenuButton /></div>
    <main className="motion-home-scroll"><div className="motion-home-inner">
      <Button variant="plain" className="motion-create-project" disabled={switchingDisabled} onClick={() => {
        void trackMotion('ui_click', { page_name: 'home', area: 'workspace', element: 'new_creation' });
        void workspace.startSession();
      }}>
        <span className="motion-create-plus"><RiAddLine size={28} className="motion-icon" /></span>
        <strong>{t(workspace.busy ? 'Preparing project…' : 'New creation')}</strong>
      </Button>
      <section className="motion-recent" aria-labelledby="recent-projects-title">
        <div className="motion-section-heading"><h2 id="recent-projects-title">{t('Recent conversations')}<span>{sessions.length}</span></h2>
          {sessions.length > 3 && <Button variant="plain" className="motion-button motion-button-quiet" aria-expanded={showAll} onClick={() => setShowAll(all => !all)}>{t(showAll ? 'Show less' : 'View all')}<RiArrowRightLine size={14} className="motion-icon" /></Button>}
        </div>
        <div className="motion-recent-grid">
          {(showAll ? sessions : sessions.slice(0, 3)).map(project => <Button variant="plain" className="motion-recent-project" key={project.id} disabled={switchingDisabled} onClick={() => {
            void trackMotion('ui_click', { page_name: 'home', area: 'workspace', element: 'recent_session' }).then(() => flushMotionTracking());
            void workspace.openSession(project.id);
          }}>
            <span className="motion-project-monogram"><RiFilmLine size={24} className="motion-icon" /></span><span><strong>{project.title}</strong><small>{project.openedAt || project.createdAt ? formatDate((project.openedAt || project.createdAt)!, { month: 'short', day: 'numeric' }) : t('Local project')}</small></span><RiArrowRightUpLine className="motion-icon" />
          </Button>)}
        </div>
        {!sessions.length && <p className="motion-home-empty">{t(workspace.status ? 'Your conversations will appear here.' : 'Loading conversations…')}</p>}
      </section>
      <HomeTemplates onSelect={selected => {
        void trackMotion('ui_click', { page_name: 'home', area: 'templates', element: 'select_template' });
        setTemplate(selected); document.getElementById('home-creative-request')?.focus();
      }} />
    </div></main>
    <HomeComposer template={template} onClear={() => setTemplate(undefined)} />
  </div>;
}
