import { useMemo, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { isModelAvailable } from '@shared/model-capabilities';
import type { MentionItem, ModelDescriptor } from '@shared/types';
import { useAppStore } from '../../store/useAppStore';
import { ModelAvatar } from '../common/BrandIcons';

const types = ['image', 'video', 'audio'] as const;
type MediaType = typeof types[number];

export function GenerationModelMentions({ isZh, onSelect }: {
  isZh: boolean;
  onSelect: (item: MentionItem) => void;
}) {
  const models = useAppStore((s) => s.models);
  const signedIn = useAppStore((s) => s.accountStatus?.signedIn);
  const [selected, setSelected] = useState<MediaType>('image');
  const groups = useMemo(() => {
    const result: Record<MediaType, ModelDescriptor[]> = { image: [], video: [], audio: [] };
    for (const model of models) {
      if (model.modality === 'text' || !isModelAvailable(model)) continue;
      if (!signedIn && model.providerKind === 'opendesign-account') continue;
      result[model.modality].push(model);
    }
    return result;
  }, [models, signedIn]);

  const available = types.filter((type) => groups[type].length);
  const active = groups[selected].length ? selected : available[0];
  const labels = isZh
    ? { image: '图片', video: '视频', audio: '音频' }
    : { image: 'Image', video: 'Video', audio: 'Audio' };

  if (!active) {
    return <div className="otv-mention-empty">{isZh ? '暂无可用的生成模型' : 'No generation models available'}</div>;
  }

  return (
    <>
      <div className="otv-composer-seg otv-mention-types" role="group" aria-label={isZh ? '生成类型' : 'Media type'}>
        {available.map((type) => (
          <Button
            key={type}
            variant="plain"
            type="button"
            className="otv-composer-seg-btn"
            data-active={type === active || undefined}
            aria-pressed={type === active}
            onClick={() => setSelected(type)}
          >
            {labels[type]}
          </Button>
        ))}
      </div>
      <div key={active} className="otv-mention-models">
        {groups[active].map((model) => {
          const label = model.displayName || model.name;
          const price = model.priceLabel || model.costTier;
          return (
            <Button
              key={`${model.providerId}:${model.id}`}
              variant="plain"
              type="button"
              className="otv-picker-row"
              title={label}
              onClick={() => onSelect({
                kind: 'model', id: model.id, label, value: `@model:${model.id}`,
                modality: model.modality, sublabel: `${model.modality} · ${price}`,
              })}
            >
              <span className="otv-picker-row-lead">
                <ModelAvatar modelId={model.id} size="xs" preferMark />
                <span className="otv-truncate">{label}</span>
              </span>
              {price && <span className="otv-mention-sublabel">{price}</span>}
            </Button>
          );
        })}
      </div>
    </>
  );
}
