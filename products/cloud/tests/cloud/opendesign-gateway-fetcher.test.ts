import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import { createTargetAwareGatewayFetcher } from '../../src/services/opendesign-gateway-fetcher.ts';

describe('OpenDesignModelGateway per-target-URL fetcher selection', () => {
  it('routes configured internal http:// origins to httpFetcher while keeping https:// and unconfigured http:// on httpsFetcher', async () => {
    const httpsCalls: string[] = [];
    const httpCalls: string[] = [];
    const fetcher = createTargetAwareGatewayFetcher(
      new Set(['http://amr-link.nexu.svc.cluster.local']),
      async (input) => {
        httpsCalls.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
        return Response.json({ transport: 'https' });
      },
      async (input) => {
        httpCalls.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
        return Response.json({ transport: 'http' });
      },
    );

    // Configured cluster-internal HTTP link target uses plain HTTP fetcher.
    await fetcher('http://amr-link.nexu.svc.cluster.local/v1/models');
    await fetcher(new URL('http://amr-link.nexu.svc.cluster.local:80/v1/chat/completions'));
    await fetcher(new Request('http://amr-link.nexu.svc.cluster.local/v1/models'));

    // External HTTPS targets always stay on SSRF-pinned publicProviderFetch.
    await fetcher('https://amr-api.open-design.ai/api/v1/media/models');
    await fetcher('https://amr-link.open-design.ai/v1/models');

    // Unconfigured HTTP origins fail closed to httpsFetcher (which rejects non-HTTPS/non-public).
    await fetcher('http://169.254.169.254/latest/meta-data/');
    await fetcher('http://amr-link.nexu.svc.cluster.local:8080/v1/models');

    assert.deepEqual(httpCalls, [
      'http://amr-link.nexu.svc.cluster.local/v1/models',
      'http://amr-link.nexu.svc.cluster.local/v1/chat/completions',
      'http://amr-link.nexu.svc.cluster.local/v1/models',
    ]);
    assert.deepEqual(httpsCalls, [
      'https://amr-api.open-design.ai/api/v1/media/models',
      'https://amr-link.open-design.ai/v1/models',
      'http://169.254.169.254/latest/meta-data/',
      'http://amr-link.nexu.svc.cluster.local:8080/v1/models',
    ]);
  });

  it('allows http:// linkUrl when apiUrl is https:// without weakening publicProviderFetch SSRF checks for https:// apiUrl', async () => {
    const receivedHeaders: Array<Record<string, string | string[] | undefined>> = [];
    const server = createServer((req, res) => {
      receivedHeaders.push({ ...req.headers });
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'gpt-5', label: 'GPT-5', enabled: true }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const internalLinkUrl = `http://127.0.0.1:${port}`;

    try {
      let wrappedTargets: readonly string[] = [];
      const gateway = new OpenDesignModelGateway({
        apiUrl: 'https://10.0.0.1',
        linkUrl: internalLinkUrl,
        internalToken: 'test-internal-token',
        retryBaseDelayMs: 1,
        wrapFetcher: (base, targets) => {
          wrappedTargets = targets;
          return base;
        },
      });

      assert.deepEqual(wrappedTargets, ['https://10.0.0.1', internalLinkUrl]);

      // Cluster-internal HTTP linkUrl succeeds without NonPublicAddressError.
      const linkModels = await gateway.listLinkModels({ workspaceId: 'ws-internal-link' });
      assert.deepEqual(linkModels, [{ id: 'gpt-5', label: 'GPT-5', enabled: true }]);
      assert.equal(receivedHeaders.length, 1);
      assert.equal(receivedHeaders[0]?.['x-internal-token'], 'test-internal-token');

      // HTTPS apiUrl still goes through publicProviderFetch and rejects RFC1918 addresses.
      await assert.rejects(
        gateway.listMediaModels({ workspaceId: 'ws-internal-link' }),
        /Use the public HTTPS gateway origin/,
      );
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });
});
