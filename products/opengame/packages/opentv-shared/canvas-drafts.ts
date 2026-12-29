import type { AccountStatus } from './types.ts';

// The sidecar issues a new accountScope on restart. Only use that transient
// identifier if the provider has no stable identity.
export function draftScope(account: Pick<AccountStatus, 'signedIn' | 'userId' | 'email' | 'accountScope' | 'workspaceId'> | null) {
  if (!account) return;
  if (!account.signedIn) return 'local';
  const user = account.userId || account.email || account.accountScope;
  if (user) return JSON.stringify([user, account.workspaceId]);
}

export type DraftKey = [scope: string, root: string, project: string, canvas: string, writer: string];

export const maxDraftBytes = 8 * 1024 * 1024;
export const draftRetention = 7 * 24 * 60 * 60 * 1000;
export const maxDrafts = 12;

export type DraftRequest =
  | { action: 'list'; scope: string }
  | { action: 'read' | 'remove'; key: DraftKey }
  | { action: 'claim'; key: DraftKey; writer: string }
  | { action: 'put'; key: DraftKey; payload: string; writeId: string };

export interface DraftResponse {
  keys?: DraftKey[];
  payload?: string;
  writeId?: string;
}

export type DesktopDrafts = (request: DraftRequest) => Promise<DraftResponse>;
