import { createHtmlAgentRuntime } from '../../src/routes/html-community/mount.ts';
import type { AuthStore } from '../../src/auth/store.ts';
import type { PublishApprovals } from '../../shared/publish-approval.ts';
import { createHtmlCommunityPolicy } from '../../src/services/html-community/policy.ts';

export function testHtmlAgent(origin: string, authStore: AuthStore, approvals: PublishApprovals, billingPlan?: string) {
  const records = new Map<string, string>();
  const objects = new Map<string, Buffer>();
  const htmlAgent = createHtmlAgentRuntime({
    gateway: billingPlan ? { getBillingSummary: async () => ({ plan: billingPlan, mediaEntitlement: 'unknown' }) } : undefined,
    origin, policy: createHtmlCommunityPolicy(), authStore, publishApprovals: approvals,
    storage: {
      async putObject(key, data) { objects.set(key, Buffer.from(data as Uint8Array)); },
      async getObjectBuffer(key) { return objects.get(key)!; },
      async deleteObject(key) { objects.delete(key); },
    },
    tickets: {
      async set(key, value) { records.set(key, value); },
      async get(key) { return records.get(key) ?? null; },
      async getdel(key) {
        const value = records.get(key);
        records.delete(key);
        return value ?? null;
      },
    },
  });
  return { htmlAgent, objects };
}
