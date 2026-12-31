import { resetFailedImport } from '../utils/chunkReload';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { captureStudioRenderCrash, rememberStudioCrashFrame } from '@openmotion/observability/browser';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';

interface Props {
  children: ReactNode;
  section?: string;
  resetKey?: string | null;
  onFailure?: () => void;
}

interface State {
  failed: boolean;
}

/** Isolate a single surface without remounting healthy content on navigation. */
export class SectionErrorBoundary extends Component<Props, State> {
  state = { failed: false };

  static getDerivedStateFromError(error: unknown) {
    rememberStudioCrashFrame(error);
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    resetFailedImport(error);
    captureStudioRenderCrash(error, 'SectionErrorBoundary', {
      surface: this.props.section,
      componentStack: info?.componentStack,
    });
    this.props.onFailure?.();
  }

  componentDidUpdate(previous: Props, previousState: State) {
    if (previousState.failed && previous.resetKey !== this.props.resetKey) this.retry();
  }

  private retry = () => this.setState({ failed: false });

  render() {
    return this.state.failed ? <SectionError retry={this.retry} /> : this.props.children;
  }
}

function SectionError({ retry }: { retry: () => void }) {
  const { t } = useI18n();
  return (
    <div role="alert" className="flex min-w-0 flex-wrap items-center justify-center gap-2 p-3">
      <span className="om-muted">{t('Something went wrong')}</span>
      <Button type="button" size="xs" variant="ghost" onClick={retry}>{t('Retry')}</Button>
    </div>
  );
}
