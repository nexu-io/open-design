// What the conversation says about a remix copy the player handed to the Agent (prototype): how long
// it has been, then what changed and what to do next. The side panel shows none of this.
import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { claimAgentEdit, clearAgentEdit, finishAgentEdit, persistAgentHero, startAgentEdit, useRemixState } from '../motion/game/gameSkins';
import { reportGameRemixClick } from '../motion/game/gameTracking';
import { AGENT_EDIT_MINUTES, clock, remixSuggestions } from './gameRemixSuggestions';
import './gameRemixPanel.css';
import { RiArrowRightUpLine, RiPlayFill, RiShareForwardLine, RiSparklingFill, RiTimeLine } from 'open-design-ui/icons';

export function GameRemixChatNote({ gameId, chatId, busy, failed, wasSent, wasQueued, onSend, onSendBindsChat, onShare, onReplay, onNotify }: {
  /** This conversation. A hand-off is settled only by the conversation that holds its request. */
  chatId?: string;
  /** Whether the conversation holds this request, sent at or after `since`. A queued request that was removed never ran. */
  wasSent?: (prompt: string, since: number) => boolean;
  /** Whether the request is waiting in this conversation's queue. */
  wasQueued?: (prompt: string) => boolean;
  /** The turn ended without finishing (it failed or was stopped). */
  failed?: boolean;
  /** The game open in the viewer, or else the last game this conversation showed (its hand-off may still run). */
  gameId: string | null;
  /** The conversation's Agent turn is running. */
  busy: boolean;
  onSend: (prompt: string) => void | Promise<unknown>;
  /** `onSend` binds the hand-off to the conversation it sends to (the workspace's game prompt path). */
  onSendBindsChat?: boolean;
  onShare?: () => void;
  onReplay?: () => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
}) {
  const { t } = useI18n();
  const remix = useRemixState();
  const edit = gameId ? remix.agentEdits[gameId] ?? null : null;
  const running = Boolean(edit && !edit.finishedAt);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  // The Agent turn that the panel or this note started has ended: switch to the result.
  // `sawBusy` is only known while this game stays on screen. A request that was already under way when
  // the player came (back) to this game is settled from the conversation instead: it holds the request
  // and no turn is running any more.
  const sawBusyRef = useRef(false);
  const shownAtRef = useRef({ gameId, at: Date.now() });
  if (shownAtRef.current.gameId !== gameId) shownAtRef.current = { gameId, at: Date.now() };
  // Re-checks once the grace period after a fresh hand-off has passed, so a turn that ended before it ever
  // showed as busy still settles.
  const [graceTick, setGraceTick] = useState(0);
  // Re-run when this request reaches the conversation or leaves the queue, not only when a turn starts or ends.
  const sentNow = Boolean(edit && (wasSent ? wasSent(edit.prompt, edit.startedAt) : true));
  const queuedNow = Boolean(edit && wasQueued?.(edit.prompt));
  useEffect(() => {
    if (!gameId || !running || !edit) { sawBusyRef.current = false; return; }
    // The hand-off belongs to the conversation its request was sent to; another one showing the same copy
    // neither tracks nor settles it.
    if (chatId && edit.chatId !== chatId) { sawBusyRef.current = false; return; }
    if (busy) { sawBusyRef.current = true; return; }
    // Only this hand-off's own request counts (sent after it started, or still waiting in the queue).
    const sent = sentNow;
    if (queuedNow) return;
    // A turn that failed, was stopped, or never ran (a queued request that was removed) changed nothing:
    // give the panel back instead of a result card. Only a sent turn that did not fail is finished.
    const settle = () => {
      if (failed || !sent) {
        clearAgentEdit(gameId);
        return;
      }
      finishAgentEdit(gameId);
      if (edit.kind === 'swap') {
        void persistAgentHero(gameId).catch(error => onNotify?.(error.message, 'error'));
      }
    };
    if (sawBusyRef.current) { settle(); return; }
    // Not seen running here (a reload, another conversation, or a very short turn). Right after a hand-off the
    // request may not have reached the conversation yet, so wait out a short grace period before settling.
    const graceLeft = Math.max(edit.startedAt, shownAtRef.current.at) + 3000 - Date.now();
    if (graceLeft <= 0) { settle(); return; }
    const timer = window.setTimeout(() => setGraceTick(value => value + 1), graceLeft + 50);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, failed, gameId, running, graceTick, sentNow, queuedNow, edit?.chatId]);

  if (!gameId || !edit) return null;
  const templateId = remix.copies[gameId]?.templateId;

  if (running) {
    return (
      <div className="om-remix-chat-note" data-state="running" data-testid="remix-agent-running" role="status">
        <RiTimeLine size={14} />
        <span>{t('Waited {time} · usually about {minutes} minutes · you can keep playing', { time: clock(now - edit.startedAt), minutes: AGENT_EDIT_MINUTES })}</span>
      </div>
    );
  }

  return (
    <div className="om-remix-chat-note om-remix-edit" data-state="done" data-testid="remix-agent-done" role="status">
      <strong><RiSparklingFill size={15} />{t('Done. Your new version is ready to play')}</strong>
      <dl>
        <dt>{t('What changed')}</dt>
        <dd>{edit.prompt}</dd>
        <dt>{t('Took')}</dt>
        <dd>{clock((edit.finishedAt ?? now) - edit.startedAt)}</dd>
      </dl>
      <div className="om-remix-row">
        <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={() => { reportGameRemixClick('play_new_version', gameId); onReplay?.(); }}>
          <RiPlayFill size={14} /><span>{t('Play the new version')}</span>
        </Button>
        <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => { reportGameRemixClick('share_copy', gameId, 'result'); onShare?.(); }}>
          <RiShareForwardLine size={14} /><span>{t('Send to a friend')}</span>
        </Button>
      </div>
      <p className="om-remix-eyebrow">{t('Change it again')}</p>
      <div className="om-remix-suggestions">
        {remixSuggestions(templateId).filter(item => t(item) !== edit.prompt).slice(0, 2).map((item, index) => (
          <Button
            key={item}
            variant="plain"
            type="button"
            className="om-remix-suggestion"
            data-testid="remix-again"
            onClick={() => {
              reportGameRemixClick('remix_again', gameId, undefined, index + 1);
              startAgentEdit(gameId, { prompt: t(item), kind: 'gameplay' });
              if (chatId && !onSendBindsChat) claimAgentEdit(gameId, chatId);
              void Promise.resolve(onSend(t(item))).then(sent => { if (sent === false) clearAgentEdit(gameId); }, () => clearAgentEdit(gameId));
            }}
          >
            <span>{t(item)}</span>
            <RiArrowRightUpLine size={14} />
          </Button>
        ))}
      </div>
    </div>
  );
}
