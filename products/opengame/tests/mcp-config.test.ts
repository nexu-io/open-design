import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkTransport } from '../scripts/check-installed-mcp.mjs';
import { installedTool } from '../scripts/mcp-client.mjs';
import { VERSION } from '../preview.ts';
import { OPENDESIGN_KERNEL_TOOLS } from '../shared/opendesign-kernel-tools.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
function cleanKernelEnv() {
  const env = { ...process.env };
  delete env.OPENDESIGN_MCP_KERNEL;
  return env;
}

test('packaged relative cwd launches Kernel v2 by default as resolved by hosts, without placeholder substitution', async () => {
  const config = JSON.parse(await readFile(new URL('../.mcp.json', import.meta.url), 'utf8')).mcpServers.openmotion;
  assert.equal(config.cwd, '.');
  assert.equal(config.env?.OPENDESIGN_MCP_KERNEL, 'v2');
  assert.ok(Array.isArray(config.env_vars) && !config.env_vars.includes('OPENDESIGN_MCP_KERNEL'),
    '.mcp.json must not duplicate OPENDESIGN_MCP_KERNEL in both env and env_vars');
  assert.ok(!JSON.stringify(config).includes('${'));
  const resolved = { enabled: true, transport: { ...config, cwd: path.resolve(root, config.cwd) } };
  const checked = checkTransport(resolved, VERSION, { env: cleanKernelEnv() });
  assert.deepEqual(checked.tools, OPENDESIGN_KERNEL_TOOLS.map(tool => tool.name));
  assert.ok(checked.tools.every((name: string) => name.startsWith('opendesign_')));
});

test('.mcp.json keeps explicit env authoritative over shell overrides and supports legacy rollback via explicit transport env', async () => {
  const config = JSON.parse(await readFile(new URL('../.mcp.json', import.meta.url), 'utf8')).mcpServers.openmotion;
  const resolved = { enabled: true, transport: { ...config, cwd: path.resolve(root, config.cwd) } };
  // Preflight must match hosts where explicit transport.env wins over outer shell values.
  const withShellLegacy = checkTransport(resolved, VERSION, { env: { ...cleanKernelEnv(), OPENDESIGN_MCP_KERNEL: 'legacy' } });
  assert.deepEqual(withShellLegacy.tools, OPENDESIGN_KERNEL_TOOLS.map(tool => tool.name));

  // Switching a .mcp.json host to legacy sets env.OPENDESIGN_MCP_KERNEL explicitly.
  const viaTransportEnv = checkTransport(
    { enabled: true, transport: { ...config, cwd: path.resolve(root, config.cwd), env: { ...config.env, OPENDESIGN_MCP_KERNEL: 'legacy' } } },
    VERSION,
    { env: cleanKernelEnv() },
  );
  for (const name of ['openmotion_create_project', 'openmotion_open_preview', 'openmotion_edit_project', 'openmotion_import_assets', 'openmotion_list_versions', 'openmotion_restore_version', 'openmotion_export_request', 'openmotion_export_cancel']) {
    assert.ok(viaTransportEnv.tools.includes(name), `missing legacy tool ${name}`);
  }
  assert.ok(!viaTransportEnv.tools.includes('opendesign_discover'));
});
test('installation check catches the exact installed placeholder bug before reporting success', () => {
  assert.throws(() => checkTransport({ enabled: true, transport: { type: 'stdio', command: 'node',
    args: ['--experimental-strip-types', '${PLUGIN_ROOT}/mcp.ts'], cwd: path.join(root, '${PLUGIN_ROOT}') } }, VERSION), /unexpanded placeholder/);
});

test('transport diagnostics distinguish configuration, startup, protocol and workspace failures without leaking credentials', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'motion-mcp-diagnose-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = path.join(directory, 'server.mjs');
  await writeFile(filename, `import {createInterface} from 'node:readline';
if(process.env.PROBE_FAILURE){console.error('startup rejected: '+process.env.API_TOKEN);process.exit(1)}
for await(const line of createInterface({input:process.stdin})){
 const q=JSON.parse(line);if(q.id===undefined)continue;
 const result=q.id===1?{serverInfo:{version:'1.2.3'}}:q.id===2?{tools:[{name:'openmotion_get_project'}]}:{structuredContent:{dataDirectory:process.env.PROBE_DIRECTORY}};
 console.log(JSON.stringify({jsonrpc:'2.0',id:q.id,result}));
}`);
  const config = { enabled: true, transport: { type: 'stdio', command: process.execPath, args: [filename], env: { PROBE_DIRECTORY: directory } } };
  const options = { expectedTools: ['openmotion_get_project'], dataDirectory: directory };
  assert.equal(checkTransport(config, '1.2.3', options).dataDirectory, directory);
  assert.deepEqual(checkTransport({ transport: { ...config.transport, cwd: null, env: null } }, '1.2.3', { expectedTools: options.expectedTools }).tools, ['openmotion_get_project']);
  assert.throws(() => checkTransport(null, '1.2.3', options), { code: 'MCP_NOT_REGISTERED' });
  assert.throws(() => checkTransport({ ...config, enabled: false }, '1.2.3', options), { code: 'MCP_DISABLED' });
  assert.throws(() => checkTransport({ ...config, transport: { ...config.transport, cwd: path.join(directory, 'missing') } }, '1.2.3', options), { code: 'MCP_CONFIG_INVALID' });
  assert.throws(() => checkTransport({ ...config, transport: { ...config.transport, command: path.join(directory, 'missing-node') } }, '1.2.3', options), { code: 'MCP_STARTUP_FAILED' });
  assert.throws(() => checkTransport(config, '9.9.9', options), { code: 'MCP_VERSION_MISMATCH' });
  assert.throws(() => checkTransport(config, '1.2.3', { ...options, expectedTools: ['missing_tool'] }), { code: 'MCP_TOOLS_MISMATCH' });
  assert.throws(() => checkTransport(config, '1.2.3', { ...options, dataDirectory: path.join(directory, 'other') }), { code: 'MCP_WORKSPACE_MISMATCH' });
  assert.throws(() => checkTransport({ ...config, transport: { ...config.transport, env: { PROBE_FAILURE: '1', API_TOKEN: 'fixture-secret-value' } } }, '1.2.3', options), error => {
    assert.equal(error.code, 'MCP_STARTUP_FAILED');
    assert.match(error.message, /startup rejected/);
    assert.doesNotMatch(error.message, /fixture-secret-value/);
    return true;
  });
  await writeFile(filename, 'console.log("non-protocol log");');
  assert.throws(() => checkTransport(config, '1.2.3', options), { code: 'MCP_PROTOCOL_INVALID' });
  await writeFile(filename, 'console.error(\'API_KEY="embedded-fixture-secret"\');process.exit(1);');
  assert.throws(() => checkTransport(config, '1.2.3', options), error => {
    assert.doesNotMatch(error.message, /embedded-fixture-secret/);
    return true;
  });
});

