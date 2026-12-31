import { createContext, useContext } from 'react';
import type { Model } from '../../../shared/gateway';
import { readValidTvWorkspaceId } from '../../../shared/tv-studio-host';
import type { CloudAccountSummary } from '../motion/cloudAccountTypes';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';

interface QuoteContext {
  workspaceId?: string;
  scope: string;
  videoModels: readonly Model[];
  imageModels: readonly Model[];
}

export const DramaQuoteContext = createContext<QuoteContext>({ scope: '', videoModels: [], imageModels: [] });
export const useDramaQuoteContext = () => useContext(DramaQuoteContext);

export function useDramaQuoteOwner(account: CloudAccountSummary | null, ownerId?: string, internalWorkspaceId?: string) {
  const enabled = useCloudFeatureEnabled('opentvCloud');
  const workspace = account?.activeWorkspace;
  const workspaceId = enabled && account?.state === 'signed-in' && !account.billingUnavailable &&
    ownerId && account.userId === ownerId && workspace && workspace.id === internalWorkspaceId
    ? readValidTvWorkspaceId(workspace.externalWorkspaceId ?? workspace.id) : undefined;
  return {
    workspaceId,
    scope: JSON.stringify([ownerId, internalWorkspaceId, account?.userId, workspaceId, account?.plan]),
  };
}
