// node --import: ends a test file that leaves timers or sockets open.
// --test-force-exit does this too, but it can exit before the last results are written, and they are lost silently.
import { after } from 'node:test';

if (process.env.NODE_TEST_CONTEXT) after(() => { setTimeout(() => process.exit(), 5000).unref(); });
