import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n/I18n';
import { subscribePrivateStorageInvalidation } from './swrCache';
import { registerDraftSource } from '../utils/desktopDrafts';
import { isRestorable, UnsentContent, useRequestSignout } from './unsentContent';

export function SignoutConfirmation({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const pending = useRef<(() => void) | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [registry] = useState(() => {
    const checks = new Set<() => boolean>();
    return {
      checks,
      request(trigger: HTMLElement | null, signOut: () => void, closeMenu?: () => void) {
        if (pending.current) return;
        if (![...checks].some(check => check())) return signOut();
        pending.current = signOut;
        returnFocus.current = trigger;
        closeMenu?.();
        setOpen(true);
      },
    };
  });
  function dismiss(restoreFocus = true) {
    pending.current = null;
    setOpen(false);
    const target = returnFocus.current;
    returnFocus.current = null;
    if (restoreFocus && target) {
      window.requestAnimationFrame(() => {
        if (target.isConnected) target.focus();
      });
    }
  }
  useEffect(() => subscribePrivateStorageInvalidation(leaving => {
    if (leaving && pending.current) dismiss(false);
  }), []);
  useEffect(() => registerDraftSource({
    workspace: true,
    status() {
      const unsent = [...registry.checks].filter(check => check());
      return !unsent.length ? 'saved' : unsent.every(isRestorable) ? 'local' : 'unsaved';
    },
  }), [registry]);
  function confirm() {
    const signOut = pending.current;
    dismiss(false);
    signOut?.();
  }
  return <UnsentContent.Provider value={registry}>
    {children}
    {open && <Modal
      open
      size="sm"
      className="translate-none om-dialog om-settings-dialog"
      title={t('Sign out with unsent content?')}
      labels={{ close: t('Close') }}
      onOpenChange={next => { if (!next) dismiss(); }}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={() => dismiss()}>{t('Cancel')}</Button>
          <Button type="button" variant="primary" onClick={confirm}>{t('Sign out')}</Button>
        </>
      }
    >
      <div className="contents" onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation(); }}>
        <p className="om-muted m-0">{t('You may lose your unsent text and attachments.')}</p>
      </div>
    </Modal>}
  </UnsentContent.Provider>;
}

export function AccountSignoutButton({ busy, signingOut, onSignOut }: {
  busy: boolean; signingOut: boolean; onSignOut: () => void;
}) {
  const { t } = useI18n();
  const request = useRequestSignout();
  return <Button variant="ghost" className="om-button h-auto" disabled={busy} loading={signingOut} aria-busy={signingOut}
    onClick={event => request(event.currentTarget, onSignOut)}>
    {signingOut ? t('Signing out…') : t('Sign out')}
  </Button>;
}
