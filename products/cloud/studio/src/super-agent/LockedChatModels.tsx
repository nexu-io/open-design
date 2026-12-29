import type { AgentPreviewModel } from '../../../shared/agent-runtimes';
import { useI18n } from '../i18n/I18n';
import { ModelPickerRow, ModelPickerTierTag } from '../motion/ModelPickerMenu';
import { ModelAvatar } from '../motion/settingsPrimitives';

export function LockedChatModels({ previews, showHeading, providerRef, openGate }: {
  previews?: AgentPreviewModel[];
  showHeading: boolean;
  providerRef: { id: string; custom: boolean };
  openGate: (plan: AgentPreviewModel['minPlan']) => void;
}) {
  const { t } = useI18n();
  if (!previews?.length) return null;
  return (
    <>
      {showHeading && (
        <div className="om-sa-model-section-label" role="presentation">{t('Locked models')}</div>
      )}
      {previews.map(model => (
        <ModelPickerRow
          key={model.id}
          avatar={<ModelAvatar name={model.label} modelId={model.id} provider={providerRef} preferMark />}
          label={model.label}
          locked
          showCheck={false}
          trailing={(
            <ModelPickerTierTag
              tone="locked"
              tier={model.minPlan}
              label={model.minPlan === 'go' ? 'Go' : model.minPlan === 'plus' ? 'Plus' : 'Pro'}
            />
          )}
          onSelect={() => openGate(model.minPlan)}
        />
      ))}
    </>
  );
}
