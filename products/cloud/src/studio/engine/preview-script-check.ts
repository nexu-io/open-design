import { Session } from 'node:inspector/promises';
import { parentPort, workerData } from 'node:worker_threads';

// Use the worker's own V8 classic-script compiler. This session is in-process,
// opens no debugging port and neither persists nor runs the project script.
const source: string = workerData;
const session = new Session();
session.connect();
try {
  await session.post('Runtime.enable');
  const { exceptionDetails } = await session.post('Runtime.compileScript', {
    expression: source, sourceURL: 'preview.js', persistScript: false,
  });
  if (exceptionDetails && exceptionDetails.exception?.className !== 'SyntaxError') {
    throw new Error('Preview script compilation failed');
  }
  parentPort!.postMessage(!exceptionDetails);
} finally {
  session.disconnect();
}
