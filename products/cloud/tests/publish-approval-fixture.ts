import assert from 'node:assert/strict';
import { request } from 'node:http';
import { localPublishApprovals } from '../gateway/publish-approval.ts';

export async function approvePublishCall<T extends Record<string, unknown>>(
  run: (args: T) => Promise<unknown>, args: T, workspace: string, user: string,
) {
  const pending = await run(args) as { code?: string; approvalId?: string };
  assert.equal(pending.code, 'PUBLISH_APPROVAL_REQUIRED');
  assert.ok(pending.approvalId);
  assert.equal(await localPublishApprovals.decide(pending.approvalId, { workspace, user }, true), true);
  return run({ ...args, approvalId: pending.approvalId });
}

export function submitPublishApproval(approvalUrl: string, decision = 'approve', options: { origin?: string; credential?: string } = {}) {
  const body = new URLSearchParams({ decision, ...(options.credential ? { operatorCredential: options.credential } : {}) }).toString();
  return new Promise<{ status: number | undefined }>((resolve, reject) => {
    const req = request(approvalUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
        Origin: options.origin ?? new URL(approvalUrl).origin,
        'Sec-Fetch-Site': 'same-origin',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-User': '?1',
      },
    }, res => { res.resume(); resolve({ status: res.statusCode }); });
    req.on('error', reject);
    req.end(body);
  });
}
