// Compatibility entrypoint required by od-platform's build-test-app workflow.
import { checkSource, pnpm } from './pnpm.ts';

const source = checkSource();
pnpm('--filter', '@open-design/web...', 'install', '--frozen-lockfile', '--ignore-scripts');
checkSource(source);
