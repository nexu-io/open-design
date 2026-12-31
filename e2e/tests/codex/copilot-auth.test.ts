import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { AgentsResponse, ConnectionTestResponse } from '@open-design/contracts';
import { describe, expect, test } from 'vitest';

import { requestJson } from '@/vitest/http';
import { createSmokeSuite } from '@/vitest/suite';

describe('Codex Copilot GUI authentication', () => {
  test.skipIf(process.platform === 'win32')('[P1] a daemon without shell tokens detects Copilot, connects, and observes gh logout', async () => {
    const suite = await createSmokeSuite('codex-copilot-auth');
    const binDir = join(suite.scratchDir, 'bin');
    const ghHome = join(suite.scratchDir, 'gh');
    const tokenFile = join(ghHome, 'token');
    const invocations = join(suite.scratchDir, 'codex-invocations.jsonl');
    await mkdir(binDir, { recursive: true });
    await mkdir(ghHome, { recursive: true });
    await mkdir(suite.codexHomeDir, { recursive: true });
    await writeFile(tokenFile, 'fixture-copilot-token');
    const config = [
      'model = "gpt-6.2-sol"',
      'model_provider = "github_copilot"',
      '[model_providers.github_copilot]',
      'base_url = "https://api.githubcopilot.com"',
      'env_key = "GITHUB_TOKEN"',
      'wire_api = "responses"',
    ].join('\n');
    await writeFile(join(suite.codexHomeDir, 'config.toml'), config);

    // Generated executable fixtures are local CLI stand-ins. No real provider
    // credentials, GitHub account, or network requests are used by either CLI.
    async function executable(name: string, source: string) {
      const script = join(binDir, `${name}.cjs`);
      await writeFile(script, source);
      const bin = join(binDir, name);
      await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
      return bin;
    }
    await executable('gh', `
const fs = require('node:fs');
const path = require('node:path');
if (JSON.stringify(process.argv.slice(2)) !== JSON.stringify(['auth','token','--hostname','github.com'])) process.exit(2);
try { console.log(fs.readFileSync(path.join(process.env.GH_CONFIG_DIR, 'token'), 'utf8')); }
catch { console.error('Not logged into github.com'); process.exit(1); }
`);
    const codexBin = await executable('codex', `
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(invocations)}, JSON.stringify({args, tokenPresent: !!process.env.GITHUB_TOKEN}) + '\\n');
if (args[0] === '--version') { console.log('codex-cli 0.147.0'); process.exit(0); }
if (args.includes('--help')) { console.log('Usage: codex exec --json'); process.exit(0); }
if (args[0] === 'debug' && args[1] === 'models') {
  console.log(JSON.stringify({models:[{slug:'gpt-6.2-sol',display_name:'GPT-6.2-Sol'}]})); process.exit(0);
}
if (args[0] === 'login') { console.error('Not logged in'); process.exit(1); }
if (args[0] !== 'exec') process.exit(0);
if (process.env.GITHUB_TOKEN !== 'fixture-copilot-token') { console.error('Missing GITHUB_TOKEN'); process.exit(1); }
process.stdin.resume();
process.stdin.on('end', () => {
  for (const event of [
    {type:'thread.started',thread_id:'fixture-copilot-thread'},
    {type:'turn.started'},
    {type:'item.completed',item:{id:'message',type:'agent_message',text:'ok'}},
    {type:'turn.completed',usage:{input_tokens:1,output_tokens:1}},
  ]) console.log(JSON.stringify(event));
});
`);

    await suite.with.env({ GITHUB_TOKEN: null, GH_TOKEN: null, OPENAI_API_KEY: null, CODEX_API_KEY: null },
      () => suite.with.pathEntry(binDir, () => suite.with.toolsDev(async ({ runtime }) => {
        const daemonUrl = `http://127.0.0.1:${runtime.daemonPort}`;
        const agents = await requestJson<AgentsResponse>(daemonUrl, '/api/agents');
        expect(agents.agents.find((agent) => agent.id === 'codex')).toMatchObject({
          available: true, authStatus: 'ok', path: codexBin,
        });
        const result = await requestJson<ConnectionTestResponse>(daemonUrl, '/api/test/connection', {
          body: { mode: 'agent', agentId: 'codex', model: 'gpt-6.2-sol' },
        });
        expect(result).toMatchObject({ ok: true, kind: 'success', sample: 'ok' });
        const calls = (await readFile(invocations, 'utf8')).trim().split('\n')
          .map((line) => JSON.parse(line) as { args: string[]; tokenPresent: boolean });
        expect(calls.some((call) => call.args[0] === 'exec' && call.tokenPresent)).toBe(true);
        expect(calls.some((call) => call.args[0] === 'login')).toBe(false);
        expect(JSON.stringify(agents)).not.toContain('fixture-copilot-token');
        expect(JSON.stringify(result)).not.toContain('fixture-copilot-token');
        expect(await readFile(join(suite.codexHomeDir, 'config.toml'), 'utf8')).toBe(config);

        await unlink(tokenFile);
        const loggedOut = await requestJson<ConnectionTestResponse>(daemonUrl, '/api/test/connection', {
          body: { mode: 'agent', agentId: 'codex', model: 'gpt-6.2-sol' },
        });
        expect(loggedOut).toMatchObject({ ok: false, kind: 'agent_auth_required' });
        expect(loggedOut.detail).toContain('GitHub Copilot');
        expect(loggedOut.detail).toContain('GITHUB_TOKEN');
        const rescanned = await requestJson<AgentsResponse>(daemonUrl, '/api/agents');
        expect(rescanned.agents.find((agent) => agent.id === 'codex')).toMatchObject({ authStatus: 'missing' });
      }, { env: { GH_CONFIG_DIR: ghHome, CODEX_BIN: codexBin, OD_AGENT_HOME: suite.scratchDir } })));
  }, 180_000);
});
