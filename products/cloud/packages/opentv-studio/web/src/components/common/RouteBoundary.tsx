import React, { Component, Fragment, Suspense, type ErrorInfo, type ReactNode } from 'react';
import RiAlertLine from 'open-design-ui/icons/alert-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiHome4Line from 'open-design-ui/icons/home-4-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import { Button } from 'open-design-ui/button';
import { PortalContainer } from '../../productRoot';
import { navigateApp } from '../../router/navigation';
import { useAppStore } from '../../store/useAppStore';
import { formatUserError } from '../../utils/errorDisplay';
import {
  allocateLazyBoundaryEpoch,
  isChunkLoadError,
  LazyBoundaryEpochContext,
  resetFailedLazyModuleForError,
  resetFailedLazyModules,
} from '../../utils/lazyWithRetry';
import { OpenTvBrandLoader } from './LoadingStates';
import { recordClientDiagnosticError } from '../../diagnostics/clientDiagnostics';

export type BoundaryVariant =
  | 'page'
  | 'content'
  | 'workspace'
  | 'canvas'
  | 'storyboard'
  | 'panel'
  | 'floating-panel'
  | 'modal';

export interface RouteLoadingFallbackProps {
  variant?: BoundaryVariant;
  stageMode?: 'canvas' | 'storyboard';
  label?: string;
  testId?: string;
}

export function RouteLoadingFallback({
  variant = 'page',
  label,
  testId,
}: RouteLoadingFallbackProps) {
  const locale = useAppStore((s) => s.locale);
  const text = label ?? (locale === 'zh-CN' ? '正在加载模块…' : 'Loading module…');

  if (variant === 'modal') {
    return (
      <div
        className="otv-modal-backdrop"
        role="status"
        aria-busy="true"
        data-testid={testId ?? 'modal-loading'}
      >
        <div className="otv-route-modal-card">
          <OpenTvBrandLoader size="sm" compact label={text} />
        </div>
      </div>
    );
  }

  if (variant === 'panel' || variant === 'floating-panel') {
    return (
      <aside
        className={
          variant === 'floating-panel'
            ? 'otv-route-panel-skeleton otv-route-panel-skeleton--floating'
            : 'otv-route-panel-skeleton'
        }
        role="status"
        aria-busy="true"
        data-testid={testId ?? 'panel-loading'}
      >
        <span className="otv-sr-only">{text}</span>
        <OpenTvBrandLoader size="md" minimal />
      </aside>
    );
  }

  if (variant === 'workspace' || variant === 'canvas' || variant === 'storyboard' || variant === 'page') {
    return (
      <div
        className="otv-route-brand-loading"
        role="status"
        aria-busy="true"
        data-testid={testId ?? 'route-loading'}
      >
        <span className="otv-sr-only">{text}</span>
        <OpenTvBrandLoader size="lg" minimal />
      </div>
    );
  }

  return (
    <div
      className="otv-route-brand-loading"
      role="status"
      aria-busy="true"
      data-testid={testId ?? 'route-loading'}
    >
      <span className="otv-sr-only">{text}</span>
      <OpenTvBrandLoader size="lg" minimal />
    </div>
  );
}

interface RouteErrorBoundaryProps {
  children: ReactNode;
  variant?: BoundaryVariant;
  resetKey?: string;
  onGoHome?: () => void;
  onClose?: () => void;
}

interface RouteErrorBoundaryState {
  error: Error | null;
  prevResetKey: string | undefined;
  retryNonce: number;
  boundaryEpoch: number;
}

export class RouteErrorBoundary extends Component<RouteErrorBoundaryProps, RouteErrorBoundaryState> {
  static contextType = PortalContainer;
  declare context: React.ContextType<typeof PortalContainer>;

  constructor(props: RouteErrorBoundaryProps) {
    super(props);
    this.state = {
      error: null,
      prevResetKey: props.resetKey,
      retryNonce: 0,
      boundaryEpoch: allocateLazyBoundaryEpoch(),
    };
  }

  static getDerivedStateFromProps(
    props: RouteErrorBoundaryProps,
    state: RouteErrorBoundaryState,
  ): Partial<RouteErrorBoundaryState> | null {
    if (props.resetKey !== state.prevResetKey) {
      return {
        prevResetKey: props.resetKey,
        error: null,
        boundaryEpoch: allocateLazyBoundaryEpoch(),
      };
    }
    return null;
  }

