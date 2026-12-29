import assert from 'node:assert/strict';
import path from 'node:path';
import { syncPrismGameTemplates } from '../shared/prism-game-templates.ts';

const [environment, cache] = process.argv.slice(2);
assert(environment && cache, 'Usage: node scripts/sync-prism-game-templates.ts <dev|prod> <local-cache>');
console.log(JSON.stringify(await syncPrismGameTemplates(environment, path.resolve(cache))));
