import { resetFailedImport } from '../utils/chunkReload';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import {
  captureStudioRenderCrash,
  rememberStudioCrashFrame,
  type ProductDomain,
} from '@openmotion/observability/browser';
import { SettingsError } from './settingsPrimitives';
import { recordBrowserDiagnostic } from './diagnostics';

/** Settings failures must not unmount the editor or discard staged edits. */
export class SettingsSurfaceBoundary extends Component<
  { children: ReactNode; surface?: string; domain?: ProductDomain },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError(error: unknown) {
    rememberStudioCrashFrame(error);
    return { failed: true };
  }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    resetFailedImport(error);
    const site = captureStudioRenderCrash(error, 'SettingsSurfaceBoundary', {
      surface: this.props.surface,
      domain: this.props.domain,
      componentStack: info?.componentStack,
    });
    recordBrowserDiagnostic('settings_error', 'Settings render failed', site, 'settings_error:' + site);
  }
  render() {
    return this.state.failed ? <SettingsError retry={() => this.setState({ failed: false })} /> : this.props.children;
  }
}
