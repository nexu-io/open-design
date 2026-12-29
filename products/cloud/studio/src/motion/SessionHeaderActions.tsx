import type { ComponentProps } from 'react';
import { Button } from 'open-design-ui/button';
import { ApplicationAccountMenu } from './ApplicationChrome';
import { PricingEntry } from './PricingEntry';

type Props = Pick<ComponentProps<typeof ApplicationAccountMenu>, 'settings' | 'openSettings'>
  & Pick<ComponentProps<typeof PricingEntry>, 'trackingPage'>
  & { onOpenMcp?: () => void };

export function SessionHeaderActions({ trackingPage, onOpenMcp, ...account }: Props) {
  return (
    <div className="om-session-actions">
      <PricingEntry trackingPage={trackingPage} layout="header" inlineOffer />
      {onOpenMcp && (
        <Button variant="plain" className="om-header-action om-game-mcp" onClick={onOpenMcp}>MCP</Button>
      )}
      <ApplicationAccountMenu sessionLinks trackingPage={trackingPage} {...account} />
    </div>
  );
}
