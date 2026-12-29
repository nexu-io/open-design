import { Modal } from 'open-design-ui/modal';
import { useI18n } from '../../i18n/I18n';
import type { useOdiGuestLogin } from './useOdiGuestLogin';

type GuestLogin = ReturnType<typeof useOdiGuestLogin>;
type Props = Pick<GuestLogin, 'confirm' | 'dismiss'> & {
  action: NonNullable<GuestLogin['prompt']>['action'];
};

export function OdiGuestLoginModal({ action, confirm, dismiss }: Props) {
  const { t } = useI18n();
  const saving = action && typeof action === 'object' && 'input' in action;
  const title = saving ? t('Sign in to save') : action === 'send' ? t('Sign in to send') : t('Sign in to OpenDesign');
  const description = saving
    ? t('Your changes will be saved automatically after sign-in. If you cancel, you can keep editing.')
    : action === 'send'
      ? t('Your message will be sent to Odi after you sign in. If you cancel, your draft will be kept.')
      : t('Sign in with OpenDesign to continue.');

  return (
    <Modal
      open
      onOpenChange={open => { if (!open) dismiss(); }}
      title={title}
      labels={{ cancel: t('Cancel'), confirm: t('Sign in'), close: t('Close') }}
      onConfirm={confirm}
    >
      {description}
    </Modal>
  );
}
