import type { Dispatch, SetStateAction } from 'react';
import { useI18n } from '../i18n/I18n';
import { useToast } from '../hooks/useToast';
import type { DraftScriptItem, PlannedDraft } from './dramaAdHelpers';
import { importScriptsLocally } from './workflowAppsClient';
import { scriptImportErrorMessage } from './workflowAppErrors';
import { uploadDramaReference } from './uploadDramaReference';
import { nextDraft, retireUploads } from './dramaProduction';
import type { PhotoUpdate } from './DramaVisualFields';

export function useDramaDraftActions({
  draftInputs, setDrafts, activeDraft, setActiveDraftId, submitting, authRequired, triggerSignIn, notify, showToast,
}: {
  draftInputs: readonly DraftScriptItem[];
  setDrafts: Dispatch<SetStateAction<DraftScriptItem[]>>;
  activeDraft: PlannedDraft | null;
  setActiveDraftId: (id: string) => void;
  submitting: boolean;
  authRequired: boolean;
  triggerSignIn: (hook: 'studio_generate') => void;
  notify: (message: string) => void;
  showToast: ReturnType<typeof useToast>['showToast'];
}) {
  const { t } = useI18n();
  const handleFilesSelected = async (files: readonly File[] | FileList | null) => {
    if (!files || files.length === 0) return;
    const fileArray = Array.from(files);
    const parsed: DraftScriptItem[] = [];
    for (const file of fileArray) {
      try {
        const scripts = await importScriptsLocally(file, t('Untitled Script'));
        for (const script of scripts) {
          parsed.push({
            id: `draft_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            ...script,
            selected: true,
          });
        }
      } catch (error) {
        showToast(scriptImportErrorMessage(error, file.name, t), 'error', 'feedback');
      }
    }
    if (parsed.length > 0) {
      setDrafts((prev) => {
        // The first imported script replaces the empty editor, including during an upload.
        const empty = prev.find((draft) => draft.id === activeDraft?.id && !draft.title && !draft.script);
        return [
          ...prev.filter((draft) => draft !== empty),
          { ...empty, ...parsed[0], id: empty?.id ?? parsed[0].id },
          ...parsed.slice(1),
        ];
      });
      setActiveDraftId(activeDraft && !activeDraft.title && !activeDraft.script ? activeDraft.id : parsed[0].id);
      notify(t('Imported {count} script(s) locally.', { count: parsed.length }));
    }
  };

  const addBlankDraft = () => {
    const next: DraftScriptItem = { id: `draft_${Date.now()}`, title: '', script: '', selected: true };
    setDrafts((prev) => [...prev, next]);
    setActiveDraftId(next.id);
  };

  const updateActiveDraft = (patch: Partial<Pick<DraftScriptItem, 'title' | 'script' | 'timingMode' | 'aspectRatio' | 'visualRequirements' | 'targetDurationSec'>>) => {
    if (!activeDraft) return;
    setDrafts((prev) => prev.map((d) => (d.id === activeDraft.id ? { ...d, ...patch } : d)));
  };

  const removeActiveDraft = () => {
    if (!activeDraft) return;
    retireUploads(activeDraft);
    const next = draftInputs.find((d) => d.id !== activeDraft.id);
    const fallback = next ?? nextDraft();
    setDrafts(prev => next ? prev.filter(d => d.id !== activeDraft.id) : [fallback]);
    setActiveDraftId(fallback.id);
  };


  const handleProductPhoto = async (files: readonly File[] | null, key: 'productPhoto' | 'scenePhoto' = 'productPhoto') => {
    if (!activeDraft || submitting || files?.length === 0) return;
    if (files && authRequired) {
      triggerSignIn('studio_generate');
      return;
    }
    if (key === 'scenePhoto' && activeDraft.sceneJob) return;
    const current = activeDraft[key];
    if (current?.status === 'uploading') current.controller.abort();
    await uploadDramaReference(files, key, activeDraft.id, setDrafts);
  };


  const updateVisualPhotos: PhotoUpdate = update => {
    if (!activeDraft) return;
    setDrafts(prev => prev.map(d => d.id === activeDraft.id ? { ...d, visualPhotos: update(d.visualPhotos ?? []) } : d));
  };
  return {
    handleFilesSelected, addBlankDraft, updateActiveDraft, removeActiveDraft, handleProductPhoto, updateVisualPhotos,
  };
}
