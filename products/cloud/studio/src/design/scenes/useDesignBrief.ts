import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { isDesignScenario, type DesignScenarioId } from '../../../../shared/design-project';
import { currentReturnToPath, retireUnclaimedStudioIntent } from '../../motion/authRecoveryStore';
import { subscribeStudioDraftReset } from '../../motion/studioDraftSession';
import { getPrivateStorageEpoch, getPrivateSwrIdentity, subscribePrivateStorageInvalidation, subscribePrivateSwrIdentity } from '../../motion/swrCache';
import { useGuestLoginStatus, usePrivateDraftReady } from '../../motion/useStudioDraftBoundary';
import { consumeGuestDraft, publicAttachments, useGuestDraftBackup } from '../../utils/guestDraftStore';
import { useCloudDisklessMode, useIsKnownCloudGuest } from '../../utils/cloudRuntime';
import type { SelectedBrandKit } from '../BrandKitPicker';

type Selection = { id: string; title: string };

export function useDesignBrief(scene: DesignScenarioId | undefined) {
  const [brief, setBrief] = useState('');
  const kitEpoch = useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateStorageEpoch, () => 0);
  const [selectedBrandKit, setSelectedBrandKit] = useState<(SelectedBrandKit & { privateEpoch?: number }) | null>(null);
  if (selectedBrandKit?.privateEpoch !== undefined && selectedBrandKit.privateEpoch !== kitEpoch) setSelectedBrandKit(null);
  const [selectedSkills, setSelectedSkills] = useState<Selection[]>([]);
  const [selectedTemplates, setSelectedTemplates] = useState<Selection[]>([]);
  // A failed clipboard write can return the private kit ID after the picker closes.
  const [fallback, setFallback] = useState<{ text: string; privateEpoch?: number } | null>(null);
  const setManualPrompt = (text: string | null) => setFallback(text ? { text, privateEpoch: selectedBrandKit?.privateEpoch } : null);
  if (fallback?.privateEpoch !== undefined && fallback.privateEpoch !== kitEpoch) setFallback(null);
  const [mention, setMention] = useState<{ start: number; end: number; query: string } | null>(null);

  const previousScene = useRef(scene);
  useEffect(() => {
    // Projects hides the composer without changing the scenario that owns its selections.
    if (scene && previousScene.current && previousScene.current !== scene) {
      setSelectedTemplates([]);
      setSelectedSkills([]);
    }
    if (scene) previousScene.current = scene;
    setFallback(null);
    setMention(null);
  }, [scene]);

  const cloud = useCloudDisklessMode();
  const kitReady = usePrivateDraftReady(cloud, selectedBrandKit?.privateEpoch);
  const guest = useIsKnownCloudGuest();
  const scope = useSyncExternalStore(subscribePrivateSwrIdentity, getPrivateSwrIdentity);
  const loginStatus = useGuestLoginStatus();
  const hasSavedDraft = Boolean(brief.trim() || selectedBrandKit?.catalogId || selectedSkills.length || selectedTemplates.length);
  // Keep saving after sign-in: a brief carried over from the guest page must also survive a refresh.
  const contentKey = JSON.stringify([scene, brief, selectedBrandKit?.catalogId, selectedSkills, selectedTemplates]);
  const clearBackup = useGuestDraftBackup((guest || Boolean(scope)) && !loginStatus, contentKey, () => {
    const catalogId = selectedBrandKit?.catalogId;
    const scenario = previousScene.current;
    const attachments = publicAttachments([
      ...selectedTemplates.map(({ id, title }) => ({ kind: 'design-template' as const, id, title, scenario })),
      ...selectedSkills.map(({ id, title }) => ({ kind: 'design-skill' as const, id, title, scenario })),
      ...(catalogId ? [{ kind: 'brand-kit' as const, id: 'catalog:' + catalogId, title: selectedBrandKit.name }] : []),
    ]);
    return {
      hasSavedDraft,
      serializedDraft: JSON.stringify({ composer: 'design', text: brief, attachments, returnTo: currentReturnToPath(), savedAt: Date.now() }),
    };
  });
  const resetBrief = useCallback(() => {
    clearBackup();
    setBrief('');
    setSelectedTemplates([]);
    setSelectedSkills([]);
    setSelectedBrandKit(null);
    setFallback(null);
    setMention(null);
  }, [clearBackup]);
  useEffect(() => subscribeStudioDraftReset(resetBrief, retireUnclaimedStudioIntent), [resetBrief]);
  useEffect(() => {
    if (!hasSavedDraft) clearBackup();
  }, [hasSavedDraft, clearBackup]);

  const hasLiveBrief = Boolean(brief || selectedBrandKit || hasSavedDraft);
  useEffect(() => {
    if (!cloud || loginStatus || (!guest && !scope)) return;
    const saved = consumeGuestDraft('design');
    if (!saved || hasLiveBrief) return;
    const attachments = saved.attachments ?? [];
    const originalScene = attachments.find(item => item.scenario)?.scenario;
    if (!scene && isDesignScenario(originalScene)) previousScene.current = originalScene;
    setBrief(saved.text);
    setSelectedTemplates(attachments.filter(item => item.kind === 'design-template'));
    setSelectedSkills(attachments.filter(item => item.kind === 'design-skill'));
    const kit = attachments.find(item => item.kind === 'brand-kit');
    if (kit) {
      const id = kit.id.slice('catalog:'.length);
      setSelectedBrandKit({ id, catalogId: id, name: kit.title, category: 'Brand Kit', description: '', swatches: [], tags: [] });
    }
  }, [cloud, guest, scope, loginStatus, hasLiveBrief, scene]);

  return {
    kitEpoch, kitReady, brief, setBrief, selectedBrandKit, setSelectedBrandKit, selectedSkills, setSelectedSkills,
    selectedTemplates, setSelectedTemplates, manualPrompt: fallback?.text, setManualPrompt, mention, setMention, resetBrief,
  };
}
