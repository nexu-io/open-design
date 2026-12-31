import { useSyncExternalStore, type ComponentPropsWithRef } from 'react';
import { desktopJobsBridge, previewSandbox, subscribeDesktopReady } from '../utils/desktopJobs';

function connected() {
  return Boolean(desktopJobsBridge());
}

export function useDesktopPreviewIsolation() {
  return useSyncExternalStore(subscribeDesktopReady, connected, connected);
}

export function usePreviewSandbox(url: string | null | undefined, sandbox: string) {
  return useDesktopPreviewIsolation() ? previewSandbox(url, sandbox) : sandbox;
}

export function DesktopPreviewFrame({ sandbox, ...props }: ComponentPropsWithRef<'iframe'> & { sandbox: string }) {
  const permissions = usePreviewSandbox(props.srcDoc != null ? null : props.src, sandbox);
  // A new browsing context is required for a stricter sandbox to take effect.
  return <iframe key={permissions} {...props} sandbox={permissions} />;
}
