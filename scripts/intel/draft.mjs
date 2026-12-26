// Independent storage probe, never touch the active Chromium profile or launch the GUI.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
const [, , app, root, mode, marker] = process.argv;
const { bootstrapDesktopShell } = await import(pathToFileURL(join(app, 'Contents/Resources/app/dist/main.js')));
const shell = bootstrapDesktopShell(root);
const draft = { draftId: 'intel-rehearsal', revision: 1, payloadJson: JSON.stringify(marker), updatedAtMs: 1234 };
try {
  if (mode === 'save') shell.shellStore.saveDraft(draft);
  assert.deepEqual(shell.shellStore.getDraft(draft.draftId), draft);
} finally {
  assert.equal(shell.shutdown(), 'complete');
}
