// node --import: ends a test file that leaves timers or sockets open.
// --test-force-exit does this too, but it can exit before the last results are written, and they are lost silently.
import { after } from 'node:test';

// This runs before the file's own after() hooks, so the delay also has to cover those.
if (process.env.NODE_TEST_CONTEXT) after(() => { setTimeout(() => process.exit(), 15_000).unref(); });
