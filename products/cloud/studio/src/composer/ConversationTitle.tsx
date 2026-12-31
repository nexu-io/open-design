import { useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { superAgentIntentMeta } from '../../../shared/super-agent-shell';
import type { SuperAgentChatSummary } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { RiEditLine } from 'open-design-ui/icons';

type Presentation = Pick<SuperAgentChatSummary, 'intent' | 'designScenario' | 'isGeneratedVideo'>;

export function ConversationTitleIcon({ presentation }: { presentation: Presentation }) {
  const { t } = useI18n();
  if (presentation.intent === 'game') return null;
  const meta = superAgentIntentMeta(presentation.intent, presentation);
  return (
    <span className="om-sa-stream-title-icon" data-tone={meta.tone} title={t(meta.label)} aria-hidden="true">
      <RemixIcon name={meta.icon} size={15} />
    </span>
  );
}

type RenameProps = {
  title: string;
  onRename: (title: string) => void;
};

export function ConversationNameForm({ title, onRename, onClose, presentation }: RenameProps & {
  onClose: () => void;
  presentation?: Presentation;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(title);
  const finished = useRef(false);
  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    onClose();
    const next = draft.trim();
    if (save && next && next !== title) void onRename(next);
  };
  return (
    <form className={presentation ? 'om-sa-head-rename' : 'om-sa-chat-rename'}
      onSubmit={event => { event.preventDefault(); finish(true); }}>
      {presentation && <ConversationTitleIcon presentation={presentation} />}
      <input
        autoFocus
        maxLength={100}
        value={draft}
        aria-label={t('Conversation name')}
        onFocus={event => event.currentTarget.select()}
        onChange={event => setDraft(event.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.key !== 'Escape') return;
          event.preventDefault();
          finish(false);
        }}
      />
    </form>
  );
}

export function ConversationTitle({ presentation, editing, onEditingChange, ...props }: RenameProps & {
  presentation: Presentation;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
}) {
  const { t } = useI18n();
  if (editing) {
    return <ConversationNameForm {...props} presentation={presentation} onClose={() => onEditingChange(false)} />;
  }
  const game = presentation.intent === 'game';
  return (
    <Button variant="plain" type="button" className="om-sa-stream-title"
      title={game ? t('Rename conversation') : undefined}
      onClick={() => onEditingChange(true)}>
      <ConversationTitleIcon presentation={presentation} />
      <span>{props.title}</span>
      {!game && <RiEditLine size={12} />}
    </Button>
  );
}
