import type { SignupGrantOffer } from '../../../shared/signup-grant';

export function signupImageFamilies(offer?: SignupGrantOffer): string {
  const imageIds = offer?.models.filter(rule => rule.requestKind === 'image_generations')
    .map(rule => rule.modelId ?? rule.publicModelId) ?? [];
  return [
    imageIds.some(id => /^gpt-image-2\.6(?:-|$)/.test(id)) && 'GPT Image 2.6',
    imageIds.some(id => /^seedream(?:-|$)/.test(id)) && 'Seedream',
  ].filter(Boolean).join(' / ');
}
