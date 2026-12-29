import { assetMediaUrl } from '../../../shared/asset-library';
import { buildSuperAgentHandoff, type SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { scenarioConcisePrompt, type ScenarioDefinition } from '../../../shared/scenarios';
import type { ScenarioRun } from '../../../shared/scenario-runs';
import type { SuperAgentContextTag, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import type { SignupGrantUsage } from '../../../shared/signup-grant';
import { heroSignupGrantGuidance, productUrlGuidance, type AdsChannelPackId, type UploadedSeedReference } from './adsStudioSeed';
import type { CuratedAdTemplate } from './curatedAdTemplates';

export type AdsHeroHandoffInput = {
  scenarioDef: ScenarioDefinition | undefined;
  ensuredRun: ScenarioRun | null;
  visiblePrompt: string;
  chatTitle: string;
  requestToken: string;
  locale: string;
  urlPart?: string;
  uploadedPhoto: UploadedSeedReference | null;
  heroStyleTemplate: CuratedAdTemplate | null;
  channelAspect: string;
  workflowChannel?: AdsChannelPackId;
  activeChannelLabel: string;
  activeChannelTrigger: string;
  activeChannelSub: string;
  activeStyleId: string;
  activeStyleLabel: string;
  activeStyleSub: string;
  isQuickHero?: boolean;
  signupGrantUsage?: SignupGrantUsage;
  agentSelection?: SuperAgentHandoffPayload['agentSelection'];
  t: (key: string, params?: Record<string, string | number>) => string;
};

export function buildAdsHeroHandoffPayload({
  scenarioDef,
  ensuredRun,
  visiblePrompt,
  chatTitle,
  requestToken,
  locale,
  urlPart,
  uploadedPhoto,
  heroStyleTemplate,
  channelAspect,
  workflowChannel,
  activeChannelLabel,
  activeChannelTrigger,
  activeChannelSub,
  activeStyleId,
  activeStyleLabel,
  activeStyleSub,
  isQuickHero = false,
  signupGrantUsage,
  agentSelection,
  t,
}: AdsHeroHandoffInput): SuperAgentHandoffPayload {
  const extraAttachments: SuperAgentResourceAttachment[] = [];
  if (uploadedPhoto) {
    const ref = uploadedPhoto.reference;
    extraAttachments.push({
      id: ref.assetId,
      kind: 'asset',
      title: uploadedPhoto.name,
      subtitle: t('Product reference'),
      modality: 'image',
      versionId: ref.versionId,
      previewUrl: assetMediaUrl(ref.assetId, ref.versionId),
    });
  }

  const styleRefTitle = heroStyleTemplate ? t(heroStyleTemplate.titleEn) : null;
  const styleRefPrompt = heroStyleTemplate
    ? (locale === 'zh-CN' ? (heroStyleTemplate.promptZh || heroStyleTemplate.promptEn) : (heroStyleTemplate.promptEn || heroStyleTemplate.promptZh))
    : null;

  const contextTags: SuperAgentContextTag[] = [
    {
      kind: 'mode',
      label: t('Marketing Studio · {channel}', { channel: activeChannelTrigger }),
      source: 'explicit',
      tone: 'agent',
    },
    ...(styleRefTitle
      ? [{
          kind: 'param' as const,
          label: t('Style · {title}', { title: styleRefTitle }),
          source: 'explicit' as const,
        }]
      : activeStyleId !== 'auto'
        ? [{
            kind: 'param' as const,
            label: activeStyleLabel,
            source: 'explicit' as const,
          }]
        : []),
  ];

  const baseWorkflowInstructions = scenarioDef
    ? scenarioConcisePrompt(scenarioDef, ensuredRun, { customPrompt: visiblePrompt, locale })
    : '';
  const starterGuidance = isQuickHero
    ? heroSignupGrantGuidance(signupGrantUsage, uploadedPhoto ? 'photo' : urlPart ? 'url' : 'brief')
    : null;
  const adsGuidanceLines = [
    isQuickHero
      ? '[Marketing Studio Fast-Start Directives (Phase 1 · Hero Visual)]'
      : '[Marketing Studio Quick-Start Directives]',
    `- Distribution channel pack: ${activeChannelLabel} (${activeChannelSub}; primary aspect: ${channelAspect}).`,
    isQuickHero
      ? '- Fast-Start scope & budget: Generate ONE publication-ready hero visual poster (image) plus a concise headline and 3 selling-point bullets within 60–90 seconds (aim for <= 8 tool calls). Do NOT build landing pages, multi-scene videos, or ZIP bundles in this turn. Once delivered, the user can expand this hero visual into a full 6-piece kit with one click.'
      : null,
    starterGuidance,
    styleRefTitle
      ? `- Selected template visual direction: "${styleRefTitle}"${styleRefPrompt ? ` — ${styleRefPrompt}` : ''}. Match its art direction, lighting, typography hierarchy, and pacing while featuring the user's actual product.`
      : activeStyleId === 'auto'
        ? '- Visual style direction: Auto-match palette, lighting, and typography to the product category and brand tone.'
        : `- Visual style direction: ${activeStyleLabel} — ${activeStyleSub}.`,
    productUrlGuidance(urlPart, Boolean(starterGuidance), Boolean(uploadedPhoto)),
    uploadedPhoto
      ? `- Product reference locked: assetId="${uploadedPhoto.reference.assetId}", versionId="${uploadedPhoto.reference.versionId}" ("${uploadedPhoto.name}"). Preserve exact product shape, color, packaging, and branding across every generated image and video.`
      : null,
    '- Execution: Proceed directly with the active pipeline steps (respecting any skipped steps) and write deliverables back to the workflow asset pool when a runId is bound. Do not ask redundant intake-form questions.',
  ].filter(Boolean).join('\n');

  const hiddenInstructions = [baseWorkflowInstructions, adsGuidanceLines]
    .filter(Boolean)
    .join('\n\n');

  const basePayload: SuperAgentHandoffPayload = scenarioDef
    ? buildSuperAgentHandoff(
        {
          kind: 'workflow',
          id: scenarioDef.id,
          title: t(scenarioDef.title),
          subtitle: t(scenarioDef.subtitle),
          category: scenarioDef.category,
          ...(workflowChannel ? { workflowChannel } : {}),
          ...(ensuredRun ? { runId: ensuredRun.id } : {}),
          ...(extraAttachments.length > 0 ? { attachments: extraAttachments } : {}),
        },
        {
          prompt: visiblePrompt,
          hiddenInstructions,
          contextTags,
          locale,
          autoSend: true,
          newChat: true,
        },
      )
    : {
        prompt: visiblePrompt,
        hiddenInstructions,
        ...(extraAttachments.length > 0 ? { attachments: extraAttachments } : {}),
        contextTags,
        autoSend: true,
        newChat: true,
      };

  return {
    ...basePayload,
    title: chatTitle,
    sourceStudio: 'ads',
    interactionTrack: 'direct',
    requestId: isQuickHero ? `ads-hub-quick-${requestToken}` : `ads-hub-${requestToken}`,
    ...(agentSelection ? { agentSelection } : {}),
  };
}
