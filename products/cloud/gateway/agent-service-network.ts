import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';
import { runtimeEnv } from '../shared/runtime-env.ts';
import { isPublicAddress, resolvePublicAddresses } from './network.ts';

const blocked = 'Agent service points to a non-public address';
// Service destinations also exclude documentation, transition and platform addresses
// that generic provider validation can allow.
const reserved = new BlockList();
reserved.addAddress('168.63.129.16');
reserved.addSubnet('192.88.99.0', 24);
reserved.addSubnet('198.51.100.0', 24);
reserved.addSubnet('203.0.113.0', 24);
reserved.addSubnet('2001::', 23, 'ipv6');
reserved.addSubnet('3fff::', 20, 'ipv6');

function requirePublic(address: string) {
  if (!isPublicAddress(address) || reserved.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4')) {
    throw new Error(blocked);
  }
}

export function validateServiceHost(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (runtimeEnv.deploymentMode() !== 'local' && isIP(host)) requirePublic(host);
}

type ServiceRequest = {
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  signal: AbortSignal;
  body?: string;
};

export async function fetchService(raw: string, init: ServiceRequest): Promise<Response> {
  if (runtimeEnv.deploymentMode() === 'local') return fetch(raw, { ...init, redirect: 'error' });

  const url = new URL(raw);
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = await resolvePublicAddresses(hostname, init.signal, blocked, {
    lookup: name => dns.lookup(name, { all: true }),
    // Hosted services have no desktop proxy exception for synthetic addresses.
    publicDns: async () => [],
  });
  for (const { address } of addresses) requirePublic(address);

  // Keep the hostname for TLS and Host. Never reuse a pooled socket or follow a redirect.
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const request = transport.request(url, {
      method: init.method, headers: init.headers, signal: init.signal, agent: false,
      family: addresses[0].family,
      lookup: (_host, _options, done) => done(null, addresses[0].address, addresses[0].family),
    }, res => {
      const status = res.statusCode ?? 502;
      if (status >= 300 && status < 400) {
        res.destroy();
        reject(new Error('Agent service redirects are not allowed'));
        return;
      }
      if (status < 200 || status > 599 || status === 204 || status === 205) {
        res.destroy();
        resolve(new Response(null, { status: status < 200 || status > 599 ? 502 : status }));
        return;
      }
      const headers = new Headers();
      if (res.headers['content-length']) headers.set('content-length', res.headers['content-length']);
      resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, { status, headers }));
    });
    request.on('error', () => reject(new Error('Agent service request failed')));
    request.setTimeout(60_000, () => request.destroy(new Error('Agent service timed out')));
    request.end(init.body);
  });
}
