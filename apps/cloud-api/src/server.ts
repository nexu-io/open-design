import { createApp } from './app.js';
import { createProbes } from './health.js';
import { createRuntimeFromEnv } from './runtime.js';

const host = process.env.BIND_HOST ?? '0.0.0.0';
const port = Number(process.env.PORT ?? 4173);
if (!host.trim() || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Invalid BIND_HOST or PORT');
}

const runtime = createRuntimeFromEnv(process.env);
const server = createApp(process.env.PREVIEW_PUBLIC_ORIGIN, createProbes(process.env), runtime.design);
server.listen(port, host, () => console.log(`Cloud API listening on ${host}:${port}`));

let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  server.close(() => {
    runtime.close().catch(() => {
      console.error('Failed to close Cloud API runtime');
      process.exitCode = 1;
    });
  });
  setTimeout(() => server.closeAllConnections(), 5000).unref();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
