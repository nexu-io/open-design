import { fileURLToPath } from 'node:url';
import { dirname, resolve as pathResolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vitest';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DAEMON_ROOT = pathResolve(__dirname, '..');
const REPO_ROOT = pathResolve(__dirname, '../../..');
const CLI_SRC = pathResolve(__dirname, '../src/cli.ts');
const TSX_CLI = pathResolve(REPO_ROOT, 'node_modules/tsx/dist/cli.mjs');

let client: Client | null = null;

afterEach(async () => {
  await client?.close();
  client = null;
});

describe('od mcp stdio resource templates (#7014)', () => {
  it('answers resources/templates/list since the server advertises resources', async () => {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined && key !== 'NODE_OPTIONS') env[key] = value;
    }
    const transport = new StdioClientTransport({
      command: process.execPath,
      // The daemon URL is never contacted: neither initialize nor the
      // template listing needs the daemon.
      args: [TSX_CLI, CLI_SRC, 'mcp', '--daemon-url', 'http://127.0.0.1:9'],
      cwd: DAEMON_ROOT,
      env,
      stderr: 'ignore',
    });
    client = new Client({ name: 'resource-templates-test', version: '0.0.0' });
    await client.connect(transport);

    expect(client.getServerCapabilities()?.resources).toBeDefined();
    await expect(client.listResourceTemplates()).resolves.toEqual({ resourceTemplates: [] });
  }, 30_000);
});
