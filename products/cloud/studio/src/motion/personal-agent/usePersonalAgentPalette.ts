import { useMemo, useRef, type RefObject } from 'react';
import { CHANNEL_PLATFORM_CATALOG, type ChannelPlatform } from '../../../../shared/channels';
import type { PersonalAgentStateSnapshot } from '../../../../shared/personal-agent';
import type { DrawerTab } from './PersonalAgentDrawer';
import {
  detectPaletteTrigger,
  filterAndGroupPaletteItems,
  replaceTriggerToken,
  type PaletteItem,
} from './commandPalette';
import {
  sessionStateLabel,
  type AttachedTarget,
} from './personalAgentHelpers';

type UsePersonalAgentPaletteArgs = {
  composerText: string;
  cursorPos: number;
  paletteDismissed: boolean;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  state: PersonalAgentStateSnapshot | null;
  connectedPlatforms: Map<ChannelPlatform, number>;
  t: (key: string, params?: Record<string, string | number>) => string;
  setComposerText: (text: string) => void;
  setCursorPos: (pos: number) => void;
  setPaletteDismissed: (dismissed: boolean) => void;
  setPaletteIndex: (index: number) => void;
  setAttachedTarget: (target: AttachedTarget | null) => void;
  setAlertsOpen: (open: boolean) => void;
  setScheduleComposerOpen: (open: boolean) => void;
  handleSend: (overrideText?: string) => Promise<void>;
  handlePickPlatform: (platform: ChannelPlatform) => void;
  handleManageChannels: () => void;
  openDrawerTo: (tab: DrawerTab) => void;
};

