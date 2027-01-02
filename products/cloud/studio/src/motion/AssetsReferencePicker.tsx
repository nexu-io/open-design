import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from 'react';
import type { AssetReferenceRole, LibraryAsset } from '../../../shared/asset-library';
import { useI18n } from '../i18n/I18n';
import { getPrivateStorageEpoch } from './swrCache';
import { AssetPicker } from './AssetBrowser';
import type { AssetDraft } from './AssetComposer';

export function AssetsReferencePicker({
  pickerRole,
  pickerMulti,
  studioForm,
  studioAttachableReferences,
  isVideoStudio,
  isImageDockStudio,
  creating,
  soundWorkbench,
  mode,
  videoPickerAnchor,
  dockCardRef,
  attachedReferenceVersionKeys,
  uploadingReferences,
  revision,
  draft,
  setDraft,
  agentReferences,
  setAgentReferences,
  draftContextRef,
  pickerSessionRef,
  mountedRef,
  enforceOpenDesignLimits,
  validateLibraryReference,
  mergeDraftReference,
  uploadReferenceFiles,
  onClose,
  onError,
  onInfo,
}: {
  pickerRole: AssetReferenceRole | undefined;
  pickerMulti: boolean;
  studioForm: boolean;
  studioAttachableReferences: number;
  isVideoStudio: boolean;
  isImageDockStudio: boolean;
  creating: boolean;
  soundWorkbench: boolean;
  mode: string;
  videoPickerAnchor: RefObject<HTMLSpanElement | null>;
  dockCardRef: RefObject<HTMLDivElement | null>;
  attachedReferenceVersionKeys: Set<string>;
  uploadingReferences: boolean;
  revision: number;
  draft: AssetDraft;
  setDraft: Dispatch<SetStateAction<AssetDraft>>;
  agentReferences: AssetDraft['references'];
  setAgentReferences: Dispatch<SetStateAction<AssetDraft['references']>>;
  draftContextRef: MutableRefObject<{ attachLimit: number; references: AssetDraft['references'] }>;
  pickerSessionRef: MutableRefObject<number>;
  mountedRef: MutableRefObject<boolean>;
  enforceOpenDesignLimits: boolean;
  validateLibraryReference: (asset: LibraryAsset, versionId: string, enforce?: boolean) => string | null | undefined;
  mergeDraftReference: (
    current: AssetDraft['references'],
    item: AssetDraft['references'][number],
    targetRole: AssetReferenceRole | undefined,
    limit: number,
  ) => AssetDraft['references'];
  uploadReferenceFiles: (files: File[], entry: 'library_button', role?: AssetReferenceRole) => Promise<void>;
  onClose: () => void;
  onError: (message: string) => void;
  onInfo: (message: string) => void;
}) {
  const { t } = useI18n();
  const privateEpoch = getPrivateStorageEpoch();
  const remainingSlots = studioForm ? Math.max(0, studioAttachableReferences - draft.references.length) : Infinity;
  const isFrameSlot = pickerRole === 'first_frame' || pickerRole === 'last_frame';
  const multiPickReferences = Boolean(!isFrameSlot && pickerMulti && studioForm && mode === 'direct');

  return (
    <AssetPicker
      key={pickerRole}
      sidebarAnchor={isVideoStudio ? videoPickerAnchor : undefined}
      dockAnchor={isImageDockStudio && creating ? dockCardRef : undefined}
      imageOnly={!soundWorkbench && (mode === 'direct' || studioForm)}
      multiple={multiPickReferences}
      maxSelect={multiPickReferences ? remainingSlots : undefined}
      attachedVersionKeys={!isFrameSlot && studioForm && mode === 'direct' ? attachedReferenceVersionKeys : undefined}
      multiConfirmLabel={multiPickReferences ? 'Use selected ({count})' : undefined}
      uploading={uploadingReferences}
      onUploadFiles={studioForm && mode === 'direct' ? files => {
        const session = pickerSessionRef.current;
        void uploadReferenceFiles(files, 'library_button', pickerRole).then(() => {
          if (mountedRef.current && pickerSessionRef.current === session) onClose();
        });
      } : undefined}
      revision={revision}
      onClose={onClose}
      onPickMany={multiPickReferences ? items => {
        const live = draftContextRef.current;
        const existingKeys = new Set(live.references.map(r => `${r.reference.assetId}/${r.reference.versionId}`));
        const additions: AssetDraft['references'] = [];
        const validationErrors = new Set<string>();
        let hitLimit = false;
        for (const { reference, asset } of items) {
          const key = `${reference.assetId}/${reference.versionId}`;
          if (existingKeys.has(key)) continue;
          const invalidReason = validateLibraryReference(asset, reference.versionId);
          if (invalidReason) { validationErrors.add(invalidReason); continue; }
          if (existingKeys.size >= live.attachLimit) { hitLimit = true; break; }
          existingKeys.add(key);
          additions.push({
            reference: pickerRole === 'reference' ? { ...reference, role: 'reference' } : reference,
            name: asset.name,
          });
        }
        if (additions.length) {
          setDraft(current => {
            const seen = new Set(current.references.map(r => `${r.reference.assetId}/${r.reference.versionId}`));
            const next = [...current.references];
            for (const item of additions) {
              const key = `${item.reference.assetId}/${item.reference.versionId}`;
              if (seen.has(key) || next.length >= draftContextRef.current.attachLimit) continue;
              seen.add(key);
              next.push(item);
            }
            return { ...current, privateEpoch, references: next };
          });
        }
        onClose();
        for (const message of validationErrors) onError(message);
        if (hitLimit) onInfo(t('Reference limit reached.'));
      } : undefined}
      onPick={(reference, asset) => {
        if (mode === 'agent') {
          const references = [...agentReferences.filter(r => r.reference.assetId !== reference.assetId || r.reference.versionId !== reference.versionId), { reference, name: asset.name }];
          setAgentReferences(references);
          onClose();
          return;
        }
        const alreadyAttached = !isFrameSlot && draft.references.some(r => r.reference.assetId === reference.assetId && r.reference.versionId === reference.versionId);
        if (!alreadyAttached && (studioForm || draft.modality === 'image' || draft.modality === 'video')) {
          const invalidReason = validateLibraryReference(asset, reference.versionId, !studioForm || enforceOpenDesignLimits);
          if (invalidReason) { onError(invalidReason); onClose(); return; }
        }
        if (isFrameSlot) {
          const nextRefs = mergeDraftReference(draft.references, { reference, name: asset.name }, pickerRole, studioForm ? studioAttachableReferences : Infinity);
          setDraft({ ...draft, privateEpoch, references: nextRefs });
          onClose();
          return;
        }
        if (studioForm && !alreadyAttached && draft.references.length >= studioAttachableReferences) {
          onError(t('Reference limit reached.'));
          onClose();
          return;
        }
        const taggedRef = pickerRole === 'reference' ? { ...reference, role: 'reference' as const } : reference;
        const references = [...draft.references.filter(r => r.reference.assetId !== reference.assetId || r.reference.versionId !== reference.versionId), { reference: taggedRef, name: asset.name }];
        setDraft({ ...draft, privateEpoch, references });
        onClose();
      }}
    />
  );
}
