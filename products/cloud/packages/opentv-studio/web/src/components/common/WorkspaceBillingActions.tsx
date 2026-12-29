import { use, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import RiLockLine from 'open-design-ui/icons/lock-line';
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from 'open-design-ui/popover';
import { PortalContainer } from '../../productRoot';
import { useAppStore } from '../../store/useAppStore';
import { canManageWorkspaceBilling } from '../../utils/accountBilling';

export function WorkspaceBillingActions({ children }: { children: ReactNode }) {
  const workspace = useAppStore(s => {
    const account = s.accountStatus;
    // Leave hosted billing, sign-in and unconfirmed workspaces to the existing controls.
    if (!s.standalone || s.sessionExpired || !account?.signedIn || account.workspaceConfirmationRequired) return;
    return canManageWorkspaceBilling(account) ? undefined : account.activeWorkspace;
  });
  const isZh = useAppStore(s => s.locale === 'zh-CN');
  if (!workspace) return children;

  return (
    <Popover key={workspace.workspaceId}>
      <PopoverTrigger render={
        <Button
          type="button"
          variant="plain"
          size="sm"
          data-testid="billing-owner-notice"
          icon={<RiLockLine size={14} aria-hidden="true" />}
        >
          {isZh ? '请联系工作区所有者' : 'Contact the workspace owner'}
        </Button>
      } />
      <PopoverContent container={use(PortalContainer)} placement="bottom-end" positionerClassName="otv-od-positioner">
        <PopoverTitle>{workspace.workspaceName}</PopoverTitle>
        <PopoverDescription>
          {isZh
            ? '如需充值或管理订阅，请联系工作区所有者。'
            : 'Contact the workspace owner to top up credits or manage the subscription.'}
        </PopoverDescription>
      </PopoverContent>
    </Popover>
  );
}
