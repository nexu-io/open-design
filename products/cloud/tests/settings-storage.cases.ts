import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readSettings, readWorkspacePaidGenerationPolicy, retryBusyFs, writeSettings } from '../gateway/settings-storage.ts';
import { setConversationStores } from '../gateway/conversation-store-bindings.ts';
import type { ConversationStores } from '../src/contracts/agent-conversations.ts';
import { renameWithWinRetry } from '../shared/fs-retry.ts';
import { mediaGenerationError, mediaGenerationErrorCategory } from '../tracking/tool-fields.ts';

function errno(code: string, message = code): NodeJS.ErrnoException {
  return Object.assign(new Error(message), { code });
}

test('retryBusyFs retries Windows EBUSY/EPERM/EACCES and succeeds', async () => {
  const codes = ['EBUSY', 'EPERM', 'EACCES'];
  const delays: number[] = [];
  let calls = 0;
  const result = await retryBusyFs(async () => {
    const idx = calls++;
    if (idx < codes.length) throw errno(codes[idx]);
    return 'ok';
  }, {
    platform: 'win32',
    maxAttempts: 5,
    baseDelayMs: 10,
    maxDelayMs: 30,
    delay: async (ms) => { delays.push(ms); },
  });

  assert.equal(result, 'ok');
  assert.equal(calls, 4);
  assert.deepEqual(delays, [10, 20, 30]);

  // Deadline mode (used by shared/source-update.ts) + renameWithWinRetry
  const deadlineDelays: number[] = [];
  let renameCalls = 0;
  await renameWithWinRetry('/a', '/b', {
    platform: 'win32',
    deadlineMs: 500,
    baseDelayMs: 60,
    delay: async (ms) => { deadlineDelays.push(ms); },
    renameFn: (async () => {
      renameCalls++;
      if (renameCalls < 3) throw errno('EBUSY');
    }) as unknown as typeof fs.rename,
  });
  assert.equal(renameCalls, 3);
  assert.deepEqual(deadlineDelays, [60, 60]);
});

test('retryBusyFs does not retry on non-Windows platforms', async () => {
  let calls = 0;
  await assert.rejects(
    retryBusyFs(async () => {
      calls++;
      throw errno('EBUSY');
    }, { platform: 'darwin', maxAttempts: 5, baseDelayMs: 1 }),
    (err: unknown) => (err as NodeJS.ErrnoException)?.code === 'EBUSY',
  );
  assert.equal(calls, 1);
});

test('readSettings recovers from transient Windows lock and partial-JSON read errors', async () => {
  let calls = 0;
  const mockReadFile = (async () => {
    calls++;
    if (calls === 1) throw errno('EPERM', 'sharing violation');
    if (calls === 2) return '{"incomplete":';
    return JSON.stringify({ id: 'session-1', plan: 'plus' });
  }) as unknown as typeof fs.readFile;

  const data = await readSettings('/fake/session.json', {}, {
    platform: 'win32',
    maxAttempts: 4,
    baseDelayMs: 1,
    fsOps: { readFile: mockReadFile },
  });

  assert.deepEqual(data, { id: 'session-1', plan: 'plus' });
  assert.equal(calls, 3);
});

test('readSettings returns fallback immediately on ENOENT without retrying', async () => {
  let calls = 0;
  const mockReadFile = (async () => {
    calls++;
    throw errno('ENOENT', 'no such file');
  }) as unknown as typeof fs.readFile;

  const fallback = { empty: true };
  const data = await readSettings('/fake/missing.json', fallback, {
    platform: 'win32',
    maxAttempts: 5,
    baseDelayMs: 1,
    fsOps: { readFile: mockReadFile },
  });

  assert.deepEqual(data, fallback);
  assert.equal(calls, 1);
});

test('readSettings preserves underlying cause and marks LOCAL_SETTINGS_UNREADABLE on terminal failure', async () => {
  const rootErr = errno('EBUSY', 'resource busy or locked');
  const mockReadFile = (async () => {
    throw rootErr;
  }) as unknown as typeof fs.readFile;

  let caught: unknown;
  try {
    await readSettings('/fake/session.json', {}, {
      platform: 'win32',
      maxAttempts: 3,
      baseDelayMs: 1,
      fsOps: { readFile: mockReadFile },
    });
  } catch (err) {
    caught = err;
  }

  assert.ok(caught instanceof Error);
  assert.equal(caught.message, 'Settings could not be read');
  assert.equal((caught as { code?: string }).code, 'LOCAL_SETTINGS_UNREADABLE');
  assert.equal((caught as { errorSource?: string }).errorSource, 'local');
  assert.equal(caught.cause, rootErr);
});

