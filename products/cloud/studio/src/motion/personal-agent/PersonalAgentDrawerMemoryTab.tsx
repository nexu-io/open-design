import { useState, type FormEvent } from 'react';
import { Modal } from 'open-design-ui/modal';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import type {
  PersonalAgentHistoryHit,
  PersonalAgentMemoryScope,
  PersonalAgentStateSnapshot,
} from '../../../../shared/personal-agent';
import { FieldInput } from '../../components/ui/FormField';
import { Select } from '../../components/ui/Select';
import { Tooltip } from '../../components/ui/Tooltip';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { formatDividerTimestamp } from './drawerHelpers';

export type PersonalAgentDrawerMemoryTabProps = {
  state: PersonalAgentStateSnapshot | null;
  compacting: boolean;
  onAddMemory: (scope: PersonalAgentMemoryScope, key: string, content: string) => Promise<boolean>;
  onDeleteMemory: (id: string) => Promise<boolean>;
  onCompactContext?: (focus?: string) => Promise<void>;
  onSearchArchive?: (query: string, platform?: string) => Promise<PersonalAgentHistoryHit[]>;
  onExportArchive?: () => Promise<void>;
  onDeleteArchivedMessage?: (messageId: string) => Promise<boolean>;
  onJumpToMessage?: (messageId: string) => void;
};

const ARCHIVE_ORIGIN_KEY_BY_ID: Record<string, string> = {
  web: 'Web studio',
  feishu: 'Feishu / Lark',
  worker: 'Worker event',
  schedule: 'Follow up',
};

const AUTO_MEMORY_KEY_LABELS: Record<string, string> = {
  current_focus: 'Current focus',
  communication_preference: 'Communication preference',
  preferred_language: 'Preferred language',
  creative_style: 'Creative style',
  work_role: 'Work role',
};

