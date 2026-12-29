import { apiUrl } from '../../../shared/api-paths';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { AUTH_REQUEST } from '../../../packages/observability/auth-privacy';

it('classifies resolved sign-in paths independently of the query, fragment and business identifiers', () => {
  for (const url of [
    'auth/session', 'https://id.example.test/api/auth', 'https://id.example.test/api/v1/auth/providers', '/cloud-api/auth/session',
    '/studio/_api/game/auth/embedded/start', '/studio/_api/site/motion-api/auth/session',
    'https://id.example.test/api/catalog/../auth/sign-in/email?next=/projects',
  ]) expect(AUTH_REQUEST.test(url), url).toBe(true);
  for (const url of [
    'https://app.example.test/api/catalog?next=/auth/session', apiUrl('catalog#/auth/session'),
    'https://app.example.test/api/projects/auth/files', '/studio/_api/site/cloud-api/projects/auth/files',
    'https://auth/catalog', apiUrl('author'), 'https://app.example.test/api/auth/../catalog',
  ]) expect(AUTH_REQUEST.test(url), url).toBe(false);
});

function clientTransport(source: string) {
  const file = ts.createSourceFile('client.tsx', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  let xhr = false;
  let fetch = false;
  function visit(node: ts.Node) {
    if (ts.isIdentifier(node) && node.text === 'XMLHttpRequest') xhr = true;
    if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression) &&
        node.argumentExpression.text === 'XMLHttpRequest') xhr = true;
    if (ts.isCallExpression(node)) {
      const target = ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression;
      if (
        (ts.isIdentifier(target) && ['fetch', 'fetcher', 'browserRequest'].includes(target.text))
        || node.arguments.some(arg => ts.isIdentifier(arg) && arg.text === 'fetch')
      ) {
        fetch = true;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return { xhr, fetch };
}

it('distinguishes transport syntax from comments and text', () => {
  expect(clientTransport(`// XMLHttpRequest
    const text = "new XMLHttpRequest(); fetch()";`)).toEqual({ xhr: false, fetch: false });
  expect(clientTransport('window.fetch(url); new XMLHttpRequest()')).toEqual({ xhr: true, fetch: true });
  expect(clientTransport("new window['XMLHttpRequest']()").xhr).toBe(true);
});

it('keeps sign-in, registration, verification and session clients on the protected fetch transport', () => {
  const clients = ['EmbeddedLoginModal.tsx', 'AccountSettings.tsx', 'hostedSignout.ts', 'oneTapAccountCheck.ts', 'googleOneTap.tsx', 'upgradeIntent.ts', '../api/amrSession.ts', 'gatewayClient.ts', 'diagnosticRequests.ts'];
  const path = (name: string) => fileURLToPath(new URL(name, import.meta.url));
  // Include optional sign-in clients when those routes are present.
  for (const name of ['../api/directEmail.ts', '../api/hostedPopup.ts']) {
    if (existsSync(path(name))) clients.push(name);
  }
  for (const name of ['AccountSettings.tsx', ...clients, 'hostedSignout.ts', 'EmbeddedAuthForm.tsx']) {
    const { xhr, fetch } = clientTransport(readFileSync(path(name), 'utf8'));
    expect(xhr, name).toBe(false);
    if (clients.includes(name)) expect(fetch, name).toBe(true);
  }
});
