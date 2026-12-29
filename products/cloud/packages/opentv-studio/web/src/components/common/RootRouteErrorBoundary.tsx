import RiAlertLine from 'open-design-ui/icons/alert-line';
import RiHome4Line from 'open-design-ui/icons/home-4-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import { Button } from 'open-design-ui/button';
import React from 'react';
import { useRouteError } from 'react-router';
import { normalizeClientRoute, recordClientDiagnosticError } from '../../diagnostics/clientDiagnostics';
import { useAppStore } from '../../store/useAppStore';
import { isChunkLoadError } from '../../utils/lazyWithRetry';

export function RootRouteErrorBoundary() {
  const error = useRouteError();
  const reported = React.useRef<{ error: unknown } | null>(null);
  React.useEffect(() => {
    if (reported.current && Object.is(reported.current.error, error)) return;
    reported.current = { error };
    recordClientDiagnosticError({ kind: 'route_boundary', error, routeTemplate: normalizeClientRoute() ?? '/' });
  }, [error]);

  const isZh = useAppStore((s) => s.locale === 'zh-CN');
  const chunkError = isChunkLoadError(error);
  const message =
    error instanceof Error && error.message
      ? error.message
      : isZh
        ? '发生了未预期的页面错误。'
        : 'An unexpected application error occurred.';

  return (
    <div className="otv-route-error" role="alert" data-testid="root-route-error-boundary">
      <div className="otv-card otv-card-pad otv-route-error-card">
        <div className="otv-form-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-10)', minWidth: 0 }}>
            <RiAlertLine size={18} style={{ color: 'var(--otv-warning)', flexShrink: 0 }} aria-hidden="true" />
            <strong style={{ fontSize: 'var(--od-text-body)' }}>
              {chunkError
                ? isZh
                  ? '页面模块加载失败'
                  : 'Failed to load page module'
                : isZh
                  ? '页面渲染出现异常'
                  : 'Something went wrong loading this view'}
            </strong>
          </div>
        </div>
        <p className="otv-muted" style={{ margin: 0, fontSize: 'var(--od-text-md)' }}>
          {chunkError
            ? isZh
              ? '前端资源已更新或连接中断，请刷新页面获取最新资源。'
              : 'A lazy-loaded bundle could not be fetched. Reload the page to fetch the latest assets.'
            : message}
        </p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)', flexWrap: 'wrap' }}>
          <Button
            type="button"
            variant="primary"
            size="lg"
            onClick={() => window.location.reload()}
            data-testid="root-route-error-reload"
          >
            <RiRefreshLine size={13} aria-hidden="true" />
            <span>{isZh ? '刷新页面' : 'Reload Page'}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="lg"
            onClick={() => window.location.assign('/')}
          >
            <RiHome4Line size={13} aria-hidden="true" />
            <span>{isZh ? '返回首页' : 'Back to Home'}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
