import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

// Keep the policy in server/remake/url-ingest.ts without importing local downloaders
// (excluded from the service image). Reject mixed public/private DNS answers too.
const denied = new BlockList();
for (const subnet of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
  '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20',
]) {
  const [ip, prefix] = subnet.split('/');
  denied.addSubnet(ip, Number(prefix), isIP(ip) === 6 ? 'ipv6' : 'ipv4');
}
const unicast = new BlockList();
unicast.addSubnet('2000::', 3, 'ipv6');

function publicAddress(address: string) {
  if (isIP(address) === 4) return !denied.check(address);
  return isIP(address) === 6 && unicast.check(address, 'ipv6') && !denied.check(address, 'ipv6');
}

function unsafe() {
  return Object.assign(new Error('Public media URL required'), { code: 'UNSAFE_URL' });
}

export async function resolvePublicUrl(raw: string,
  resolve = (host: string) => lookup(host, { all: true, order: 'ipv4first' })) {
  const url = URL.parse(raw);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw unsafe();
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host || /(^|\.)(localhost|local|internal)$/i.test(host) ||
      (url.port && !['80', '443'].includes(url.port) && Number(url.port) < 1024)) throw unsafe();
  const family = isIP(host);
  const records = family ? [{ address: host, family }] : await resolve(host).catch(() => { throw unsafe(); });
  if (!records.length || records.some(record => !publicAddress(record.address))) throw unsafe();
  return { url, address: records[0].address };
}