test('writeSettings retries Windows rename lock errors and tolerates temp cleanup failure', async () => {
  let renameCalls = 0;
  let rmCalled = 0;
  await writeSettings('/fake/dir/session.json', { id: 'abc' }, {
    platform: 'win32',
    maxAttempts: 4,
    baseDelayMs: 1,
    fsOps: {
      mkdir: (async () => undefined) as unknown as typeof fs.mkdir,
      writeFile: (async () => undefined) as unknown as typeof fs.writeFile,
      rename: (async () => {
        renameCalls++;
        if (renameCalls < 3) throw errno('EPERM', 'target file locked');
      }) as unknown as typeof fs.rename,
      rm: (async () => {
        rmCalled++;
        throw errno('EPERM', 'temp already gone');
      }) as unknown as typeof fs.rm,
    },
  });

  assert.equal(renameCalls, 3);
  assert.equal(rmCalled, 1);
});

test('writeSettings and readSettings round-trip cleanly on disk', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'om-settings-storage-'));
  try {
    const file = path.join(dir, 'nested', 'session.json');
    await writeSettings(file, { id: 'sess-42', confirmedPlan: 'plus' });
    const loaded = await readSettings<{ id?: string; confirmedPlan?: string }>(file, {});
    assert.deepEqual(loaded, { id: 'sess-42', confirmedPlan: 'plus' });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('mediaGenerationError maps local settings/storage failures to SAVE_FAILED (local_storage) even when wrapped by account polling', () => {
  const fsBusy = errno('EBUSY', 'resource busy');
  const settingsErr = Object.assign(new Error('Settings could not be read', { cause: fsBusy }), {
    code: 'LOCAL_SETTINGS_UNREADABLE',
    errorSource: 'local',
  });
  const gatewayDataErr = Object.assign(new Error('Model gateway data is unreadable', { cause: fsBusy }), {
    code: 'LOCAL_STORAGE_UNREADABLE',
    errorSource: 'local',
  });
  const wrappedPollingErr = new Error(
    'OpenDesign accepted this task, but its result could not be read. Check the original task before retrying.',
    { cause: settingsErr },
  );

  for (const [phase, err] of [
    ['submitting', settingsErr],
    ['polling', wrappedPollingErr],
    ['polling', gatewayDataErr],
    ['submitting', errno('EPERM', 'operation not permitted')],
  ] as const) {
    const code = mediaGenerationError(err, phase);
    assert.equal(code, 'SAVE_FAILED', `Expected SAVE_FAILED for ${phase}: ${err.message}`);
    assert.equal(mediaGenerationErrorCategory(code, phase, 'amr_account'), 'local_storage');
  }

  // Genuine upstream non-FS error with no HTTP status still classifies as PROVIDER_ERROR
  const missingTaskIdErr = new Error('Account provider did not return a task ID');
  assert.equal(mediaGenerationError(missingTaskIdErr, 'submitting'), 'PROVIDER_ERROR');
  assert.equal(mediaGenerationErrorCategory('PROVIDER_ERROR', 'submitting', 'amr_account'), 'upstream_error');
});

test('readWorkspacePaidGenerationPolicy fails closed when saved preferences cannot be read', async () => {
  const corrupt = await fs.mkdtemp(path.join(os.tmpdir(), 'om-paid-policy-'));
  const unreachable = await fs.mkdtemp(path.join(os.tmpdir(), 'om-paid-policy-bound-'));
  try {
    await fs.mkdir(path.join(corrupt, 'super-agent'), { recursive: true });
    await fs.writeFile(path.join(corrupt, 'super-agent', 'preferences.json'), '{not json');
    setConversationStores(unreachable, {
      preferences: { read: async () => { throw new Error('connection terminated'); } },
    } as unknown as ConversationStores);
    for (const directory of [corrupt, unreachable]) {
      assert.equal(await readWorkspacePaidGenerationPolicy(directory, { OPENMOTION_PAID_GENERATION_POLICY: 'auto' }), 'ask',
        'an environment auto does not override preferences that could not be read');
      assert.equal(await readWorkspacePaidGenerationPolicy(directory, { OPENMOTION_PAID_GENERATION_POLICY: 'forbid' }), 'forbid');
      assert.equal(await readWorkspacePaidGenerationPolicy(directory, {}), 'ask');
    }
  } finally {
    await fs.rm(corrupt, { recursive: true, force: true });
    await fs.rm(unreachable, { recursive: true, force: true });
  }
});
