import type { GenerationJob } from '../../../shared/gateway';
import { resumedBatches, type BatchDelivery } from '../motion/useGuestStudioSignIn';
import { mediaHash, type MediaTool } from '../composer/mediaThreads';
import { asFramePair } from '../motion/homeMediaDraft';
import { Button } from 'open-design-ui/button';
import { type RefObject, useMemo, useRef, useState } from 'react';
import { Menu, MenuGroup, MenuItem } from '../components/ui/Menu';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import type { AssetDraft } from '../motion/AssetComposer';
import { AssetsPage } from '../motion/AssetsPage';
import { clearGuestStudioAutoSubmit, clearPersistedStudioDraft, readPersistedStudioDrafts, savePersistedStudioDraft } from '../motion/authRecoveryStore';
import { asPrefilled, isUnsent } from '../motion/studioDraftContent';
import { useUnsentContent } from '../motion/unsentContent';
import { sameDraftReferences } from '../motion/useComposerGrant';
import { mediaEditorDestination, scenesForStudio, supportsScene, type StudioScene } from '../motion/creativeStudios';
import { guestMediaCatalog } from '../motion/guestMediaCatalog';
import { resolveSoundTabs, type SoundTabId } from '../motion/soundTabs';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useMediaCatalog } from '../motion/useMediaCatalog';
import { useOptionalWorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { CreationTypeMenu, type CreationType } from './CreationTypeMenu';
import '../motion/assets.css';
import './homeMediaComposer.css';

export default function HomeMediaComposer({ kind, scrollRef, active, guest, returnKey, onChange, onJobs, tool, seed, threadId, threadJobs, mergeThreadJobs }: {
  threadId?: string;
  threadJobs?: ReadonlyMap<string, GenerationJob>;
  mergeThreadJobs?: (jobs: GenerationJob[]) => void;
  tool?: MediaTool;
  seed?: AssetDraft;
  onJobs?: (jobs: GenerationJob[], tool: MediaTool) => void;
  kind: Exclude<CreationType, 'agent'>;
  scrollRef: RefObject<HTMLDivElement | null>;
  active: boolean;
  guest: boolean;
  returnKey?: string | null;
  onChange: (type: CreationType) => void;
}) {
  const { t } = useI18n();
  const guestPreview = Boolean(useOptionalWorkspaceChrome()?.guestMode || guest);
  const live = useMediaCatalog(active && !guestPreview, true);
  const catalog = guestPreview ? { ...live, failed: false, settled: true, catalog: guestMediaCatalog } : live;
  const prefix = threadId ? `media-${threadId}/${kind}/` : `home-${kind}/`;
  const returningTool = returnKey?.startsWith(prefix) ? returnKey.slice(prefix.length) : undefined;
  const [sceneId, setScene] = useState<StudioScene['id']>(() => {
    const fallback = tool?.scene ?? (kind === 'music' ? 'music' : kind === 'video' ? 'text-to-video' : 'text-to-image');
    if (!returningTool || kind === 'music') return fallback;
    return scenesForStudio(mediaEditorDestination(fallback).studio)
      .find(item => item.id !== 'image-edit' && item.id === returningTool)?.id ?? fallback;
  });
  const soundEffectsEnabled = useCloudFeatureEnabled('soundEffects');
  const audioTools = kind === 'music' ? resolveSoundTabs(catalog.catalog?.capabilities)
    .filter(tab => tab.status === 'live' && (soundEffectsEnabled || tab.id !== 'sfx')) : [];
  const [soundTab, setSoundTab] = useState<SoundTabId>(() => audioTools.find(tab => tab.id === returningTool)?.id ?? tool?.sound ?? 'music');
  const audioTool = audioTools.find(tab => tab.id === soundTab) ?? audioTools.at(0);
  // Each mode shares prompt and sources across tools, keeping model settings per tool.
  const toolId = audioTool?.id ?? sceneId;
  const editorScene = audioTool?.backingScene ?? sceneId;
  const [models, setModels] = useState<Record<string, string | null>>({});
  const drafts = useRef(new Map<string, AssetDraft>());
  const draftKey = prefix + toolId;
  const sharedKey = `${prefix}__shared__`;
  const content = useRef<Pick<AssetDraft, 'prompt' | 'references' | 'privateEpoch'> | undefined>(undefined);
  const initialDraft = useMemo(() => {
    const persisted = readPersistedStudioDrafts<AssetDraft>();
    const seedDraft = (tool?.sound ?? tool?.scene) === toolId ? seed : undefined;
    const saved = drafts.current.get(draftKey) ?? persisted[draftKey] ?? seedDraft;
    const returningSaved = returningTool && returningTool === toolId ? saved : undefined;
    const shared = content.current ?? returningSaved ?? persisted[sharedKey] ?? saved;
    if (!shared) return;
    return {
      ...seedDraft,
      ...saved,
      modality: kind === 'music' ? 'audio' as const : kind,
      privateEpoch: shared.privateEpoch,
      prompt: shared.prompt,
      references: editorScene === 'image-to-video' ? asFramePair(shared.references) : shared.references,
      ...(!isUnsent(shared as AssetDraft) && !isUnsent((saved ?? shared) as AssetDraft) ? { submittedContentKey: saved?.submittedContentKey ?? (shared as AssetDraft).submittedContentKey } : {}),
    };
  }, [draftKey, sharedKey, returningTool, tool, toolId, seed, kind, editorScene]);
  useUnsentContent(() =>
    [...drafts.current.values()].some(isUnsent)
    || Object.entries(readPersistedStudioDrafts<AssetDraft>()).some(([key, entry]) =>
      key.startsWith(prefix) && !drafts.current.has(key) && isUnsent(entry)),
  );
  const persistDraft = (key: string, draft: AssetDraft) => {
    savePersistedStudioDraft(key, draft);
    if (!draft.prompt.trim() && draft.references.length === 0) {
      clearPersistedStudioDraft(sharedKey);
      const persisted = readPersistedStudioDrafts<AssetDraft>();
      for (const [entryKey, entry] of Object.entries(persisted)) {
        if (entryKey.startsWith(prefix) && entryKey !== sharedKey && (entry.prompt || entry.references?.length)) {
          savePersistedStudioDraft(entryKey, { ...entry, prompt: '', references: [], submittedContentKey: undefined });
        }
      }
      return;
    }
    const sharedDraft: AssetDraft = {
      modality: draft.modality,
      privateEpoch: draft.privateEpoch,
      prompt: draft.prompt,
      references: draft.references,
    };
    savePersistedStudioDraft(sharedKey, isUnsent(draft) ? sharedDraft : asPrefilled(sharedDraft));
  };
  const clearPrefixDrafts = () => {
    const keys = new Set<string>([sharedKey, ...drafts.current.keys()]);
    for (const key of Object.keys(readPersistedStudioDrafts<AssetDraft>())) {
      if (key.startsWith(prefix)) keys.add(key);
    }
    for (const key of keys) {
      clearPersistedStudioDraft(key);
      clearGuestStudioAutoSubmit(key);
    }
  };
  // Verification replaces the media store. Deliver to its live callback with the tool used at submission.
  const onJobsRef = useRef(onJobs);
  onJobsRef.current = onJobs;
  const receiveJobs = (jobs: GenerationJob[], submittedDraft?: AssetDraft, delivery?: BatchDelivery) => {
    const source = { kind, scene: editorScene, sound: audioTool?.id, previousIds: delivery?.previousIds };
    if (delivery?.pending) {
      const { pending } = delivery;
      if (!pending.canDispatch() || resumedBatches.get(draftKey) !== pending) return;
      onJobsRef.current?.(jobs, source);
      // Opening the first result replaces Home with the thread's own composer.
      if (!threadId && location.hash === mediaHash(jobs[0].id) && pending.canDispatch()) {
        const nextKey = `media-${jobs[0].id}/${kind}/${toolId}`;
        resumedBatches.delete(draftKey);
        resumedBatches.set(nextKey, pending);
        savePersistedStudioDraft(nextKey, submittedDraft);
        clearPrefixDrafts();
      }
      return;
    }
    const accepted = jobs.some(job => job.state !== 'failed' && job.state !== 'cancelled');
    if (!accepted) {
      // Never clear the Create draft or navigate away when the submission immediately failed or was cancelled.
      if (threadId) onJobsRef.current?.(jobs, source);
      return;
    }
    const matchesSubmitted = (candidate: Pick<AssetDraft, 'prompt' | 'references'> | undefined) => {
      if (!candidate) return true;
      if (!submittedDraft) return !candidate.prompt.trim() && candidate.references.length === 0;
      return candidate.prompt === submittedDraft.prompt && sameDraftReferences(candidate.references, submittedDraft.references);
    };
    const persisted = readPersistedStudioDrafts<AssetDraft>();
    const unchanged = matchesSubmitted(persisted[sharedKey]) && matchesSubmitted(content.current);
    if (unchanged) {
      content.current = { prompt: '', references: [] };
      for (const [entryKey, entry] of drafts.current.entries()) {
        if (entry.prompt || entry.references.length) {
          drafts.current.set(entryKey, { ...entry, prompt: '', references: [], submittedContentKey: undefined });
        }
      }
      clearPrefixDrafts();
    } else {
      // Newer edits exist in another tool or a remounted editor: only clear stale entries that still match submittedDraft.
      for (const [entryKey, entry] of drafts.current.entries()) {
        if (matchesSubmitted(entry) && (entry.prompt || entry.references.length)) {
          drafts.current.set(entryKey, { ...entry, prompt: '', references: [], submittedContentKey: undefined });
        }
      }
      for (const [entryKey, entry] of Object.entries(persisted)) {
        if (entryKey.startsWith(prefix) && entryKey !== sharedKey && matchesSubmitted(entry) && (entry.prompt || entry.references?.length)) {
          savePersistedStudioDraft(entryKey, { ...entry, prompt: '', references: [], submittedContentKey: undefined });
        }
      }
      clearGuestStudioAutoSubmit(draftKey);
    }
    onJobsRef.current?.(jobs, source);
  };
  const model = models[toolId] === undefined ? initialDraft?.model ?? initialDraft?.chosenModel ?? null : models[toolId];
  const destination = useMemo(() => mediaEditorDestination(editorScene, model), [editorScene, model]);
  const isDefault = (item: StudioScene) => item.id === 'text-to-image' || item.id === 'text-to-video';
  const label = (item: StudioScene) => {
    if (isDefault(item)) return t('All-in-one');
    if (item.id === 'image-to-video') return t('First & end frames');
    return t(item.label);
  };
  const featureIcon = (item: StudioScene) => isDefault(item) ? 'sparkling-line' : item.icon;
  const menuTitle = audioTool ? t('Audio') : kind === 'video' ? t('Video tools') : t('Image tools');
  const selectFeature = (item: StudioScene) => {
    const selected = catalog.catalog?.models.find(entry => entry.id === model);
    if (kind === 'video' && selected && models[item.id] === undefined && supportsScene(selected, item)) {
      setModels(current => ({ ...current, [item.id]: selected.id }));
    }
    setScene(item.id);
  };
  const tools = audioTool
    ? audioTools.map(tab => ({ id: tab.id, label: t(tab.label), icon: tab.icon, select: () => setSoundTab(tab.id) }))
    : scenesForStudio(destination.studio).filter(item => item.id !== 'image-edit').map(item => ({
        id: item.id, label: label(item), icon: featureIcon(item), select: () => selectFeature(item),
      }));
  const feature = (
    <Menu modal={false} align="start" side="bottom" className="om-creation-mode-menu" aria-label={menuTitle}
      trigger={<Button variant="plain" type="button" className="om-creation-mode-trigger">
        <RemixIcon name={audioTool?.icon ?? featureIcon(destination.scene)} size={16} />
        {audioTool ? t(audioTool.label) : label(destination.scene)}
        <RemixIcon name="arrow-down-s-line" size={14} />
      </Button>}>
      <MenuGroup>
        {tools.map(item => (
          <MenuItem key={item.id} data-creation-option={item.id} data-selected={item.id === toolId || undefined}
            icon={<RemixIcon name={item.icon} size={16} />} onClick={item.select}>
            <span className="om-creation-mode-choice">{item.label}{item.id === toolId && <RemixIcon name="check-line" size={17} />}</span>
          </MenuItem>
        ))}
      </MenuGroup>
    </Menu>
  );
  return <AssetsPage active={active} studio={{
    destination, catalog, guestPreview, soundTab: audioTool?.id, draftKey, initialDraft,
    remember: draft => {
      if (drafts.current.get(draftKey) === draft) return;
      content.current = { privateEpoch: draft.privateEpoch, prompt: draft.prompt, references: draft.references };
      drafts.current.set(draftKey, draft);
      if (!draft.prompt.trim() && draft.references.length === 0) {
        for (const [entryKey, entry] of drafts.current.entries()) {
          if (entryKey !== draftKey && (entry.prompt || entry.references.length)) {
            drafts.current.set(entryKey, { ...entry, prompt: '', references: [], submittedContentKey: undefined });
          }
        }
      }
      persistDraft(draftKey, draft);
    },
    chooseModel: next => setModels(prev => prev[toolId] === next ? prev : { ...prev, [toolId]: next }),
    homeMediaControls: { threadJobs, mergeThreadJobs, onJobs: onJobs && receiveJobs, scrollRef, mode: active ? <CreationTypeMenu value={kind} onChange={onChange} /> : null, feature: active ? feature : null },
  }} />;
}
