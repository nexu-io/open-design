import { Modal } from 'open-design-ui/modal';
import {
  createContext,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type ReactNode,
} from 'react';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
const ModalTitleSetter = createContext<((title: string) => void) | null>(null);

export function ModalTitle({ children, ...props }: ComponentPropsWithoutRef<'h2'>) {
  const setTitle = use(ModalTitleSetter);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useIsomorphicLayoutEffect(() => {
    const text = headingRef.current?.textContent?.trim();
    if (text) setTitle?.(text);
  }, [children, setTitle]);

  return (
    <h2 ref={headingRef} {...props}>
      {children}
    </h2>
  );
}

export function ModalDialog({
  children,
  onDismiss,
  onSettingsShortcut,
  testId,
  'data-testid': dataTestId,
  className,
  style,
  busy,
}: {
  children: ReactNode;
  onDismiss: () => void;
  onSettingsShortcut?: () => void;
  testId?: string;
  'data-testid'?: string;
  className?: string;
  style?: CSSProperties;
  busy?: boolean;
}) {
  const [dialogTitle, setDialogTitle] = useState('');
  const resolvedTestId = testId ?? dataTestId;

  // A portal has no destination during static rendering. Preserve the dialog
  // contents for server-side consumers, including workspace permission checks.
  if (import.meta.env.SSR) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        data-testid={resolvedTestId}
        className={className ?? 'otv-modal'}
        style={style}
      >
        {children}
      </div>
    );
  }

  return (
    <Modal
      open
      title={dialogTitle}
      footer={null}
      confirmLoading={busy}
      className="otv-od-modal-shell"
      onOpenChange={(open) => {
        if (!open && !busy) onDismiss();
      }}
    >
      <ModalTitleSetter value={setDialogTitle}>
        <div
          className={className ?? 'otv-modal'}
          style={style}
          data-testid={resolvedTestId}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) return;
            event.stopPropagation();
            if (busy || event.defaultPrevented || event.nativeEvent.isComposing) return;
            if (onSettingsShortcut && (event.ctrlKey || event.metaKey) && event.key === ',') {
              event.preventDefault();
              onSettingsShortcut();
            }
          }}
        >
          {children}
        </div>
      </ModalTitleSetter>
    </Modal>
  );
}
