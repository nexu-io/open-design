import path from 'node:path';
import { mergeConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import base from './vitest.config';

// CI only. Each of the slowest files is cut before these tests, and every part runs in a different shard.
// Titles keep the cuts in place when tests are added: some tests rely on the page the one before them loaded.
const cuts: Record<string, string[]> = {
  'src/motion/WorkspacePageNavigation.test.tsx': [
    'localizes every top navigation destination and workspace rail label in Chinese',
    'surfaces Game Studio on home through the top bar, the deduplicated game shelf and the Agent box',
  ],
  'src/motion/signoutConfirmation.test.tsx': [
    "guards a first submission that returns 'cancelled' (settings=false)",
    'checks an extracted last frame (edited=true, settings=true)',
    "leaves nothing behind after a confirmed sign-out on '/motion' '.om-sa-composer-editor' (desktop=false)",
  ],
  'src/super-agent/SuperAgentWorkspace.test.tsx': [
    'supports web preview device toolbar, browser options menu, and visual element annotation into composer',
    'switches Design modules from the deck and updates the footer without a duplicate module picker',
  ],
};
const [shard, shards] = process.env.SHARD!.split('/').map(Number);
let next = 1;
/** Where this shard's part starts and where the next one starts, by file. */
const parts: Record<string, [string | undefined, string | undefined]> = {};
const split = new Set<string>();
for (const [name, titles] of Object.entries(cuts)) {
  if (titles.length >= shards) continue; // Too few shards for one part each.
  const file = path.join(import.meta.dirname, name);
  split.add(file);
  const part = (shard - next % shards + shards) % shards;
  if (part <= titles.length) parts[file] = [titles[part - 1], titles[part]];
  next += titles.length + 1;
}

export default mergeConfig(base, {
  test: {
    env: { TEST_PARTS: JSON.stringify(parts) },
    runner: path.join(import.meta.dirname, 'vitest.ci.runner.ts'),
    sequence: {
      sequencer: class extends BaseSequencer {
        async shard(files: TestSpecification[]) {
          const whole = files.filter(file => !split.has(file.moduleId));
          return [...files.filter(file => file.moduleId in parts), ...await super.shard(whole)];
        }
      },
    },
  },
});
