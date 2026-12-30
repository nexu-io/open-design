import assert from 'node:assert/strict';
import test from 'node:test';
import { GatewayError, type GatewayCallContext } from '../../src/services/model-gateway.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import { createVelaCloudClient } from '../../src/services/vela-cloud-client.ts';

const member: GatewayCallContext = {
  workspaceId: 'private-local',
  externalWorkspaceId: 'private-workspace',
  amrWorkspaceMemberId: 'private-member',
  amrWorkspaceRole: 'member',
};

for (const { name, ctx, token, status, code } of [
  { name: 'missing token', ctx: member, token: undefined, status: 401, code: 'unauthorized' },
  { name: 'blank token', ctx: member, token: '  ', status: 401, code: 'unauthorized' },
  { name: 'missing token and identity', ctx: { workspaceId: 'private-local' }, token: '', status: 401, code: 'unauthorized' },
  ...(['externalWorkspaceId', 'amrWorkspaceMemberId', 'amrWorkspaceRole'] as const).map(key => ({
    name: `missing ${key}`, ctx: { ...member, [key]: null }, token: 'private-token', status: 403, code: 'forbidden_api_key',
  })),
  { name: 'blank member', ctx: { ...member, amrWorkspaceMemberId: '  ' }, token: 'private-token', status: 403, code: 'forbidden_api_key' },
]) {
  test(`Vela rejects ${name} before creating the SDK or sending a request`, async () => {
    const apiUrl = 'https://example.invalid';
    const fetcher = async (): Promise<never> => assert.fail('unexpected request');
    const velaClient = createVelaCloudClient({
      apiUrl, fetcher, timeoutMs: 1000,
      headers: (): Record<string, string> => token === undefined ? {} : { 'x-internal-token': token },
    }, () => assert.fail('unexpected SDK factory call'));
    const gateway = new OpenDesignModelGateway({ apiUrl, linkUrl: apiUrl, fetcher, velaClient });
    await assert.rejects(gateway.submitTask({ ...ctx, mediaSdkEnabled: true }, {
      jobId: 'private-job', modelId: 'image', modality: 'image', mode: 'text-to-image',
      inputs: [], prompt: 'private-prompt', parameters: {},
    }), (error: unknown) => {
      assert.ok(error instanceof GatewayError);
      assert.equal(error.code, code);
      assert.equal(error.status, status);
      assert.equal(error.retryable, false);
      assert.equal(error.outcomeUnknown, false);
      assert.doesNotMatch(error.message + JSON.stringify(error), /private-/);
      return true;
    });
  });
}
