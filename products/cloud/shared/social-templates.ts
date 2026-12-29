export type SocialTemplateInputFieldType =
  | 'image'
  | 'video'
  | 'url'
  | 'text'
  | 'select'
  | 'aspectRatio';

export type SocialTemplateInputFieldOption = {
  value: string;
  label: string;
  description?: string;
};

export type SocialTemplateInputField = {
  key: string;
  label: string;
  type: SocialTemplateInputFieldType;
  required: boolean;
  placeholder?: string;
  defaultValue?: string;
  options?: SocialTemplateInputFieldOption[];
};

export type SocialTemplateInputForm = {
  ctaLabel: string;
  submitHint?: string;
  fields: SocialTemplateInputField[];
};

export type SocialTemplateCard = {
  id: string;
  title: string;
  tagline: string;
  summary: string;
  useWhen?: string;
  deliverable?: string;
  category: string;
  studio: string;
  badge?: string;
  tags: string[];
  aspectRatio: string;
  coverUrl: string;
  coverAlt?: string;
  previewVideoUrl?: string;
  estimatedDurationLabel?: string;
  estimatedCostLabel?: string;
  featured: boolean;
  sortOrder: number;
  inputForm: SocialTemplateInputForm;
};

export type SocialTemplatePage = {
  items: SocialTemplateCard[];
  total: number;
  catalogTotal: number;
  catalogVersion?: string;
  catalogReady?: boolean;
  warning?: string;
  offset: number;
  next: number | null;
};

export function findPrimaryImageField(
  inputForm: Pick<SocialTemplateInputForm, 'fields'> | undefined,
): SocialTemplateInputField | undefined {
  return inputForm?.fields.find(field => field.type === 'image');
}

export function findOptionalNoteField(
  inputForm: Pick<SocialTemplateInputForm, 'fields'> | undefined,
): SocialTemplateInputField | undefined {
  return inputForm?.fields.find(field => field.type === 'text');
}
