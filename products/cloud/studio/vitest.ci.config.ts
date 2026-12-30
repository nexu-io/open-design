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
// vmThreads keeps each file isolated without loading every module again, which saves a third of the CPU time.
// These files need the real Node globals or timing, so they keep the pool that `npm test` uses.
const ownThread = [
  'src/bootLoading.test.ts',
  'src/components/editor/TopologyLens.test.tsx',
  'src/design/design.test.tsx',
  'src/hooks/timelineEditingHelpers.test.ts',
  'src/hooks/useClipboard.source.test.ts',
  'src/motion/AccountSettings.test.tsx',
  'src/motion/Magi2LaunchModal.test.tsx',
  'src/motion/SoundStudioWorkspace.test.tsx',
  'src/motion/Transcript.test.tsx',
  'src/motion/googleOneTap.test.tsx',
  'src/motion/magi2LaunchModalSuppression.test.tsx',
  'src/motion/observability.test.ts',
  'src/motion/odSilentSignIn.test.ts',
  'src/motion/videoLastFrame.test.ts',
  'src/opendesign/opendesignCloudExport.test.tsx',
  'src/opendesign/opendesignCloudPreview.test.tsx',
  'src/opendesign/opendesignCollabAndWorkspace.test.tsx',
  'src/player/hooks/useTimelinePlayer.shadowReload.test.ts',
  'src/player/sceneSwap.test.ts',
  'src/render/isolatedBrowserExport.test.ts',
  'src/startupFailureEntry.test.ts',
  'src/super-agent/CloudModelSwitch.test.tsx',
  'src/super-agent/gamePublish/taptapPublish.test.ts',
  'src/utils/studioUrlState.test.ts',
  'src/utils/useDeferredIframeSource.test.tsx',
];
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

const config = mergeConfig(base, {
  test: {
    env: { TEST_PARTS: JSON.stringify(parts) },
    runner: path.join(import.meta.dirname, 'vitest.ci.runner.ts'),
    projects: [
      { extends: true, test: { name: 'vm', pool: 'vmThreads', setupFiles: ['vitest.ci.setup.ts'], include: base.test!.include, exclude: ownThread } },
      { extends: true, test: { name: 'threads', include: ownThread } },
    ],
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
config.test.include = []; // Projects add to this list, so each one names its own files.
export default config;
