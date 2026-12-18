// Compatibility entrypoint required by od-platform's build-test-app workflow.
import { pnpm } from './pnpm.ts';

pnpm('--filter', '@open-design/web...', 'install', '--frozen-lockfile', '--ignore-scripts');
