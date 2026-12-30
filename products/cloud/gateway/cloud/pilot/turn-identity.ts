import { dataDirKey, isCloudDataOwner, type CloudDataOwner } from '../../../shared/cloud-data-dir.ts';
import type { AmrPilotIdentity } from '../../../src/auth/amr-pilot-auth.ts';
import type { PilotTurnTokenIssuer } from '../../../src/auth/pilot-turn-grants.ts';
import { resolvePilotTurnWorkspaceDefaults } from './workspace-defaults.ts';

export type PilotTurnTokenAccess = CloudDataOwner & { issuer: PilotTurnTokenIssuer };

let processTurnTokenIssuer: PilotTurnTokenIssuer | undefined;

/** The cloud bridge supplies an issuer at startup. Local installations have none. */
export function setPilotTurnTokenIssuer(issuer: PilotTurnTokenIssuer | undefined): void {
  processTurnTokenIssuer = issuer;
}

function storeOwner(storeDir: string, dataDir: string | undefined): CloudDataOwner | undefined {
  if (!dataDir) return undefined;
  const match = /^ws\/([^/]+)\/u\/([^/]+)$/.exec(dataDirKey(storeDir, dataDir));
  const owner = match ? { workspaceId: match[1], userId: match[2] } : undefined;
  return owner && isCloudDataOwner(owner) ? owner : undefined;
}

/** Pilot observes the grant principal. Only the conversation store owner can receive MCP tokens. */
export function pilotTurnIdentity(
  storeDir: string,
  dataDir: string | undefined,
  grant?: AmrPilotIdentity,
  issuer: PilotTurnTokenIssuer | undefined = processTurnTokenIssuer,
) {
  const store = storeOwner(storeDir, dataDir);
  const owner = grant ? { workspaceId: grant.workspace, userId: grant.actor } : store;
  const resolveWorkspaceDefaultMediaModels = resolvePilotTurnWorkspaceDefaults(store);
  return {
    owner,
    ...(grant ? { hasAmrGrant: true } : {}),
    ...(store && issuer ? { turnToken: { ...store, issuer } } : {}),
    ...(resolveWorkspaceDefaultMediaModels ? { resolveWorkspaceDefaultMediaModels } : {}),
  };
}
