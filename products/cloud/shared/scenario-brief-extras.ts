import type { ScenarioBriefField } from './scenarios.ts';

export const aspectOptions = [
  { id: '16:9', label: '16:9 Landscape' },
  { id: '9:16', label: '9:16 Vertical' },
  { id: '1:1', label: '1:1 Square' },
  { id: '3:4', label: '3:4 Portrait' },
] as const;

export const durationOptions = [
  { id: '15', label: '15s' },
  { id: '30', label: '30s' },
  { id: '60', label: '60s' },
] as const;

export const commonSourceBriefFields: readonly ScenarioBriefField[] = [
  { id: 'pageUrl', label: 'Product or source URL', kind: 'url', placeholder: 'https://example.com/product', maxLength: 2000 },
  { id: 'brandTone', label: 'Creative palette direction', kind: 'text', maxLength: 120 },
  { id: 'productSource', label: 'Product source status', kind: 'select', options: [{ id: 'link-only', label: 'Link saved; not parsed' }, { id: 'sample', label: 'Built-in sample' }, { id: 'manual', label: 'Manually supplied' }] },
];

export function commerceExtraBriefFields(aspectOptions: readonly { id: string; label: string }[]): readonly ScenarioBriefField[] {
  return [
    { id: 'aspect', label: 'Aspect ratio', kind: 'select', options: aspectOptions },
    { id: 'visualStyle', label: 'Visual style', kind: 'text', placeholder: 'Warm daylight photography, crisp editorial grid', maxLength: 300 },
    { id: 'buyerReviews', label: 'Buyer review evidence', kind: 'textarea', maxLength: 4000 },
    { id: 'reviewSourceUrl', label: 'Review source URL', kind: 'url', maxLength: 2000 },
    { id: 'commerceGoal', label: 'Commerce deliverable', kind: 'select', options: [{ id: 'usage-shorts', label: 'Usage demonstration Shorts' }, { id: 'review-shorts', label: 'Buyer review Shorts' }, { id: 'carousel', label: 'Product explainer carousel' }] },
  ];
}
