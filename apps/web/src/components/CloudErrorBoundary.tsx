// Top-level React ErrorBoundary for the OpenDesign Cloud workspace lane.
// Catches unhandled render exceptions so the cloud workspace displays a
// recoverable fallback instead of a white screen, and routes the error to
// Cloud Lens (Sentry when configured, or scrubbed/rate-limited Tracert
// `web_client_exception` fallback when Sentry DSN is omitted).

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { captureCloudException } from '../analytics/cloud-lens';
import { reportHandledException } from '../analytics/error-tracking';
import { useT } from '../i18n';

interface InnerBoundaryProps {
  children: ReactNode;
  fallback: (retry: () => void) => ReactNode;
}

interface InnerBoundaryState {
  hasError: boolean;
}

class CloudBoundaryCore extends Component<InnerBoundaryProps, InnerBoundaryState> {
  state: InnerBoundaryState = { hasError: false };

  static getDerivedStateFromError(): InnerBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    const handledByCloud = captureCloudException(error, {
      source: 'react_error_boundary',
      componentStack: errorInfo.componentStack ?? undefined,
    });
    if (!handledByCloud) {
      reportHandledException(error, 'cloud-workspace render error');
    }
  }

  private retry = () => {
    this.setState({ hasError: false });
  };

  render() {
    if (this.state.hasError) {
      return this.props.fallback(this.retry);
    }
    return this.props.children;
  }
}

export function CloudErrorBoundary({ children }: { children: ReactNode }) {
  const t = useT();
  return (
    <CloudBoundaryCore
      fallback={(retry) => (
        <div
          role="alert"
          data-testid="cloud-error-boundary"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '12px',
            minHeight: '240px',
            padding: '24px',
            textAlign: 'center',
          }}
        >
          <p>{t('designs.statusRefreshFailed')}</p>
          <button type="button" onClick={retry}>
            {t('preview.retry')}
          </button>
        </div>
      )}
    >
      {children}
    </CloudBoundaryCore>
  );
}
