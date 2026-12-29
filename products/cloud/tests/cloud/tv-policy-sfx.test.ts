import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createTvStudioTurnPolicy,
  isDirectStandaloneAudioOnlyMediaCall,
  isDirectStandaloneVisualMediaCall,
} from '../../gateway/cloud/pilot/tv-policy.ts';

test('OPEND-8871: standalone audio/SFX model slugs without explicit modality are exempted while visual models still trigger canvas bypass guard', async () => {
  assert.equal(
    isDirectStandaloneAudioOnlyMediaCall('generate_media', {
      model: 'opendesign:elevenlabs-sound-v3',
      prompt: 'heavy rain on neon alley',
    }),
    true,
  );
  assert.equal(
    isDirectStandaloneAudioOnlyMediaCall('opendesign_capability_run', {
      model: 'elevenlabs-music-v2',
      prompt: 'cinematic synth score',
    }),
    true,
  );
  assert.equal(
    isDirectStandaloneAudioOnlyMediaCall('generate_media', {
      model: 'opendesign:nano-banana-3',
      prompt: 'detective portrait',
    }),
    false,
  );
  assert.equal(
    isDirectStandaloneVisualMediaCall('generate_media', {
      model: 'opendesign:nano-banana-3',
      prompt: 'detective portrait',
    }),
    true,
  );

  const reasons: string[] = [];
  const policy = createTvStudioTurnPolicy({
    isTvConversation: () => true,
    hasTvCanvasProject: () => true,
    activeMediaPolicyMode: 'ask',
    onTvCanvasBypassGuard: async ({ reason }) => {
      reasons.push(reason);
    },
  });

  await policy.onAssistantToolCall('generate_media', {
    model: 'opendesign:elevenlabs-sound-v3',
    prompt: 'ancient bronze temple bell',
  });
  assert.deepEqual(reasons, [], 'model-only standalone SFX call must not trip bypass guard');

  await policy.onAssistantToolCall('generate_media', {
    model: 'opendesign:nano-banana-3',
    prompt: 'detective portrait',
  });
  assert.deepEqual(
    reasons,
    ['standalone_visual_media_bypass_in_tv_canvas_session'],
    'model-only visual call must still trip bypass guard',
  );
});