  static getDerivedStateFromError(error: Error): Partial<RouteErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    resetFailedLazyModuleForError(error);
    recordClientDiagnosticError({ kind: 'route_boundary', error });
    console.error('[OpenTV RouteErrorBoundary]', error, info.componentStack);
  }

  componentDidUpdate(prevProps: RouteErrorBoundaryProps, prevState: RouteErrorBoundaryState): void {
    if (prevState.error && prevProps.resetKey !== this.props.resetKey) {
      resetFailedLazyModuleForError(prevState.error);
    }
  }

  private handleRetry = () => {
    resetFailedLazyModules();
    this.setState((prev) => ({
      error: null,
      retryNonce: prev.retryNonce + 1,
      boundaryEpoch: allocateLazyBoundaryEpoch(),
    }));
  };

  private handleReload = () => {
    window.location.reload();
  };

  private handleClose = () => {
    resetFailedLazyModuleForError(this.state.error);
    this.setState({
      error: null,
      boundaryEpoch: allocateLazyBoundaryEpoch(),
    });
    this.props.onClose?.();
  };

  private handleGoHome = () => {
    resetFailedLazyModuleForError(this.state.error);
    this.setState({
      error: null,
      boundaryEpoch: allocateLazyBoundaryEpoch(),
    });
    if (this.props.onGoHome) {
      this.props.onGoHome();
    } else if (this.context) {
      navigateApp('/');
    } else {
      window.location.assign('/');
    }
  };

  render(): ReactNode {
    const { error, retryNonce, boundaryEpoch } = this.state;
    if (!error) {
      return (
        <LazyBoundaryEpochContext.Provider value={boundaryEpoch}>
          <Fragment key={retryNonce}>{this.props.children}</Fragment>
        </LazyBoundaryEpochContext.Provider>
      );
    }

    const { variant = 'page', onClose } = this.props;
    const isZh = useAppStore.getState().locale === 'zh-CN';
    const chunkError = isChunkLoadError(error);
    const chunkHint = onClose
      ? (isZh ? '请关闭此窗口，稍后再试。' : 'Close this window and try again later.')
      : (isZh ? '请返回首页，稍后再试。' : 'Go back to Home and try again later.');

    const card = (
      <div
        className="otv-card otv-card-pad otv-route-error-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="otv-form-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-10)', minWidth: 0 }}>
            <RiAlertLine size={18} style={{ color: 'var(--otv-warning)', flexShrink: 0 }} />
            <strong style={{ fontSize: 'var(--od-text-body)' }}>
              {chunkError
                ? isZh
                  ? '页面模块加载失败'
                  : 'Failed to load page module'
                : isZh
                  ? '页面渲染出现异常'
                  : 'Something went wrong rendering this view'}
            </strong>
          </div>
          {onClose && (
            <Button
              type="button"
              variant="ghost"
              size="md"
              onClick={this.handleClose}
              aria-label={isZh ? '关闭' : 'Close'}
              icon={<RiCloseLine size={15} aria-hidden="true" />}
            />
          )}
        </div>
        <p className="otv-muted" style={{ margin: 0, fontSize: 'var(--od-text-md)' }}>
          {chunkError
            ? this.context ? chunkHint : isZh
              ? '可能是前端资源已更新或网络连接中断，可先点击重试，或刷新页面获取最新资源。'
              : 'A lazy-loaded bundle could not be fetched. Try retrying or reload the page to fetch the latest assets.'
            : error.message
              ? formatUserError(error.message, isZh ? 'zh-CN' : 'en-US')
              : isZh
                ? '发生了未预期的界面错误。'
                : 'An unexpected rendering error occurred.'}
        </p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)', flexWrap: 'wrap' }}>
          <Button
            type="button"
            variant="primary"
            size="lg"
            onClick={this.handleRetry}
            data-testid="route-error-retry"
          >
            <RiRefreshLine size={13} aria-hidden="true" />
            <span>{isZh ? '重试' : 'Retry'}</span>
          </Button>
          {!this.context && (
            <Button
              type="button"
              variant="secondary"
              size="lg"
              onClick={this.handleReload}
              data-testid="route-error-reload"
            >
              <span>{isZh ? '刷新页面' : 'Reload Page'}</span>
            </Button>
          )}
          {onClose ? (
            <Button type="button" variant="ghost" size="lg" onClick={this.handleClose}>
              <span>{isZh ? '关闭' : 'Close'}</span>
            </Button>
          ) : (
            <Button type="button" variant="ghost" size="lg" onClick={this.handleGoHome}>
              <RiHome4Line size={13} aria-hidden="true" />
              <span>{isZh ? '返回首页' : 'Back to Home'}</span>
            </Button>
          )}
        </div>
      </div>
    );

    if (variant === 'modal') {
      return (
        <div
          className="otv-modal-backdrop"
          role="alert"
          onClick={onClose ? this.handleClose : undefined}
          data-testid="route-error-boundary"
        >
          {card}
        </div>
      );
    }

    return (
      <div className="otv-route-error" role="alert" data-testid="route-error-boundary">
        {card}
      </div>
    );
  }
}

// The embedded subnav can wrap when extra studio links are enabled. Only
// measure it while the content fallback is actually covering the page.
function positionHomePlaceholder(pending: HTMLDivElement | null) {
  const nav = pending?.closest('.otv-home-main')?.querySelector('.otv-studio-subnav');
  const boot = pending?.ownerDocument.querySelector<HTMLElement>('#root + .otv-home-boot');
  if (!nav || !boot) return;
  const align = () => { boot.style.top = `${nav.getBoundingClientRect().bottom}px`; };
  align();
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(align) : null;
  observer?.observe(nav);
  return () => {
    observer?.disconnect();
    boot.style.removeProperty('top');
  };
}

export function LazyBoundary({
  children,
  variant = 'page',
  stageMode,
  resetKey,
  label,
  testId,
  onGoHome,
  onClose,
}: {
  children: ReactNode;
  variant?: BoundaryVariant;
  stageMode?: 'canvas' | 'storyboard';
  resetKey?: string;
  label?: string;
  testId?: string;
  onGoHome?: () => void;
  onClose?: () => void;
}) {
  // Keep the first-paint placeholders until the embedded home is interactive.
  const homePending = resetKey === '/' && (variant === 'page' || variant === 'content')
    && typeof document !== 'undefined' && document.documentElement.hasAttribute('data-studio-home');
  const fallback = homePending
    ? <div
        ref={variant === 'content' ? positionHomePlaceholder : undefined}
        className={variant === 'content' ? 'otv-home-pending otv-home-pending--content' : 'otv-home-pending'}
        aria-busy="true"
      />
    : <RouteLoadingFallback variant={variant} stageMode={stageMode} label={label} testId={testId} />;
  return (
    <RouteErrorBoundary
      variant={variant}
      resetKey={resetKey}
      onGoHome={onGoHome}
      onClose={onClose}
    >
      <Suspense fallback={fallback}>
        {children}
      </Suspense>
    </RouteErrorBoundary>
  );
}
