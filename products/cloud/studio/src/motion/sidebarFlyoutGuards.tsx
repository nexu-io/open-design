import { resetFailedImport } from '../utils/chunkReload';
import { Component, useEffect, type ReactNode, type RefObject } from 'react';

export class FlyoutErrorBoundary extends Component<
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

export function FlyoutReadyFocus({
  hostRef,
  keyboardRef,
}: {
  hostRef: RefObject<HTMLDivElement | null>;
  keyboardRef: RefObject<boolean>;
}) {
  useEffect(() => {
    if (!keyboardRef.current) return;
    const host = hostRef.current;
    if (!host) return;
    // Move focus to the first interactive item once a lazy flyout resolves if
    // initial keyboard open landed on the empty dialog wrapper.
    const active = document.activeElement;
    if (active && host.contains(active) && active.getAttribute('role') !== 'dialog') return;
    const focusable = host.querySelector<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    focusable?.focus();
  }, [hostRef, keyboardRef]);
  return null;
}