export function usePersonalAgentPalette({
  composerText,
  cursorPos,
  paletteDismissed,
  composerRef,
  state,
  connectedPlatforms,
  t,
  setComposerText,
  setCursorPos,
  setPaletteDismissed,
  setPaletteIndex,
  setAttachedTarget,
  setAlertsOpen,
  setScheduleComposerOpen,
  handleSend,
  handlePickPlatform,
  handleManageChannels,
  openDrawerTo,
}: UsePersonalAgentPaletteArgs) {
  const activeTrigger = paletteDismissed ? null : detectPaletteTrigger(composerText, cursorPos);

  const insertComposerSnippet = (snippet: string, nextFocus = true) => {
    const start = activeTrigger ? activeTrigger.start : cursorPos;
    const end = activeTrigger ? activeTrigger.end : cursorPos;
    const before = composerText.slice(0, start);
    const after = composerText.slice(end);
    const nextText = `${before}${snippet}${after}`;
    const nextPos = before.length + snippet.length;
    setComposerText(nextText);
    setCursorPos(nextPos);
    setPaletteDismissed(false);
    setPaletteIndex(0);
    if (nextFocus) {
      window.setTimeout(() => {
        const el = composerRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(nextPos, nextPos);
        }
      }, 0);
    }
  };

  const openTriggerButton = (symbol: '/' | '@') => {
    const prefix = composerText.length > 0 && !/\s$/.test(composerText.slice(0, cursorPos)) ? ' ' : '';
    const snippet = `${prefix}${symbol}`;
    const before = composerText.slice(0, cursorPos);
    const after = composerText.slice(cursorPos);
    const nextText = `${before}${snippet}${after}`;
    const nextPos = before.length + snippet.length;
    setComposerText(nextText);
    setCursorPos(nextPos);
    setPaletteDismissed(false);
    setPaletteIndex(0);
    window.setTimeout(() => {
      const el = composerRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextPos, nextPos);
      }
    }, 0);
  };

  const clearTriggerAndRun = (fn: () => void) => {
    if (activeTrigger) {
      const { nextText, nextCursor } = replaceTriggerToken(composerText, activeTrigger, '');
      setComposerText(nextText.trimStart());
      setCursorPos(Math.min(nextCursor, nextText.trimStart().length));
    } else {
      setComposerText('');
      setCursorPos(0);
    }
    setPaletteDismissed(false);
    setPaletteIndex(0);
    fn();
  };

  const paletteActionsRef = useRef({
    clearTriggerAndRun,
    insertComposerSnippet,
    handleSend,
    handlePickPlatform,
    handleManageChannels,
    openDrawerTo,
  });
  paletteActionsRef.current = {
    clearTriggerAndRun,
    insertComposerSnippet,
    handleSend,
    handlePickPlatform,
    handleManageChannels,
    openDrawerTo,
  };

  const slashPaletteItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [
      {
        id: 'slash-follow-up',
        trigger: '/',
        category: 'views',
        token: '/follow-up',
        title: t('Follow up'),
        description: t('Manage recurring routines and scheduled tasks'),
        badge: 'UI surface',
        icon: 'time-line',
        aliases: ['routines', 'cron', 'schedule'],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => paletteActionsRef.current.openDrawerTo('schedules')),
      },
      {
        id: 'slash-tasks',
        trigger: '/',
        category: 'views',
        token: '/tasks',
        title: t('Activity'),
        description: t('Inspect live background tasks and recent activity'),
        badge: 'UI surface',
        icon: 'sparkling-line',
        aliases: ['activity', 'sessions', 'agents', 'chats', 'workers', 'running'],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => paletteActionsRef.current.openDrawerTo('activity')),
      },
      {
        id: 'slash-files',
        trigger: '/',
        category: 'views',
        token: '/files',
        title: t('Files'),
        description: t('Files created in your sessions'),
        badge: 'UI surface',
        icon: 'folder-line',
        aliases: ['files', 'outputs', 'artifacts'],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => paletteActionsRef.current.openDrawerTo('files')),
      },
      {
        id: 'slash-memory',
        trigger: '/',
        category: 'views',
        token: '/memory',
        title: t('Memory'),
        description: t('Review auto-saved preferences and working notes'),
        badge: 'UI surface',
        icon: 'brain-line',
        aliases: ['notes', 'preferences'],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => paletteActionsRef.current.openDrawerTo('memory')),
      },
      {
        id: 'slash-customize',
        trigger: '/',
        category: 'views',
        token: '/customize',
        title: t('Customize'),
        description: t('Edit assistant persona, name, and proactive updates'),
        badge: 'UI surface',
        icon: 'settings-3-line',
        aliases: ['settings', 'persona', 'config'],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => paletteActionsRef.current.openDrawerTo('customize')),
      },
      {
        id: 'slash-alerts',
        trigger: '/',
        category: 'views',
        token: '/alerts',
        title: t('Alerts & notices'),
        description: t('Check pending approvals and recent proactive updates'),
        badge: 'UI surface',
        icon: 'time-line',
        aliases: ['notices', 'inbox'],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => setAlertsOpen(true)),
      },
      {
        id: 'slash-channels',
        trigger: '/',
        category: 'views',
        token: '/channels',
        title: t('Manage all channels'),
        description: t('Open the full messaging channel setup hub'),
        badge: 'UI surface',
        icon: 'global-line',
        aliases: ['bots', 'apps', 'messaging'],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => paletteActionsRef.current.handleManageChannels()),
      },
      {
        id: 'slash-new',
        trigger: '/',
        category: 'work_agents',
        token: '/new',
        title: t('Start a fresh task'),
        description: t('Start a fresh background Work Agent task'),
        badge: 'Instant run',
        icon: 'add-line',
        aliases: ['fresh', 'create'],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => void paletteActionsRef.current.handleSend('/new')),
      },
      {
        id: 'slash-deploy',
        trigger: '/',
        category: 'work_agents',
        token: '/deploy',
        title: t('Publish live'),
        description: t('Publish the focused project as a live shareable link'),
        badge: 'Instant run',
        icon: 'arrow-right-up-line',
        aliases: ['publish', 'share', 'live'],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => void paletteActionsRef.current.handleSend('/deploy')),
      },
      {
        id: 'slash-approve',
        trigger: '/',
        category: 'work_agents',
        token: '/approve',
        title: t('Approve'),
        description: t('Approve the waiting Work Agent step right away'),
        badge: 'Instant run',
        icon: 'check-line',
        aliases: ['accept', 'confirm'],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => void paletteActionsRef.current.handleSend('/approve')),
      },
      {
        id: 'slash-stop',
        trigger: '/',
        category: 'work_agents',
        token: '/stop',
        title: t('Stop'),
        description: t('Stop the currently running Work Agent task'),
        badge: 'Instant run',
        icon: 'stop-fill',
        aliases: ['cancel', 'halt'],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => void paletteActionsRef.current.handleSend('/stop')),
      },
      {
        id: 'slash-inspect',
        trigger: '/',
        category: 'work_agents',
        token: '/inspect',
        title: t('Inspect'),
        description: t('Read digest, outputs, and approvals for the focused session'),
        badge: 'Instant run',
        icon: 'search-line',
        aliases: ['status', 'digest'],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => void paletteActionsRef.current.handleSend('/inspect')),
      },
      {
        id: 'slash-game',
        trigger: '/',
        category: 'work_agents',
        token: '/game',
        title: t('Game Studio'),
        description: t('Start a playable game task with Game Studio'),
        badge: 'Prompt kit',
        icon: 'file-code-line',
        aliases: ['arcade', 'prototype'],
        onSelect: () => paletteActionsRef.current.insertComposerSnippet(t('Create a playable game: ')),
      },
      {
        id: 'slash-video',
        trigger: '/',
        category: 'work_agents',
        token: '/video',
        title: t('Motion Studio'),
        description: t('Start a promo or motion video task with Motion Studio'),
        badge: 'Prompt kit',
        icon: 'file-video-line',
        aliases: ['motion', 'teaser', 'clip'],
        onSelect: () => paletteActionsRef.current.insertComposerSnippet(t('Create a short launch video: ')),
      },
      {
        id: 'slash-design',
        trigger: '/',
        category: 'work_agents',
        token: '/design',
        title: t('Design Studio'),
        description: t('Start a landing page or visual design task'),
        badge: 'Prompt kit',
        icon: 'file-image-line',
        aliases: ['poster', 'website', 'brand'],
        onSelect: () => paletteActionsRef.current.insertComposerSnippet(t('Design a landing page and visual kit: ')),
      },
      {
        id: 'slash-schedule',
        trigger: '/',
        category: 'routines',
        token: '/schedule',
        title: t('Create a scheduled task'),
        description: t('Manage recurring routines and scheduled tasks'),
        usageHint: t('/schedule daily …'),
        badge: 'UI surface',
        icon: 'time-line',
        aliases: ['timer', 'daily', 'weekly'],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => {
          setScheduleComposerOpen(true);
          paletteActionsRef.current.openDrawerTo('schedules');
        }),
      },
      {
        id: 'slash-remember',
        trigger: '/',
        category: 'routines',
        token: '/remember',
        title: t('Remember'),
        description: t('Save a preference or working note into Memory'),
        usageHint: t('/remember key=value'),
        badge: 'Prompt kit',
        icon: 'brain-line',
        aliases: ['note', 'save'],
        onSelect: () => paletteActionsRef.current.insertComposerSnippet('/remember '),
      },
      {
        id: 'slash-recall',
        trigger: '/',
        category: 'routines',
        token: '/recall',
        title: t('Recall archive'),
        description: t('Search archived conversation history across all channels'),
        usageHint: t('/recall keyword'),
        badge: 'Prompt kit',
        icon: 'history-line',
        aliases: ['history', 'archive', 'search'],
        onSelect: () => paletteActionsRef.current.insertComposerSnippet('/recall '),
      },
      {
        id: 'slash-compact',
        trigger: '/',
        category: 'routines',
        token: '/compact',
        title: t('Compact context'),
        description: t('Summarize earlier messages into the rolling summary'),
        badge: 'Instant run',
        icon: 'stack-line',
        aliases: ['summarize', 'compress', 'digest'],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => void paletteActionsRef.current.handleSend('/compact')),
      },
      {
        id: 'slash-persona',
        trigger: '/',
        category: 'routines',
        token: '/persona',
        title: t('Persona'),
        description: t('Adjust how your Personal Agent talks and collaborates'),
        usageHint: t('/persona …'),
        badge: 'Prompt kit',
        icon: 'edit-line',
        aliases: ['style', 'tone'],
        onSelect: () => paletteActionsRef.current.insertComposerSnippet('/persona '),
      },
      {
        id: 'slash-help',
        trigger: '/',
        category: 'routines',
        token: '/help',
        title: t('Help'),
        description: t('Show all available commands right in the thread'),
        badge: 'Instant run',
        icon: 'information-line',
        aliases: ['docs'],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => void paletteActionsRef.current.handleSend('/help')),
      },
    ];

    for (const spec of CHANNEL_PLATFORM_CATALOG.filter((item) => item.id === 'feishu' || item.id === 'discord' || item.id === 'slack')) {
      const displayPlatform = t(spec.name);
      const extraAliases = spec.id === 'feishu' ? ['lark'] : spec.id === 'discord' ? ['dc'] : ['slack'];
      items.push({
        id: `slash-ch-${spec.id}`,
        trigger: '/',
        category: 'channels',
        token: `/${spec.id}`,
        title: displayPlatform,
        description: t('Open setup for {name}', { name: displayPlatform }),
        badge: 'Channel app',
        platform: spec.id,
        statusDot: (connectedPlatforms.get(spec.id) ?? 0) > 0 ? 'connected' : undefined,
        aliases: [spec.name.toLowerCase(), displayPlatform.toLowerCase(), spec.id, ...extraAliases],
        onSelect: () => paletteActionsRef.current.clearTriggerAndRun(() => paletteActionsRef.current.handlePickPlatform(spec.id)),
      });
    }
    return items;
  }, [connectedPlatforms, setAlertsOpen, setScheduleComposerOpen, t]);

  const mentionPaletteItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];

    for (const s of state?.sessions ?? []) {
      items.push({
        id: `at-session-${s.chatId}`,
        trigger: '@',
        category: 'work_agents',
        token: `@${s.title}`,
        title: sessionStateLabel(s.state, t),
        description: s.previewText || t('Focus and reference this Work Agent in your message'),
        badge: 'Context ref',
        icon: 'chat-1-line',
        statusDot: s.state,
        aliases: [s.chatId, s.title.toLowerCase(), 'session', 'agent'],
        onSelect: () => {
          setAttachedTarget({ kind: 'session', id: s.chatId, label: s.title, chatId: s.chatId });
          paletteActionsRef.current.insertComposerSnippet(`@${s.title} `);
        },
      });
    }

    return items;
  }, [state?.sessions, setAttachedTarget, t]);

  const paletteResult = useMemo(() => {
    if (!activeTrigger) return null;
    const source = activeTrigger.trigger === '/' ? slashPaletteItems : mentionPaletteItems;
    return filterAndGroupPaletteItems(source, activeTrigger.query);
  }, [activeTrigger, slashPaletteItems, mentionPaletteItems]);

  return { activeTrigger, paletteResult, openTriggerButton };
}
