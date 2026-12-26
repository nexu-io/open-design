// Run the reviewed reader in Electron, separate from the signed app's live Help check.
// HTTPS CONNECT cannot deliver an HTTP login redirect without replacing server trust.
import { app, session } from 'electron';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { route, reset } from './proxy.mjs';

const temp = process.argv[3];
const data = join(temp, 'probe-user');
mkdirSync(data, { recursive: true });
app.setPath('userData', data);
app.setPath('sessionData', data);
const stage = name => writeFileSync(join(temp, 'probe-stage'), name);
const rows = [];
const save = () => writeFileSync(join(temp, 'probe.json'), JSON.stringify(rows));
// Electron delays ready until the entry module finishes evaluating.
async function probe() {
  stage('load');
  const dist = process.argv[4] === 'signed'
    ? '/Applications/OpenDesign.app/Contents/Resources/app/dist'
    : join(import.meta.dirname, '../../apps/desktop/dist');
  const { readUpdate, UpdateTransportError } = await import(pathToFileURL(join(dist, 'update-network.js')));
  const messages = JSON.parse(readFileSync(join(dist, 'update-messages.json')));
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
    catch (error) {
      outcome = error instanceof UpdateTransportError && ['proxy', 'redirect', 'offline'].includes(error.kind)
        ? error.kind : 'unexpected';
    }
    const expected = { portal: 'redirect', auth: 'proxy' }[kind] ?? 'ok';
    const mappedNotice = messages[outcome]?.en;
    const copyMatches = expected === 'ok' || mappedNotice === (expected === 'proxy'
      ? 'Sign in to your system proxy and try again.' : 'The update server redirected the request. Installation stopped.');
    return { configured, events, outcome, mappedNotice, pacHits: pac.hits(), pass: copyMatches && configured && pac.hits() > 0 &&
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
}
probe().catch(() => {
  try { reset(); } finally { app.exit(1); }
});
