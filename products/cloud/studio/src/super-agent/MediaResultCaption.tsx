import { Tooltip } from '@base-ui/react/tooltip';
import { useStudioPortalContainer } from '../components/ui/PortalContainer';
import { POPUP_LAYER } from '../components/ui/floatingSurface';
import { Button } from 'open-design-ui/button';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { GenerationJob } from '../../../shared/gateway';
import { relightControls } from '../../../shared/image-features';
import { videoFeatures } from '../../../shared/video-features';
import { Popover } from '../components/ui/Popover';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { dayKey, formatDurationShort } from '../motion/generationLabels';
import { modelFamilyLabel } from '../motion/imageMenuModels';
import { resolveSavedVoiceName } from '../motion/soundPresets';

export type OutputMetadata = { width?: number; height?: number; duration?: number };

function generationTime(timestamp: number) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return undefined;
  return dayKey(timestamp) + ' ' + date.toTimeString().slice(0, 5);
}

function durationLabel(params: GenerationJob['parameters'], actual?: number) {
  const raw = params.duration ?? params.duration_seconds;
  const seconds = raw == null ? Number(params.music_length_ms) / 1000 : Number(String(raw).replace(/s$/i, ''));
  return Number.isFinite(seconds) && seconds > 0 ? seconds + 's' : formatDurationShort(actual);
}

function resolutionLabel(params: GenerationJob['parameters']) {
  const output = params.output;
  const nested = output && typeof output === 'object' && 'resolution' in output ? output.resolution : undefined;
  const explicit = [params.resolution, nested].find((v): v is string =>
    typeof v === 'string' && Boolean(v.trim()));
  const value = explicit ?? [params.size, params.quality]
    .find((v): v is string => typeof v === 'string' && /^\d+(\.\d+)?(k|p(-sr)?)$/i.test(v));
  return value?.trim().replace(/k$/i, 'K');
}

function ReferenceImages({ images }: { images: NonNullable<GenerationJob['imageReferences']> }) {
  const { t } = useI18n();
  const portal = useStudioPortalContainer();
  return (
    <div className="mc-refs" data-stack={Math.min(images.length, 3)}>
      <div className="mc-ref-strip">
        {images.map(({ assetId, versionId, role, isVideo }, index) => {
          const src = assetMediaUrl(assetId, versionId);
          const label = role === 'first_frame' ? t('First frame') : role === 'last_frame' ? t('End frame')
            : isVideo ? t('Video') + ' ' + (index + 1) : t('Reference image') + ' ' + (index + 1);
          return (
            <Tooltip.Root key={index + ':' + src} disableHoverablePopup>
              <Tooltip.Trigger className="mc-ref" delay={90} closeDelay={0} aria-label={label}>
                {isVideo ? <video src={src} muted playsInline preload="metadata" /> : <img src={src} alt="" />}
              </Tooltip.Trigger>
              <Tooltip.Portal container={portal}>
                <Tooltip.Positioner side="top" sideOffset={12} collisionPadding={8} className={POPUP_LAYER}>
                  <Tooltip.Popup className="mc-ref-preview">
                    {isVideo ? <video src={src} muted playsInline autoPlay loop aria-label={label} /> : <img src={src} alt={label} />}
                    <Tooltip.Arrow className="mc-ref-arrow" />
                  </Tooltip.Popup>
                </Tooltip.Positioner>
              </Tooltip.Portal>
            </Tooltip.Root>
          );
        })}
      </div>
      {images.length > 1 && <span className="mc-ref-count" aria-hidden="true">{images.length}</span>}
    </div>
  );
}

export function MediaResultCaption({ job, aspect, audioLabel, metadata }: {
  job: GenerationJob;
  aspect: string;
  audioLabel?: string;
  metadata: OutputMetadata;
}) {
  const { t } = useI18n();
  const { model, parameters: params = {} } = job;
  const image = job.modality === 'image';
  const sound = job.modality === 'audio';
  const images = (job.imageReferences ?? job.library?.references ?? []).filter(ref => ref.assetId && ref.versionId);
  const resolution = !sound && resolutionLabel(params);
  const specs = [
    model.modelId ? modelFamilyLabel(model) : model.label || model.id,
    aspect === 'adaptive' || aspect === 'auto' ? t('Auto') : aspect,
    resolution === 'auto' ? t('Auto') : resolution,
    !image && durationLabel(params, metadata.duration),
  ].filter(Boolean);
  const details: [string, string][] = [];
  const { width, height } = metadata;
  if (width && height) details.push([t('Output dimensions'), width + ' × ' + height]);
  if (image) {
    const background = params.background === 'transparent' ? t('Transparent')
      : params.background === 'opaque' ? t('Opaque') : t('Auto');
    details.push([t('Background type'), background]);
  }
  if (typeof params.quality === 'string' && ['low', 'medium', 'high', 'auto'].includes(params.quality)) {
    details.push([t('Quality'), t(params.quality)]);
  }
  if (audioLabel) details.push([t('Audio type'), audioLabel]);
  if (sound && params.voice) {
    const voice = resolveSavedVoiceName(params.voice, model.id, [model]);
    if (voice) details.push([t('Speech voice'), voice]);
  }
  if (typeof params.generate_audio === 'boolean') details.push([t('Generate audio'), t(params.generate_audio ? 'On' : 'Off')]);
  if (typeof params.loop === 'boolean') details.push([t('Loop'), t(params.loop ? 'On' : 'Off')]);
  if (typeof params.prompt_influence === 'number') details.push([t('Prompt influence'), String(params.prompt_influence)]);
  const choices = job.capabilityOptions ?? job.library?.capabilityOptions;
  if (choices) {
    const controls = image ? relightControls : [...videoFeatures['camera-control'].controls, ...videoFeatures['multi-shot'].controls];
    for (const control of controls) {
      const selected = control.choices.find(option => option.value === choices[control.key]);
      if (selected) details.push([t(control.label), t(selected.label)]);
    }
  }
  const time = generationTime(job.createdAt);
  if (time) details.push([t('Generation time'), time]);

  return (
    <div className="mc-caption">
      {!sound && images.length > 0 && <ReferenceImages images={images} />}
      <span className="mc-prompt">{job.prompt}</span>
      <div className="mc-specs">
        {specs.map((value, i) => <span className="mc-spec" key={i}>{value}</span>)}
        {details.length > 0 && (
          <Popover
            openOnHover
            modal={false}
            initialFocus={false}
            align="center"
            side="bottom"
            className="mc-details-panel"
            aria-label={t('Generation details')}
            trigger={
              <Button type="button" variant="plain" className="om-text-link mc-details-trigger" data-quiet>
                {t('Generation details')}<RemixIcon name="information-line" size={14} />
              </Button>
            }
          >
            <dl>
              {details.map(([name, value]) => (
                <div key={name}><dt>{name}</dt><dd>{value}</dd></div>
              ))}
            </dl>
          </Popover>
        )}
      </div>
    </div>
  );
}
