import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { formatTemplateUsageCount, useTemplateUsageCount } from './templateUsageCount';
import './monetization/wave2Upsell.css';

export function TemplateUsageBadge({
  templateId,
  className,
}: {
  templateId: string;
  className?: string;
}) {
  const { t, locale } = useI18n();
  const count = useTemplateUsageCount(templateId);
  const formatted = formatTemplateUsageCount(count, locale);
  const fullLabel = t('{count} used', { count: formatted });
  const classes = className ? `om-template-usage-badge ${className}` : 'om-template-usage-badge';

  return (
    <span
      className={classes}
      data-testid="template-usage-count"
      data-template-usage-id={templateId}
      data-usage-count={count}
      title={fullLabel}
      aria-label={fullLabel}
    >
      <RemixIcon name="fire-line" size={11} aria-hidden="true" />
      <span>{formatted}</span>
    </span>
  );
}
