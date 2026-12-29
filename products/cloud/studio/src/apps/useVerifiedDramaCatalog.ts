import { useEffect, useState } from 'react';
import { supportsDramaBatch, type DramaAspectRatio } from './dramaAdHelpers';
import { isModelRunnableOnProvider } from '../../../shared/gateway';
import type { LoadedGateway } from '../motion/gatewayCache';
import { loadGateway } from '../motion/gatewayClient';
import { useMediaCatalog } from '../motion/useMediaCatalog';

type Clip = { readonly durationSec: number };

function needsVerification(catalog: LoadedGateway, selection: string | null, clips: readonly Clip[], ratios: readonly DramaAspectRatio[]) {
  const videos = catalog.models.filter(model => model.modality === 'video');
  if (selection) {
    const model = videos.find(candidate => candidate.id === selection || candidate.modelId === selection);
    return !model || model.source === 'builtin' || !supportsDramaBatch(model, clips, ratios);
  }
  const checkSelection = Boolean(clips.length) || ratios.includes('16:9');
  if (checkSelection && catalog.mode === 'opendesign' && videos.every(model => model.source === 'builtin')) return true;
  const eligible = videos.filter(model => isModelRunnableOnProvider(model, catalog.status.providers));
  return checkSelection && eligible.length > 0 &&
    !eligible.some(model => model.source !== 'builtin' && supportsDramaBatch(model, clips, ratios));
}

export function useVerifiedDramaCatalog(selection: string | null, clips: readonly Clip[], ratios: readonly DramaAspectRatio[]) {
  const { catalog: snapshot, settled } = useMediaCatalog(true, true);
  const [check, setCheck] = useState<{ source: LoadedGateway; result?: LoadedGateway }>();
  // One refresh per catalogue, never per keystroke or per rejected shot.
  const verified = check && check.source === snapshot ? check : undefined;
  const recheck = snapshot && settled && needsVerification(snapshot, selection, clips, ratios);
  const pending = recheck && !verified ? snapshot : undefined;
  useEffect(() => {
    if (!pending) return;
    let current = true;
    void loadGateway({ refresh: true }).then(
      result => { if (current) setCheck({ source: pending, result }); },
      () => { if (current) setCheck({ source: pending }); },
    );
    return () => { current = false; };
  }, [pending]);
  return {
    catalog: verified?.result ?? snapshot,
    checking: !settled || Boolean(pending),
    unavailable: Boolean(recheck && verified && !verified.result),
  };
}
