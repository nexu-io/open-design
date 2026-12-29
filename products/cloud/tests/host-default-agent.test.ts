import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { windowsCodexAppCandidates } from '../gateway/agents.ts';
import { hostAppAgents, hostAppLabel, pickDefaultAgent } from '../shared/host-default-agent.ts';
import { localAgents, type LocalAgent } from '../shared/local-agents.ts';
import { hostAgents } from '../tracking/host.ts';

const mk = (id: string, overrides: Partial<LocalAgent> = {}): LocalAgent => ({
  ...localAgents.find(agent => agent.id === id)!,
  installed: true,
  auth: 'signed-in',
  models: [{ id: `${id}-model`, label: `${id} Model`, source: 'cli' }],
  ...overrides,
});

test('host app table only names known host buckets and local Agent ids', () => {
  const agentIds = new Set(localAgents.map(agent => agent.id));
  for (const [host, entry] of Object.entries(hostAppAgents)) {
    assert((hostAgents as readonly string[]).includes(host), host);
    for (const engine of entry.engines) assert(agentIds.has(engine), `${host} -> ${engine}`);
  }
  // Every named host bucket is covered; only the catch-all buckets stay unmapped.
  assert.deepEqual(hostAgents.filter(host => !Object.hasOwn(hostAppAgents, host)), ['other', 'unknown']);
  // A host whose bucket is also a local Agent id preselects that Agent.
  for (const host of hostAgents) if (agentIds.has(host)) assert(hostAppAgents[host].engines.includes(host), host);
  assert.equal(hostAppLabel('codex'), 'Codex');
  assert.equal(hostAppLabel('unknown'), null);
  assert.equal(hostAppLabel('other'), null);
  assert.equal(hostAppLabel('constructor'), null);
  assert.equal(hostAppLabel(null), null);
});

test('the launching app Agent is preselected only when it can run', () => {
  const agy = mk('antigravity', { connectedAt: '2026-11-30T12:00:00.000Z' });
  const codex = mk('codex', { connectedAt: '2026-11-30T08:00:00.000Z' });
  const claude = mk('claude', { connectedAt: '2026-11-30T09:00:00.000Z' });
  const dsh = mk('deepseek-harness');

  // Codex opened Studio: Codex wins over the more recently connected Antigravity.
  assert.deepEqual(pickDefaultAgent([agy, codex, claude], null, 'codex')?.agent.id, 'codex');
  assert.equal(pickDefaultAgent([agy, codex, claude], null, 'codex')?.source, 'host');
  assert.equal(pickDefaultAgent([agy, codex, claude], null, 'claude')?.agent.id, 'claude');
  assert.equal(pickDefaultAgent([agy, codex, dsh], null, 'deepseek')?.agent.id, 'deepseek-harness');

  // The host Agent is not installed or signed out: fall back to the previous most-recent rule.
  const missing = mk('codex', { installed: false });
  const signedOut = mk('codex', { auth: 'signed-out' });
  for (const unavailable of [missing, signedOut]) {
    const pick = pickDefaultAgent([agy, unavailable, claude], null, 'codex');
    assert.equal(pick?.agent.id, 'antigravity');
    assert.equal(pick?.source, 'preferred');
  }

  // Unknown or unmapped callers keep the previous rule.
  assert.equal(pickDefaultAgent([agy, codex], null, null)?.agent.id, 'antigravity');
  assert.equal(pickDefaultAgent([agy, codex], null, 'unknown')?.agent.id, 'antigravity');
  assert.equal(pickDefaultAgent([agy, codex], null, 'chatgpt')?.agent.id, 'antigravity');
});

