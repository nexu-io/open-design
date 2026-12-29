import { cleanupLocalIntegrations } from './cleanup.ts';

// Standalone packaged entry. Never start a server, bootstrap hosts or sign in.
const deadline = setTimeout(() => process.exit(2), 25_000);
try {
  const result = await cleanupLocalIntegrations();
  process.exitCode = result.ok ? 0 : 1;
} finally {
  clearTimeout(deadline);
}
