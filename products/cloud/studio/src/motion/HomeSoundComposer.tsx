import { useRef, useState, type ComponentProps } from 'react';
import { useI18n } from '../i18n/I18n';
import { type ParameterDraft } from './GenerationParameters';
import { findSoundTab } from './soundTabs';
import { useVoiceAudition } from './voicePreviews';

import { SoundComposer } from './SoundComposer';
export function HomeSoundComposer(props: Pick<ComponentProps<typeof SoundComposer>,
  'active' | 'studio' | 'draft' | 'setDraft' | 'onCreated' | 'onError' | 'onPickReference' | 'onUploadReference'>) {
  const { t } = useI18n();
  const [parameterDrafts, setParameterDrafts] = useState<Record<string, ParameterDraft>>({});
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const tab = props.studio.soundTab ?? 'music';
  const tabId = tab === 'music' || tab === 'sfx' || tab === 'speech' ? tab : findSoundTab(tab)?.pivotTab ?? 'speech';
  const audition = useVoiceAudition({
    active: props.active && tabId === 'speech',
    onError: () => props.onError(t('Preview failed to load')),
  });
  return <>
    <SoundComposer {...props} tabId={tabId} capabilityTabId={tab}
      parameterDrafts={parameterDrafts} setParameterDrafts={setParameterDrafts}
      promptRef={promptRef} voicePreview={audition.controller} />
    {audition.audioProps && <audio {...audition.audioProps} />}
  </>;
}