test('a runnable saved default always wins and an unavailable one is skipped', () => {
  const codex = mk('codex');
  const claude = mk('claude');
  const saved = { agent: 'claude', model: 'opus', reasoning: 'high' };
  const pick = pickDefaultAgent([codex, claude], saved, 'codex');
  assert.equal(pick?.agent.id, 'claude');
  assert.equal(pick?.source, 'saved');
  assert.deepEqual(pick?.choice, saved);

  const uninstalledSaved = pickDefaultAgent([codex, mk('claude', { installed: false })], saved, 'codex');
  assert.equal(uninstalledSaved?.agent.id, 'codex');
  assert.equal(uninstalledSaved?.source, 'host');
});

test('nothing runnable means no default, never an uninstalled first-listed Agent', () => {
  const agents = localAgents.map(agent => mk(agent.id, { installed: false }));
  assert.equal(pickDefaultAgent(agents, null, 'codex'), null);
  assert.equal(pickDefaultAgent(agents, { agent: 'antigravity', model: 'default' }, null), null);
  assert.equal(pickDefaultAgent([], null, 'codex'), null);
});

test('Windows Codex App candidates cover per-user, machine and Store installs', async () => {
  const env = {
    LOCALAPPDATA: 'C:\\Users\\Ada\\AppData\\Local',
    ProgramFiles: 'C:\\Program Files',
    ProgramW6432: 'C:\\Program Files',
    USERPROFILE: 'C:\\Users\\Ada',
  };
  const listed: string[] = [];
  const candidates = await windowsCodexAppCandidates(env, async dir => {
    listed.push(dir);
    return ['Microsoft.Paint_1_x64__a', 'OpenAI.Codex_1.0.0.0_x64__abc', 'OpenAI.Codex_2.0.0.0_x64__abc', 'OpenAI.ChatGPT-Desktop_1.2026.0_x64__xyz'];
  });
  assert.deepEqual(listed, ['C:\\Program Files\\WindowsApps'], 'duplicate Program Files roots are probed once');
  assert(candidates.every(candidate => path.win32.isAbsolute(candidate) && candidate.endsWith('codex.exe')));
  assert(candidates.includes('C:\\Users\\Ada\\AppData\\Local\\Programs\\Codex\\resources\\codex-cli\\bin\\codex.exe'));
  assert(candidates.includes('C:\\Users\\Ada\\AppData\\Local\\Programs\\ChatGPT\\resources\\codex-cli\\bin\\codex.exe'));
  assert(candidates.includes('C:\\Program Files\\Codex\\resources\\codex-cli\\bin\\codex.exe'));
  assert(candidates.includes('C:\\Users\\Ada\\AppData\\Local\\Microsoft\\WindowsApps\\codex.exe'));
  assert(candidates.includes('C:\\Users\\Ada\\.codex\\bin\\codex.exe'));
  assert(!candidates.some(candidate => candidate.includes('Microsoft.Paint')));
  // Newer Store packages are probed before older ones.
  const newer = candidates.indexOf('C:\\Program Files\\WindowsApps\\OpenAI.Codex_2.0.0.0_x64__abc\\app\\resources\\codex-cli\\bin\\codex.exe');
  const older = candidates.indexOf('C:\\Program Files\\WindowsApps\\OpenAI.Codex_1.0.0.0_x64__abc\\app\\resources\\codex-cli\\bin\\codex.exe');
  assert(newer >= 0 && older > newer);
  assert(candidates.some(candidate => candidate.startsWith('C:\\Program Files\\WindowsApps\\OpenAI.ChatGPT-Desktop_')));
  // Per-user installs come first.
  assert(candidates[0].startsWith('C:\\Users\\Ada\\AppData\\Local\\Programs\\'));
});

test('Windows Codex App candidates tolerate a missing environment and an unreadable Store folder', async () => {
  assert.deepEqual(await windowsCodexAppCandidates({}, async () => { throw new Error('unreachable'); }), []);
  const candidates = await windowsCodexAppCandidates({ ProgramFiles: 'D:\\Apps' }, async () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); });
  assert(candidates.length > 0);
  assert(candidates.every(candidate => candidate.startsWith('D:\\Apps\\') && !candidate.includes('WindowsApps')));
});
