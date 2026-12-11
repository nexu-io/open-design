/* This script is only invoked inside the isolated Test image validation job. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const base = 'http://127.0.0.1:4173/api/design';
const fixed = 'https://apps-test.powerformer.net';
const headers = { 'x-forwarded-host': new URL(fixed).host, 'x-forwarded-proto': 'https', Origin: fixed };

let ready = false;
for (let attempt = 0; attempt < 60; attempt++) {
  ready = await fetch('http://127.0.0.1:8081/readyz', { signal: AbortSignal.timeout(2000) })
    .then(response => response.ok, () => false);
  if (ready) break;
  await delay(500);
}
assert(ready, 'Test daemon readiness');

const request = (path: string, init: RequestInit = {}) =>
  fetch(base + path, { ...init, headers: { ...headers, ...init.headers } });
const id = randomUUID();
const project = '/api/projects/' + id;
const created = await request('/api/projects', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ id, name: 'Synthetic Test validation', skillId: null, designSystemId: null }),
});
assert(created.ok, 'synthetic project creation');
const form = new FormData();
form.append('files', new Blob(['<html><head><link href="./theme.css" rel="stylesheet"></head><body>Synthetic Test validation</body></html>'], { type: 'text/html' }), 'page.html');
form.append('files', new Blob(['body { background: #eff6e9; }'], { type: 'text/css' }), 'theme.css');
assert((await request(project + '/upload', { method: 'POST', body: form })).ok, 'synthetic file upload');
const files = await request(project + '/files');
assert(files.ok && (await files.json()).files.some((file: { name: string }) => file.name === 'page.html'));
const raw = await request(project + '/raw/page.html');
assert(raw.ok && raw.headers.get('content-security-policy')?.includes('sandbox'));
assert((await raw.text()).includes('Synthetic Test validation'));
const mint = await request(project + '/preview-url?file=page.html');
assert(mint.ok);
const scope = await mint.json();
const scopePath = scope.url.slice(0, scope.url.lastIndexOf('/'));
assert((await request(scopePath + '/renew', { method: 'POST', headers: { 'x-od-preview-scope-renewal': '1' } })).ok);
assert((await request(project + '/tabs', { method: 'PUT', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ tabs: ['page.html'], active: 'page.html', browserTabs: [], hasSavedState: true, updatedAt: Date.now() }) })).ok);
const css = await request(scope.url.replace(/page\.html$/, 'theme.css'), { headers: { Origin: 'null' } });
assert(css.ok && (await css.text()).includes('#eff6e9'));
assert.equal((await request('/api/app-config', { method: 'PUT', body: '{}' })).status, 404);
assert.equal((await fetch(base + '/api/projects')).status, 403);
assert((await request(project, { method: 'DELETE' })).ok);
console.log('Synthetic daemon round trip and access boundaries passed');
