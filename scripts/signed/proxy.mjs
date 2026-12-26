import { createServer } from 'node:http';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { command } from '../intel/launch.mjs';
import { temp, wait } from '../intel/ui.mjs';

const state = join(temp, 'signed-network');
const setup = (...args) => command('sudo', ['-n', '/usr/sbin/networksetup', ...args]);
export function reset() {
  if (!existsSync(state)) return;
  const service = readFileSync(state, 'utf8');
  setup('-setautoproxystate', service, 'off');
  assert.doesNotMatch(command('scutil', ['--proxy']), /ProxyAutoConfigEnable : 1/);
  rmSync(state);
}
let serial = 0;
export async function route(port, domain) {
  reset();
  const device = command('/sbin/route', ['-n', 'get', 'default']).match(/interface: (\S+)/)[1];
  const lines = setup('-listnetworkserviceorder').split('\n');
  const index = lines.findIndex(line => line.includes('Device: ' + device + ')'));
  assert.ok(index > 0);
  const service = lines[index - 1].replace(/^\(\d+\) /, '').trim();
  assert.doesNotMatch(command('scutil', ['--proxy']), /(?:ProxyAutoConfig|HTTP|HTTPS|SOCKS)Enable : 1/);
  let hits = 0;
  const pac = createServer((req, res) => {
    hits++;
    res.writeHead(200, { 'Content-Type': 'application/x-ns-proxy-autoconfig', 'Cache-Control': 'no-store' });
    res.end('function FindProxyForURL(url, host) { return host == "' + domain + '" ? "PROXY 127.0.0.1:' + port + '" : "DIRECT"; }');
  });
  pac.listen(0, '127.0.0.1');
  await once(pac, 'listening');
  const url = 'http://127.0.0.1:' + pac.address().port + '/' + ++serial + '.pac';
  writeFileSync(state, service);
  setup('-setautoproxyurl', service, url);
  setup('-setautoproxystate', service, 'on');
  await wait(() => command('scutil', ['--proxy']).includes(url), 8);
  await sleep(700);
  return {
    hits: () => hits,
    close() { reset(); pac.closeAllConnections(); pac.close(); },
  };
}
