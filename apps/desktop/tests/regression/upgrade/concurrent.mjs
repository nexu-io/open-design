import assert from 'node:assert/strict';
import { build, draft } from './fixture.mjs';
const root = process.argv[2];
globalThis.profileRoot = root;
const api = await build();
const runtime = api.bootstrapDesktopShell(root);
assert.deepEqual(runtime.shellStore.getDraft('unsent'), draft('shell'));
runtime.shellStore.saveDraft({ ...draft('second process'), draftId: 'concurrent' });
runtime.shutdown();
