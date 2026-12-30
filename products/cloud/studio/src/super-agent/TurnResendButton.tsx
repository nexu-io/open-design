import { Button } from 'open-design-ui/button';
import { RiRefreshLine } from 'open-design-ui/icons';
import type { SuperAgentMessage } from '../../../shared/super-agent';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { trackV2ElementClicked } from '../motion/trackingV2';

export function TurnResendButton({
  userMessage,
  disabled,
  onResendTurn,
}: {
  userMessage?: SuperAgentMessage;
  disabled: boolean;
  onResendTurn?: (userMessage: SuperAgentMessage) => void | boolean | Promise<unknown>;
}) {
  const { t } = useI18n();
  if (!onResendTurn || !userMessage?.text.trim()) return null;
  return (
    <Tooltip label={t('Resend')}>
      <Button
        variant="plain"
        className="om-sa-turn-action-btn"
        data-testid="turn-action-resend"
        aria-label={t('Resend')}
        disabled={disabled}
        onClick={() => {
          trackV2ElementClicked(
            {
              page: 'chat',
              area: 'chat_action_card',
              element: 'retry_task',
              option_value: 'resend_turn',
            },
            { studio: 'super_agent' },
          );
          void onResendTurn(userMessage);
        }}
      >
        <RiRefreshLine size={13} />
      </Button>
    </Tooltip>
  );
}
