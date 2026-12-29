import { resetFailedImport } from '../utils/chunkReload';
import { Component, type ReactNode } from 'react';

export class OptionalModalErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error: unknown) {
    resetFailedImport(error);
  }
  render() {
    return this.state.hasError ? null : this.props.children;
  }
}
