import RiKanbanView from 'open-design-ui/icons/kanban-view';
import RiCompass3Line from 'open-design-ui/icons/compass-3-line';
import RiHome4Line from 'open-design-ui/icons/home-4-line';
import { buttonClasses, buttonSizes } from 'open-design-ui/button';
import { Link, useLocation } from 'react-router';
import { useAppStore } from '../store/useAppStore';

export function NotFoundPage() {
  const locale = useAppStore((s) => s.locale);
  const location = useLocation();
  const isZh = locale === 'zh-CN';

  return (
    <div
      className="otv-card otv-card-pad"
      style={{
        alignItems: 'center',
        textAlign: 'center',
        padding: 'var(--od-space-44) var(--od-space-24)',
        gap: 'var(--od-space-14)',
      }}
      data-testid="not-found-page"
    >
      <RiCompass3Line size={32} className="otv-subtle" />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-6)', maxWidth: 460 }}>
        <h1 style={{ margin: 0, fontSize: 'var(--od-text-step-18)', fontWeight: 700 }}>
          {isZh ? '页面不存在 (404)' : 'Page Not Found (404)'}
        </h1>
        <p className="otv-muted" style={{ margin: 0, fontSize: 'var(--od-text-md)' }}>
          {isZh
            ? `未找到路由「${location.pathname}」，请返回首页或前往项目列表。`
            : `No view matches "${location.pathname}". Return to Home or browse your projects.`}
        </p>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-10)', flexWrap: 'wrap', justifyContent: 'center' }}>
        <Link
          to="/"
          data-odui-component="button"
          className={buttonClasses('primary', buttonSizes.lg)}
          data-testid="not-found-home-link"
        >
          <RiHome4Line size={14} aria-hidden="true" />
          <span>{isZh ? '返回首页' : 'Back to Home'}</span>
        </Link>
        <Link
          to="/projects"
          data-odui-component="button"
          className={buttonClasses('secondary', buttonSizes.lg)}
        >
          <RiKanbanView size={14} aria-hidden="true" />
          <span>{isZh ? '全部项目' : 'All Projects'}</span>
        </Link>
      </div>
    </div>
  );
}

export default NotFoundPage;