export function PersonalAgentDrawerMemoryTab({
  state,
  compacting,
  onAddMemory,
  onDeleteMemory,
  onCompactContext,
  onSearchArchive,
  onExportArchive,
  onDeleteArchivedMessage,
  onJumpToMessage,
}: PersonalAgentDrawerMemoryTabProps) {
  const { t, locale } = useI18n();
  const [manualMemOpen, setManualMemOpen] = useState(false);
  const [memScope, setMemScope] = useState<PersonalAgentMemoryScope>('user_profile');
  const [memKey, setMemKey] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memBusy, setMemBusy] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const [archiveQuery, setArchiveQuery] = useState('');
  const [archivePlatform, setArchivePlatform] = useState<string>('all');
  const [archiveHits, setArchiveHits] = useState<PersonalAgentHistoryHit[] | null>(null);
  const [archiveSearching, setArchiveSearching] = useState(false);

  const limits = state?.limits ?? {
    userProfileMaxChars: 1500,
    workingMemoryMaxChars: 2500,
    userProfileUsedChars: 0,
    workingMemoryUsedChars: 0,
  };
  const memories = state?.memories ?? [];
  const pendingDelete = memories.find((item) => item.id === deleteId);
  const hasMemoryUsage = limits.userProfileUsedChars > 0 || limits.workingMemoryUsedChars > 0;
  const savedMessageCount = state?.contextStatus?.totalMessages ?? state?.messages.length ?? 0;
  const compactionCount = state?.contextStatus?.compactionCount ?? 0;

  const handleMemSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!memKey.trim() || !memContent.trim() || memBusy) return;
    setMemBusy(true);
    try {
      const ok = await onAddMemory(memScope, memKey.trim(), memContent.trim());
      if (ok) {
        setMemKey('');
        setMemContent('');
        setManualMemOpen(false);
      }
    } finally {
      setMemBusy(false);
    }
  };

  const handleArchiveSearchSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!onSearchArchive || archiveSearching) return;
    const q = archiveQuery.trim();
    const plat = archivePlatform !== 'all' ? archivePlatform : undefined;
    if (!q && !plat) {
      setArchiveHits(null);
      return;
    }
    setArchiveSearching(true);
    try {
      const hits = await onSearchArchive(q, plat);
      setArchiveHits(hits);
    } finally {
      setArchiveSearching(false);
    }
  };

  const handleArchiveDeleteHit = async (messageId: string) => {
    if (!onDeleteArchivedMessage) return;
    const ok = await onDeleteArchivedMessage(messageId);
    if (ok) {
      setArchiveHits((prev) => (prev ? prev.filter((h) => h.messageId !== messageId) : prev));
    }
  };

  return (
    <div className="om-pa-drawer-body">
      {state?.memoryDigest && (
        <div className="om-pa-drawer-card">
          <div className="om-pa-drawer-subhead">
            <span className="om-pa-drawer-hint">{t('Memory summary')}</span>
          </div>
          <p className="om-pa-persona-prose">{state.memoryDigest}</p>
        </div>
      )}

      <div className="om-pa-drawer-card">
        <div className="om-pa-drawer-subhead">
          <span className="om-pa-drawer-hint">{t('Auto-saved from chat')}</span>
          <Tooltip label={manualMemOpen ? t('Close') : t('Add manually')} side="left">
            <IconButton
              icon={<RemixIcon name={manualMemOpen ? 'close-line' : 'add-line'} size={14} />}
              aria-label={t('Add manually')}
              onClick={() => setManualMemOpen((prev) => !prev)}
            />
          </Tooltip>
        </div>

        {hasMemoryUsage && (
          <p className="om-pa-memory-quota">
            {t('About you')} {t('{used}/{max} chars', { used: limits.userProfileUsedChars, max: limits.userProfileMaxChars })}
            {' · '}
            {t('Working notes')} {t('{used}/{max} chars', { used: limits.workingMemoryUsedChars, max: limits.workingMemoryMaxChars })}
          </p>
        )}

        {manualMemOpen && (
          <form className="om-pa-memory-form" onSubmit={(e) => void handleMemSubmit(e)}>
            <div className="om-pa-form-row" data-layout="split">
              <Select
                label={t('Memory group')}
                value={memScope}
                onCommit={(val) => setMemScope(val as PersonalAgentMemoryScope)}
                options={[
                  { value: 'user_profile', label: t('About you') },
                  { value: 'working_memory', label: t('Working notes') },
                ]}
              />
              <input
                type="text"
                className="om-pa-field-input"
                value={memKey}
                placeholder={t('e.g. tone')}
                aria-label={t('Label')}
                onChange={(e) => setMemKey(e.target.value)}
              />
            </div>
            <div className="om-pa-form-row" data-layout="action">
              <input
                type="text"
                className="om-pa-field-input"
                value={memContent}
                placeholder={t('e.g. Reply concisely in Chinese')}
                aria-label={t('Note content')}
                onChange={(e) => setMemContent(e.target.value)}
              />
              <Button variant="plain" type="submit" className="om-pa-save-btn" disabled={memBusy || !memKey.trim() || !memContent.trim()}>
                {t('Save')}
              </Button>
            </div>
          </form>
        )}

        <div className="om-pa-list">
          {memories.length === 0 ? (
            <div className="om-pa-drawer-empty">
              <p className="om-pa-muted-empty">{t('No saved notes yet')}</p>
            </div>
          ) : (
            memories.map((item) => (
              <div key={item.id} className="om-pa-memory-item">
                <div className="om-pa-memory-copy">
                  <div className="om-pa-memory-head">
                    <span className="om-pa-memory-scope" data-scope={item.scope}>
                      {item.scope === 'user_profile' ? t('About you') : t('Working notes')}
                    </span>
                    <span className="om-pa-memory-key">
                      {AUTO_MEMORY_KEY_LABELS[item.key] ? t(AUTO_MEMORY_KEY_LABELS[item.key]!) : item.key}
                    </span>
                    {item.origin === 'auto' && <span className="om-pa-auto-badge">{t('Auto saved')}</span>}
                  </div>
                  <span className="om-pa-memory-content">{item.content}</span>
                </div>
                <Tooltip label={t('Remove note')} side="left">
                  <IconButton
                    icon={<RemixIcon name="delete-bin-line" size={13} />}
                    aria-label={t('Remove note')}
                    onClick={() => setDeleteId(item.id)}
                  />
                </Tooltip>
              </div>
            ))
          )}
        </div>
      </div>

      <Modal
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => { if (!open) setDeleteId(null); }}
        title={t('Delete this memory?')}
        labels={{ cancel: t('Cancel'), confirm: t('Delete'), close: t('Close') }}
        confirmVariant="danger"
        onConfirm={() => pendingDelete ? onDeleteMemory(pendingDelete.id) : false}
      >
        <div>{pendingDelete?.content}</div>
        <div>{t('Odi will forget this information. This cannot be undone.')}</div>
      </Modal>

      <details className="om-pa-drawer-card om-pa-archive-card om-pa-archive-disclosure">
        <summary className="om-pa-archive-summary">
          <span className="om-pa-archive-summary-lead">
            <span className="om-pa-drawer-hint">
              <RemixIcon name="history-line" size={13} />
              <span>{t('Conversation archive')}</span>
            </span>
          </span>
          <span className="om-pa-archive-summary-meta">
            <span>{t('{count} saved messages', { count: savedMessageCount })}</span>
            {compactionCount > 0 && (
              <span>· {t('{count} summaries', { count: compactionCount })}</span>
            )}
            <span className="om-pa-archive-chevron" aria-hidden="true">
              <RemixIcon name="arrow-down-s-line" size={15} />
            </span>
          </span>
        </summary>

        <div className="om-pa-archive-body">
          <div className="om-pa-archive-toolbar">
            <p className="om-pa-archive-redact-note">
              {t('Exports automatically redact credentials and secrets.')}
            </p>
            <div className="om-pa-archive-actions">
              {onExportArchive && (
                <Tooltip label={t('Export archive')} description={t('Download archived history with secrets redacted')} side="top">
                  <IconButton
                    icon={<RemixIcon name="file-text-line" size={13} />}
                    aria-label={t('Export archive')}
                    onClick={() => void onExportArchive()}
                  />
                </Tooltip>
              )}
              {onCompactContext && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-pa-action-btn"
                  disabled={compacting}
                  onClick={() => void onCompactContext()}
                >
                  {compacting ? t('Compacting…') : t('Compact now')}
                </Button>
              )}
            </div>
          </div>

          {state?.profile.compactedDigest && (
            <details className="om-pa-digest-disclosure">
              <summary>{t('Rolling summary')}</summary>
              <p className="om-pa-digest-body">{state.profile.compactedDigest}</p>
            </details>
          )}
          {onSearchArchive && (
            <form className="om-pa-archive-search-form" onSubmit={(e) => void handleArchiveSearchSubmit(e)}>
              <div className="om-control-row om-pa-archive-search-controls">
                <div className="om-field">
                  <RemixIcon name="search-line" size={13} />
                  <FieldInput
                    appearance="embedded"
                    type="text"
                    aria-label={t('Search past messages…')}
                    data-panel-search-input
                    value={archiveQuery}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }}
                    placeholder={t('Search past messages…')}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setArchiveQuery(nextVal);
                      if (!nextVal.trim() && archivePlatform === 'all') setArchiveHits(null);
                    }}
                  />
                </div>
                <Select
                  label={t('Source filter')}
                  value={archivePlatform}
                  onCommit={(val) => setArchivePlatform(val)}
                  options={[
                    { value: 'all', label: t('All sources') },
                    { value: 'web', label: t('Web studio') },
                    { value: 'feishu', label: t('Feishu / Lark') },
                    { value: 'discord', label: 'Discord' },
                    { value: 'slack', label: 'Slack' },
                  ]}
                />
              </div>
            </form>
          )}
          {archiveHits !== null && (
            <div className="om-pa-archive-hits">
              {archiveSearching ? (
                <span className="om-pa-muted-empty">{t('Searching archive…')}</span>
              ) : archiveHits.length === 0 ? (
                <span className="om-pa-muted-empty">{t('No matching messages')}</span>
              ) : (
                archiveHits.map((hit) => (
                  <div key={hit.messageId} className="om-pa-archive-hit-wrap">
                    <Button
                      variant="plain"
                      type="button"
                      className="om-pa-archive-hit-row"
                      onClick={() => onJumpToMessage?.(hit.messageId)}
                    >
                      <span className="om-pa-archive-hit-meta">
                        {ARCHIVE_ORIGIN_KEY_BY_ID[hit.origin] ? t(ARCHIVE_ORIGIN_KEY_BY_ID[hit.origin]!) : hit.origin} · {formatDividerTimestamp(hit.createdAt, locale)}
                      </span>
                      <span className="om-pa-archive-hit-snippet">{hit.snippet}</span>
                    </Button>
                    {onDeleteArchivedMessage && (
                      <Tooltip label={t('Delete message')} side="left">
                        <IconButton
                          className="om-pa-archive-hit-delete"
                          icon={<RemixIcon name="delete-bin-line" size={12} />}
                          aria-label={t('Delete message')}
                          onClick={() => void handleArchiveDeleteHit(hit.messageId)}
                        />
                      </Tooltip>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </details>
    </div>
  );
}
