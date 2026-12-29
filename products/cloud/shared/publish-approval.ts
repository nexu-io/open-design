import { randomUUID } from 'node:crypto';
import type { HtmlCommunityVisibility } from './html-community.ts';
import { sha256Canonical } from './idempotency-key.ts';

export const publishApprovalPath = '/publish-approval';
export const publishApprovalId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const lifetimeMs = 5 * 60_000;

export type PublishIntent = {
  user: string;
  workspace: string;
  kind: string;
  project: string;
  action: 'deploy' | 'unpublish';
  parameters: Readonly<Record<string, string | undefined>>;
};

export type HtmlPublishIntent = Pick<PublishIntent, 'user' | 'workspace' | 'project'> & {
  kind: 'html';
  ownerId: string;
  action: 'publish' | 'submit' | 'withdraw';
  parameters: Readonly<{ title?: string; visibility: HtmlCommunityVisibility; contentHash: string }>;
};

export type PublishApproval = (PublishIntent | HtmlPublishIntent) & {
  digest: string;
  expiresAt: number;
  approved: boolean;
};

export function isHtmlApproval(record: PublishApproval): record is PublishApproval & HtmlPublishIntent {
  return record.kind === 'html' && (record.action === 'publish' || record.action === 'submit' || record.action === 'withdraw');
}

export interface PublishApprovalStore {
  create(id: string, record: PublishApproval): Promise<void>;
  read(id: string): Promise<PublishApproval | undefined>;
  replace(id: string, expected: PublishApproval, next?: PublishApproval): Promise<boolean>;
}

export class LocalPublishApprovalStore implements PublishApprovalStore {
  private records = new Map<string, PublishApproval>();

  async create(id: string, record: PublishApproval) {
    for (const [key, value] of this.records) if (value.expiresAt <= Date.now()) this.records.delete(key);
    if (this.records.size >= 256) throw new Error('Too many pending publish approvals. Try again when an approval expires.');
    this.records.set(id, record);
  }

  async read(id: string) {
    const record = this.records.get(id);
    return record && record.expiresAt > Date.now() ? record : undefined;
  }

  async replace(id: string, expected: PublishApproval, next?: PublishApproval) {
    if (this.records.get(id) !== expected || expected.expiresAt <= Date.now()) return false;
    if (next) this.records.set(id, next);
    else this.records.delete(id);
    return true;
  }
}

export type PublishApprovalRequired = {
  code: 'PUBLISH_APPROVAL_REQUIRED';
  applied: false;
  approvalId: string;
  approvalUrl: string;
  expiresAt: number;
  message: string;
};

export class PublishApprovals {
  private readonly store: PublishApprovalStore;

  constructor(store: PublishApprovalStore) {
    this.store = store;
  }

  async require(origin: string, intent: PublishIntent | HtmlPublishIntent, id?: unknown): Promise<PublishApprovalRequired | undefined> {
    const digest = sha256Canonical(intent);
    const existing = await this.read(id, intent);
    if (existing?.digest === digest) {
      if (!existing.approved) return this.handoff(origin, id as string, existing);
      if (await this.store.replace(id as string, existing)) return;
    }
    const nextId = randomUUID();
    const next = { ...intent, digest, expiresAt: Date.now() + lifetimeMs, approved: false };
    await this.store.create(nextId, next);
    return this.handoff(origin, nextId, next);
  }

  async read(id: unknown, identity: Pick<PublishIntent, 'user' | 'workspace'>) {
    if (typeof id !== 'string' || !publishApprovalId.test(id)) return;
    const record = await this.store.read(id);
    if (record && record.expiresAt > Date.now() && record.user === identity.user && record.workspace === identity.workspace) return record;
  }

  async decide(id: string, identity: Pick<PublishIntent, 'user' | 'workspace'>, approve: boolean) {
    const record = await this.read(id, identity);
    return Boolean(record && !record.approved && await this.store.replace(id, record, approve ? { ...record, approved: true } : undefined));
  }

  private handoff(origin: string, id: string, record: PublishApproval): PublishApprovalRequired {
    return {
      code: 'PUBLISH_APPROVAL_REQUIRED',
      applied: false,
      approvalId: id,
      approvalUrl: new URL(publishApprovalPath + '/' + id, origin).href,
      expiresAt: record.expiresAt,
      message: 'Open the Studio approval link and ask the user to review the action. After approval, retry the same call with approvalId.',
    };
  }
}
