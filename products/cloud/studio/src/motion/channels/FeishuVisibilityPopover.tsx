import type { FeishuRegistrationDomain } from '../../../../shared/channels';
import { Button } from 'open-design-ui/button';
import { Popover } from '../../components/ui/Popover';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { resolveConsoleLink } from './channelSettingsConfig';

export type FeishuVisibilityPopoverProps = {
  domain: FeishuRegistrationDomain;
  triggerLabel: string;
};

const LINK_PLACEHOLDER = '{link}';

export function FeishuVisibilityPopover({ domain, triggerLabel }: FeishuVisibilityPopoverProps) {
  const { t } = useI18n();
  const isLark = domain === 'lark';
  const consoleLink = resolveConsoleLink('feishu', domain);
  const template = isLark
    ? t(
        'Auto-created bots are visible only to you by default. To share with teammates, expand availability and publish a new version under {link} in Lark Console.',
      )
    : t(
        'Auto-created bots are visible only to you by default. To share with teammates, expand availability and publish a new version under {link} in Feishu Console.',
      );
  const linkLabel = t('Version Management & Release');
  const [before, after] = template.includes(LINK_PLACEHOLDER)
    ? template.split(LINK_PLACEHOLDER)
    : [template, ''];

  return (
    <Popover
      openOnHover
      side="top"
      align="start"
      initialFocus={false}
      aria-label={triggerLabel}
      className="om-channel-info-popover"
      trigger={
        <Button variant="plain" type="button" className="om-channel-info-trigger">
          <span>{triggerLabel}</span>
          <RemixIcon name="information-line" size={13} />
        </Button>
      }
    >
      <p className="om-channel-info-popover-text">
        {before}
        <a
          href={consoleLink.url}
          target="_blank"
          rel="noopener noreferrer"
          className="om-channel-info-link"
        >
          {linkLabel}
        </a>
        {after}
      </p>
    </Popover>
  );
}
