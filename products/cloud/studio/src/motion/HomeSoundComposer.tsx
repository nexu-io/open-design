import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { useI18n } from '../i18n/I18n';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { type ParameterDraft } from './GenerationParameters';
import { soundParameterDraftFromParams } from './SoundParameters';
import { findSoundTab } from './soundTabs';
import { useVoiceAudition } from './voicePreviews';

import { resolveSoundModels, SoundComposer } from './SoundComposer';
export function HomeSoundComposer(props: Pick<ComponentProps<typeof SoundComposer>,
  'active' | 'studio' | 'draft' | 'setDraft' | 'onCreated' | 'onError' | 'onPickReference' | 'onUploadReference'>) {
  const { t } = useI18n();
  const customVoiceIdEnabled = useCloudFeatureEnabled('customVoiceId');
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const tab = props.studio.soundTab ?? 'music';
  const tabId = tab === 'music' || tab === 'sfx' || tab === 'speech' ? tab : findSoundTab(tab)?.pivotTab ?? 'speech';
  const { selected: selectedModel, preferred: preferredModel } = resolveSoundModels(props.studio, tabId, props.draft.preferredModel);
  const activeModel = selectedModel ?? preferredModel;
  const models = props.studio.catalog.catalog?.models;
  const seededTargetModel = (props.draft.model ? models?.find(model => model.id === props.draft.model) : undefined) ?? activeModel;
  const currentDraftKey = props.studio.draftKey ?? `sound/${tab}`;
  const hasSavedParameters = Boolean(props.draft.parameters && Object.keys(props.draft.parameters).length > 0);

  const [parameterDrafts, setParameterDrafts] = useState<Record<string, ParameterDraft>>(() =>
    seededTargetModel && hasSavedParameters && props.draft.parameters
      ? { [seededTargetModel.id]: soundParameterDraftFromParams(props.draft.parameters, seededTargetModel, customVoiceIdEnabled) }
      : {},
  );
  const seededDraftKeyRef = useRef<string | undefined>(
    !hasSavedParameters || seededTargetModel ? currentDraftKey : undefined,
  );

  const effectiveParameterDrafts = useMemo(() => {
    if (
      seededDraftKeyRef.current === currentDraftKey
      || !seededTargetModel
      || !hasSavedParameters
      || !props.draft.parameters
    ) {
      return parameterDrafts;
    }
    return {
      ...parameterDrafts,
      [seededTargetModel.id]: soundParameterDraftFromParams(props.draft.parameters, seededTargetModel, customVoiceIdEnabled),
    };
  }, [parameterDrafts, currentDraftKey, seededTargetModel, hasSavedParameters, props.draft.parameters, customVoiceIdEnabled]);

  useEffect(() => {
    if (seededDraftKeyRef.current === currentDraftKey) return;
    if (!hasSavedParameters || !props.draft.parameters) {
      seededDraftKeyRef.current = currentDraftKey;
      return;
    }
    if (!seededTargetModel) return;
    seededDraftKeyRef.current = currentDraftKey;
    const seeded = soundParameterDraftFromParams(props.draft.parameters, seededTargetModel, customVoiceIdEnabled);
    setParameterDrafts(current => ({
      ...current,
      [seededTargetModel.id]: seeded,
    }));
  }, [currentDraftKey, hasSavedParameters, props.draft.parameters, seededTargetModel, customVoiceIdEnabled]);

  const audition = useVoiceAudition({
    active: props.active && tabId === 'speech',
    onError: () => props.onError(t('Preview failed to load')),
  });
  return <>
    <SoundComposer {...props} tabId={tabId} capabilityTabId={tab}
      parameterDrafts={effectiveParameterDrafts} setParameterDrafts={setParameterDrafts}
      promptRef={promptRef} voicePreview={audition.controller} />
    {audition.audioProps && <audio {...audition.audioProps} />}
  </>;
}
