import { useState } from 'react';
import { Button } from 'open-design-ui/button';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';

export function ConfirmBillingWorkspace({ disabled }: { disabled?: boolean }) {
  const t = useI18n();
  const account = useAppStore(s => s.accountStatus);
  const select = useAppStore(s => s.selectOpenDesignWorkspace);
  const [busy, setBusy] = useState(false);
  const workspace = account?.activeWorkspace;
  if (!account?.workspaceConfirmationRequired || !workspace) return null;
  return (
    <div style={{ display: 'grid', gap: 'var(--od-space-6)', justifyItems: 'start' }}>
      <span>{t.app.workspaceRemoved(workspace.workspaceName)}</span>
      <Button
        type="button"
        size="sm"
        variant="primary"
        data-testid="confirm-billing-workspace"
        disabled={disabled || busy}
        onClick={async () => {
          setBusy(true);
          try {
            await select(workspace.workspaceId);
          } finally {
            setBusy(false);
          }
        }}
      >
        {t.app.confirmWorkspace}
      </Button>
    </div>
  );
}
