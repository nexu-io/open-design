import { forwardRef, type ComponentPropsWithoutRef } from 'react';

// Client-side prototype forms need submit events. Never add allow-same-origin.
export const HTML_PREVIEW_SANDBOX = 'allow-scripts allow-forms allow-downloads';

type Props = Omit<ComponentPropsWithoutRef<'iframe'>, 'sandbox' | 'allow'>;

/** Ordinary opaque-origin preview; powered previews require a separate host contract. */
export const SandboxedPreviewFrame = forwardRef<HTMLIFrameElement, Props>(
  function SandboxedPreviewFrame(props, ref) {
    return <iframe {...props} ref={ref} sandbox={HTML_PREVIEW_SANDBOX} allow={undefined} />;
  },
);