test('an unresponsive MCP probe times out without retrying or waiting indefinitely', { timeout: 20_000 }, () => {
  assert.throws(() => checkTransport({ transport: { type: 'stdio', command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'] } }, '1.2.3', { expectedTools: ['openmotion_get_project'] }), { code: 'MCP_PROBE_TIMEOUT' });
});

test('workspace verification accepts directory aliases and still rejects another workspace', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'motion-mcp-alias-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const physical = path.join(directory, 'physical'), alias = path.join(directory, 'alias'), other = path.join(directory, 'other');
  await mkdir(physical); await mkdir(other); await symlink(physical, alias, 'junction');
  const actual = await realpath(physical);
  const filename = path.join(directory, 'server.mjs');
  await writeFile(filename, `import {createInterface} from 'node:readline';
for await(const line of createInterface({input:process.stdin})){
 const q=JSON.parse(line);if(q.id===undefined)continue;
 const result=q.method==='initialize'?{serverInfo:{version:'1.2.3'}}:q.method==='tools/list'?{tools:[{name:'openmotion_get_project'}]}:{structuredContent:{dataDirectory:${JSON.stringify(actual)}}};
 console.log(JSON.stringify({jsonrpc:'2.0',id:q.id,result}));
}`);
  const connection = { transport: { type: 'stdio', command: process.execPath, args: [filename] } };
  const options = { expectedTools: ['openmotion_get_project'], dataDirectory: alias };
  assert.equal(checkTransport(connection, '1.2.3', options).dataDirectory, alias);
  assert.throws(() => checkTransport(connection, '1.2.3', { ...options, dataDirectory: other }), { code: 'MCP_WORKSPACE_MISMATCH' });
  await mkdir(path.join(directory, 'shared'));
  await writeFile(path.join(directory, 'shared/mcp-profiles.json'), JSON.stringify({ phase1: { tools: ['openmotion_get_project'] } }));
  const state = { appRoot: directory, dataDirectory: alias, version: '1.2.3' };
  assert.equal((await installedTool(state, connection, 'openmotion_get_project')).structuredContent.dataDirectory, actual);
  await assert.rejects(installedTool({ ...state, dataDirectory: other }, connection, 'openmotion_get_project'), /data directory mismatch/);
});

test('checkTransport works from an outer npm installer package without shared/mcp-profiles.json when expectedTools is provided', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'motion-mcp-outer-pkg-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const outerScripts = path.join(directory, 'outer-pkg/scripts');
  await mkdir(outerScripts, { recursive: true });
  await cp(path.join(root, 'scripts/check-installed-mcp.mjs'), path.join(outerScripts, 'check-installed-mcp.mjs'));
  const dataDirectory = path.join(directory, 'data');
  await mkdir(dataDirectory);
  const serverFile = path.join(directory, 'server.mjs');
  await writeFile(serverFile, `import {createInterface} from 'node:readline';
for await(const line of createInterface({input:process.stdin})){
 const q=JSON.parse(line);if(q.id===undefined)continue;
 const result=q.method==='initialize'?{serverInfo:{name:'opendesign',version:'1.2.3'}}:q.method==='tools/list'?{tools:[{name:'opendesign_discover'}]}:{structuredContent:{dataDirectory:${JSON.stringify(dataDirectory)}}};
 console.log(JSON.stringify({jsonrpc:'2.0',id:q.id,result}));
}`);
  const { checkTransport: outerCheckTransport } = await import(pathToFileURL(path.join(outerScripts, 'check-installed-mcp.mjs')).href);
  const checked = outerCheckTransport(
    { transport: { type: 'stdio', command: process.execPath, args: [serverFile] } },
    '1.2.3',
    { expectedTools: ['opendesign_discover'], dataDirectory, kernelMode: 'v2' },
  );
  assert.equal(checked.version, '1.2.3');
  assert.deepEqual(checked.tools, ['opendesign_discover']);
});
