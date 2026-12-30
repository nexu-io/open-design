import { Dialog } from '@base-ui/react/dialog';
import { Button } from 'open-design-ui/button';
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
  function dismiss() {
    pending.current = null;
    setOpen(false);
  }
  useEffect(() => subscribePrivateStorageInvalidation(leaving => {
    if (leaving && pending.current) dismiss();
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
    dismiss();
    signOut?.();
  }
  return <UnsentContent.Provider value={registry}>
    {children}
    {open && <Dialog.Root open onOpenChange={next => { if (!next) dismiss(); }}>
      <Dialog.Portal>
        <Dialog.Backdrop forceRender className="hf-overlay-backdrop om-settings-backdrop [--motion-glass-backdrop:var(--motion-dialog-backdrop)]" />
        <Dialog.Popup data-feedback-modal className="om-dialog om-settings-dialog"
          finalFocus={returnFocus} onKeyDown={event => event.stopPropagation()}>
          <header><Dialog.Title className="om-subtitle">{t('Sign out with unsent content?')}</Dialog.Title></header>
          <Dialog.Description className="om-muted">{t('You may lose your unsent text and attachments.')}</Dialog.Description>
          <footer className="mt-4 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={dismiss}>{t('Cancel')}</Button>
            <Button type="button" variant="primary" onClick={confirm}>{t('Sign out')}</Button>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>}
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
