// Run the reviewed reader in Electron, separate from the signed app's live Help check.
// HTTPS CONNECT cannot deliver an HTTP login redirect without replacing server trust.
import { app, session } from 'electron';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { route, reset } from './proxy.mjs';

const temp = process.argv[3];
app.setPath('userData', join(temp, 'probe-user'));
const stage = name => writeFileSync(join(temp, 'probe-stage'), name);
const rows = [];
const save = () => writeFileSync(join(temp, 'probe.json'), JSON.stringify(rows));
try {
  stage('load');
  const { readUpdate } = await import(process.argv[4] === 'signed'
    ? pathToFileURL('/Applications/OpenDesign.app/Contents/Resources/app/dist/update-network.js')
    : '../../apps/desktop/dist/update-network.js');
  const host = 'env.invalid';
  const url = 'http://' + host + '/update';
  let events;
  let mode;
  const server = createServer((req, res) => {
    if (req.url !== url || req.method !== 'GET' || req.headers.cookie || req.headers.authorization) {
      return res.writeHead(403).end();
    }
    const status = { portal: 302, auth: 407, pac: 200, recovery: 200 }[mode];
    events.push({ method: 'GET', target: 'fixture', status });
    if (mode === 'portal') res.writeHead(status, { Location: 'http://portal.invalid/' });
    if (mode === 'auth') res.writeHead(status, { 'Proxy-Authenticate': 'Basic realm="fixture"' });
    res.end('local');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  stage('system PAC');
  const pac = await route(port, host);
  stage('ready');
  await app.whenReady();
  stage('resolve');
  const profile = session.fromPartition('desktop-update', { cache: false });
  await profile.resolveProxy('http://127.0.0.1/');
  async function attempt(kind) {
    mode = kind;
    events = [];
    const configured = (await profile.resolveProxy(url)) === 'PROXY 127.0.0.1:' + port;
    let body = '', outcome = 'ok';
    try { await readUpdate(url, AbortSignal.timeout(8000), async chunk => { body += Buffer.from(chunk).toString(); }); }
    catch (error) { outcome = ['proxy', 'redirect', 'offline'].includes(error.kind) ? error.kind : 'unexpected'; }
    const expected = { portal: 'redirect', auth: 'proxy' }[kind] ?? 'ok';
    return { configured, events, outcome, pacHits: pac.hits(), pass: configured && pac.hits() > 0 &&
      events.length > 0 && outcome === expected && body === (expected === 'ok' ? 'local' : '') };
  }
  stage('requests');
  for (let i = 1; i <= 10; i++) {
    for (const kind of ['portal', 'auth', 'pac']) {
      const row = { key: kind + i, first: await attempt(kind) };
      rows.push(row);
      save();
      row.recovery = await attempt('recovery');
      row.status = row.first.pass && row.recovery.pass ? 'pass' : 'fail';
      save();
    }
  }
  stage('complete');
  pac.close();
  server.close();
  app.exit(0);
} catch {
  reset();
  app.exit(1);
}
