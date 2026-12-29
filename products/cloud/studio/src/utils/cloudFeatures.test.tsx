// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { setCachedCloudDisklessMode } from './cloudRuntime';
import {
  CLOUD_P1_FEATURES,
  isCloudFeatureEnabled,
  setCloudFeatureOverridesForTest,
  useCloudFeatureEnabled,
  type CloudFeatureKey,
} from './cloudFeatures';
import { useTranscriptServiceAvailable } from '../motion/useTranscriptServiceAvailable';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  document.head.querySelector('meta[name="openmotion-runtime"]')?.remove();
  document.head.querySelector('meta[name="cloud-features"]')?.remove();
  setCloudFeatureOverridesForTest(null);
  setCachedCloudDisklessMode(null);
});

const allFeatureKeys = Object.keys(CLOUD_P1_FEATURES) as CloudFeatureKey[];

describe('cloudFeatures', () => {
  it('enables all features by default in local/non-cloud mode', () => {
    setCachedCloudDisklessMode(false);
    for (const key of allFeatureKeys) {
      expect(isCloudFeatureEnabled(key)).toBe(true);
    }
  });

  it('applies compiled Cloud feature defaults when cloud-diskless mode is active', () => {
    setCachedCloudDisklessMode(true);
    for (const key of allFeatureKeys) {
      expect(isCloudFeatureEnabled(key)).toBe(CLOUD_P1_FEATURES[key]);
    }
    expect(isCloudFeatureEnabled('openAds')).toBe(true);
    expect(isCloudFeatureEnabled('workflows')).toBe(true);
    expect(isCloudFeatureEnabled('soundEffects')).toBe(true);
    expect(isCloudFeatureEnabled('customVoiceId')).toBe(true);
    expect(isCloudFeatureEnabled('brandKit')).toBe(false);
    expect(isCloudFeatureEnabled('asr')).toBe(false);
  });

  it('reads cloud-diskless mode from the injected runtime meta tag', () => {
    const meta = document.createElement('meta');
    meta.name = 'openmotion-runtime';
    meta.content = 'cloud-diskless';
    document.head.append(meta);
    expect(isCloudFeatureEnabled('gameStudio')).toBe(false);
    expect(isCloudFeatureEnabled('workflows')).toBe(true);
    expect(isCloudFeatureEnabled('modelProviders')).toBe(false);
    expect(isCloudFeatureEnabled('openAds')).toBe(true);
    expect(isCloudFeatureEnabled('soundEffects')).toBe(true);
    expect(isCloudFeatureEnabled('customVoiceId')).toBe(true);
  });

  it('turns on only the features the serving deployment lists', () => {
    setCachedCloudDisklessMode(true);
    const meta = document.createElement('meta');
    meta.name = 'cloud-features';
    expect(isCloudFeatureEnabled('opentvCloud')).toBe(false);
    meta.content = 'gameStudio,opentvCloud';
    document.head.append(meta);
    expect(isCloudFeatureEnabled('gameStudio')).toBe(true);
    expect(isCloudFeatureEnabled('opentvCloud')).toBe(true);
    expect(isCloudFeatureEnabled('brandKit')).toBe(false);
    expect(isCloudFeatureEnabled('localAgents')).toBe(false);
  });

  it('reacts to cloud-diskless updates and test overrides in React hooks', async () => {
    let asr = true;
    let transcriptAvailable = true;
    let brandKit = true;

    function Probe() {
      asr = useCloudFeatureEnabled('asr');
      transcriptAvailable = useTranscriptServiceAvailable();
      brandKit = useCloudFeatureEnabled('brandKit');
      return <div data-asr={String(asr)} data-brand-kit={String(brandKit)} />;
    }

    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);

    setCachedCloudDisklessMode(false);
    await act(async () => root!.render(<Probe />));
    expect(asr).toBe(true);
    expect(transcriptAvailable).toBe(true);
    expect(brandKit).toBe(true);

    await act(async () => {
      setCachedCloudDisklessMode(true);
    });
    expect(asr).toBe(false);
    expect(transcriptAvailable).toBe(false);
    expect(brandKit).toBe(false);

    setCloudFeatureOverridesForTest({ brandKit: true });
    await act(async () => root!.render(<Probe />));
    expect(asr).toBe(false);
    expect(brandKit).toBe(true);
  });
});
