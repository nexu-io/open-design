import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { isMotionMedia } from './MotionMediaPicker';
import { resourceKey } from './ResourcePickerDialog';
import { motionComposerTracking, newMotionSelection, restoreMotionSelection, type MotionSelection, type MotionSource } from './motionComposerTracking';
import type { StudioPromptStarter } from './studioPromptStarters';
import type { MotionScene } from './motionStarterCards';

export function useMotionSelection(enabled: boolean, inMotionStudio: boolean) {
  const [motionSelection, setMotionSelection] = useState(() => newMotionSelection());
  const redirectSelection = useRef<MotionSelection | null>(null);
  const motionTracking = useMemo(() => motionComposerTracking(motionSelection, enabled), [motionSelection, enabled]);
  const resetSelection = useCallback(() => {
    // A redirect may restore the draft one render before its requested mode becomes active.
    const restored = inMotionStudio ? redirectSelection.current : null;
    redirectSelection.current = null;
    setMotionSelection(restored ?? newMotionSelection());
  }, [inMotionStudio]);
  return {
    motionSelection, motionTracking,
    resetSelection,
    restoreSelection(saved?: MotionSelection) {
      const restored = restoreMotionSelection(saved);
      if (!restored) return;
      if (!inMotionStudio) redirectSelection.current = restored;
      setMotionSelection(restored);
    },
    selectScene(scene: MotionScene | undefined, previous: MotionScene | undefined, position: number) {
      const next = newMotionSelection(scene);
      motionComposerTracking(next, enabled).select(previous, position);
      setMotionSelection(next);
    },
  };
}

type MotionTracking = ReturnType<typeof motionComposerTracking>;

/** Report the Motion landing and each newly attached preview once it is visible in the draft. */
export function useMotionPreviewTracking({ visible, active, tracking, starters, media, localFiles }: {
  visible: boolean;
  active: boolean;
  tracking: MotionTracking;
  starters: StudioPromptStarter[] | null;
  media: SuperAgentResourceAttachment[];
  localFiles: File[];
}) {
  const pendingPreview = useRef<{ tracking: MotionTracking; source: MotionSource; item: File | string } | null>(null);
  function rememberFile(item: File, source: MotionSource) {
    pendingPreview.current = { tracking, source, item };
  }
  function rememberPreview(previous: SuperAgentResourceAttachment[], next: SuperAgentResourceAttachment[], source: MotionSource) {
    const item = next.find(a => isMotionMedia(a) && !previous.some(b => resourceKey(a) === resourceKey(b)));
    if (item) pendingPreview.current = { tracking, source, item: resourceKey(item) };
  }
  // The addition can land one render later, so check after every render and report at most once.
  useEffect(() => {
    const pending = pendingPreview.current;
    if (!pending) return;
    pendingPreview.current = null;
    const item = pending.item;
    if (active && visible && (typeof item === 'string'
      ? media.some(a => resourceKey(a) === item) : localFiles.includes(item))) {
      pending.tracking.preview(pending.source);
    }
  });
  useEffect(() => {
    if (visible) tracking.landing(starters ?? []);
  }, [tracking, visible, starters]);
  return { rememberFile, rememberPreview };
}
