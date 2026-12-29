import assert from 'node:assert/strict';
import { test } from 'node:test';
import { storageKey } from '@opendesignai/contracts';
import { createFakeHost } from '@opendesignai/contracts/testing';
import { connectShell } from '@opendesignai/shell-sdk';
import manifest from '../../../open-design.json' with { type: 'json' };
import { createGameStorage } from './index.ts';

test('same-origin local and session migrations preserve suffixes and never resurrect removed copies', async t => {
  const { legacyKeys, schemaVersion } = manifest.od.storage;
  const shell = createFakeHost({ product: manifest.name, legacyKeys, storageSchemaVersion: schemaVersion });
  const sdk = await connectShell(shell.context().bridge);
  const controller = new AbortController();
  t.after(() => controller.abort());
  const account = { owner: () => '["user","team"]', diskless: () => true, subscribe: () => () => {} };
  const examples = [
    ['local', 'om.game-feed.audio.v1', 'feed.audio.v1'],
    ['local', 'og.remix-flow.ai-themes.v1:cloud:user:team', 'remix.ai-themes.v1:cloud:user:team'],
    ['session', 'og.remix-flow.session.v3:cloud:user:team', 'remix.session.v3:cloud:user:team'],
    ['local', 'motion.super-agent.read-result.chat-1', 'agent.read-result:chat-1'],
    ['session', 'motion.super-agent.viewed-presentation.chat-2', 'agent.viewed-presentation:chat-2'],
  ];
  const { local, session } = shell.state.storage;
  session.set('om:sa-guest-send-draft', 'unbound');
  local.set('og.remix-flow.ai-themes.v1:cloud:user:other', 'foreign');
  for (const [area, name] of examples) shell.state.storage[area].set(name, name);
  const storage = await createGameStorage(sdk, account, controller.signal);
  assert.equal(storage.read('session', 'om:sa-guest-send-draft'), null);
  assert.equal(local.has(storageKey('game', 'remix.ai-themes.v1:cloud:user:other', schemaVersion)), false);
  for (const [area, name, target] of examples) {
    if (name.startsWith('motion.')) await storage.hydrate(area, [name]);
    assert.equal(storage.read(area, name), name);
    assert.equal(shell.state.storage[area].get(storageKey('game', target, schemaVersion)), name);
    storage.write(area, name, null);
    await storage.flush();
    await storage.hydrate(area, [name]);
    assert.equal(storage.read(area, name), null);
    assert.equal(shell.state.storage[area].get(name), name);
  }
});
