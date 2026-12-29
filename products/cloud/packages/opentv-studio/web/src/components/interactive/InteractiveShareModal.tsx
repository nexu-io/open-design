import { useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Badge } from 'open-design-ui/badge';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { Input } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiCheckboxCircleLine from 'open-design-ui/icons/checkbox-circle-line';
import RiExternalLinkLine from 'open-design-ui/icons/external-link-line';
import RiFileCopyLine from 'open-design-ui/icons/file-copy-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiLink from 'open-design-ui/icons/link';
import RiLoginBoxLine from 'open-design-ui/icons/login-box-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiShareForwardLine from 'open-design-ui/icons/share-forward-line';
import RiStopCircleLine from 'open-design-ui/icons/stop-circle-line';
import type {
  InteractiveShareMode,
  InteractiveShareRecord,
  InteractiveShareStatusResponse,
} from '@shared/interactive-share';
import type { InteractiveStoryDocument, ValidationReport } from '@shared/interactive-types';
import { encodeQrMatrix, qrMatrixToSvgPath } from '@shared/qr-encode';
import { interactiveApi, InteractiveExportBlockedError, storyMediaUrl } from '@/api/interactive';
import { getInteractiveShareCopy } from '@/i18n/interactive-share';
import { getInteractiveStudioCopy } from '@/i18n/interactive-studio';
import type { Locale } from '@/i18n/locale';
import { showAccountAction, useAppStore } from '@/store/useAppStore';
import { trackUiClick } from '@/tracking/tracert';
import { LazyStyle } from '../common/LazyStyle';
import interactiveShareCss from './interactive-share.css?inline';

export interface InteractiveShareModalProps {
  projectId: string;
  story: InteractiveStoryDocument;
  locale: Locale;
  hasUnsavedEdits: boolean;
  onSaveBeforeShare: () => Promise<boolean>;
  onFocusIssue: (nodeId?: string) => void;
  onStatusChange?: (status: InteractiveShareStatusResponse) => void;
  onClose: () => void;
}

function ShareQrSvg({ url, title }: { url: string; title: string }) {
  const qr = useMemo(() => encodeQrMatrix(url), [url]);
  const pathData = useMemo(() => (qr ? qrMatrixToSvgPath(qr) : ''), [qr]);
  if (!qr || !pathData) return null;
  const pad = 4;
  const total = qr.size + pad * 2;
  return (
    <div className="otv-ig-share-qr-box" data-testid="interactive-share-qr">
      <svg
        className="otv-ig-share-qr-svg"
        viewBox={`0 0 ${total} ${total}`}
        role="img"
        aria-label={title}
        shapeRendering="crispEdges"
      >
        <rect x="0" y="0" width={total} height={total} fill="#ffffff" />
        <path d={pathData} transform={`translate(${pad},${pad})`} fill="#000000" />
      </svg>
    </div>
  );
}

export function InteractiveShareModal({
  projectId,
  story,
  locale,
  hasUnsavedEdits,
  onSaveBeforeShare,
  onFocusIssue,
  onStatusChange,
  onClose,
}: InteractiveShareModalProps) {
  const copy = getInteractiveShareCopy(locale);
  const studio = getInteractiveStudioCopy(locale).studio;
  const pushToast = useAppStore(s => s.pushToast);
  const accountSignedInStore = useAppStore(s => Boolean(s.accountStatus?.signedIn));
  const canSignIn = useAppStore(showAccountAction);
  const loginOpenDesign = useAppStore(s => s.loginOpenDesign);

  const [status, setStatus] = useState<InteractiveShareStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [working, setWorking] = useState<null | 'publish' | 'stop'>(null);
  const [publishStage, setPublishStage] = useState(0);
  const [confirmingStop, setConfirmingStop] = useState(false);
  const [copied, setCopied] = useState(false);
  const [blocked, setBlocked] = useState<{ mode: InteractiveShareMode; report: ValidationReport } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const statusSeqRef = useRef(0);
  const mutationSeqRef = useRef(0);
  const workingRef = useRef<null | 'publish' | 'stop'>(null);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (working !== 'publish') {
      setPublishStage(0);
      return;
    }
    setPublishStage(0);
    const t1 = window.setTimeout(() => setPublishStage(1), 1600);
    const t2 = window.setTimeout(() => setPublishStage(2), 9000);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [working]);

  const notifyStatus = useEffectEvent((next: InteractiveShareStatusResponse) => onStatusChange?.(next));
  const fallbackErrorText = useEffectEvent(() => copy.operationFailed);

  useEffect(() => {
    if (workingRef.current) return;
    const seq = ++statusSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    setConfirmingStop(false);
    interactiveApi.getShareStatus(projectId, story.id, { refresh: true })
      .then(result => {
        if (!mountedRef.current || seq !== statusSeqRef.current || workingRef.current) return;
        setStatus(result);
        notifyStatus(result);
        if (result.refreshFailed && result.refreshError) setErrorMsg(result.refreshError);
      })
      .catch(error => {
        if (!mountedRef.current || seq !== statusSeqRef.current || workingRef.current) return;
        setErrorMsg(error instanceof Error ? error.message : fallbackErrorText());
      })
      .finally(() => {
        if (mountedRef.current && seq === statusSeqRef.current) setLoading(false);
      });
  }, [projectId, story.id, accountSignedInStore]);

  const active: InteractiveShareRecord | null = status?.active ?? null;
  const signedIn = status?.accountSignedIn ?? accountSignedInStore;
  const isPublished = active?.status === 'published' && Boolean(active.url);
  const isStopped = active?.status === 'stopped';
  const isOutdated = isPublished && (status?.freshness === 'outdated' || hasUnsavedEdits);
  const busy = Boolean(working);

  const startNode = story.nodes.find(node => node.id === story.startNodeId) ?? story.nodes[0];
  const coverThumb = storyMediaUrl(projectId, story.coverAssetPath, story.coverUrl)
    || storyMediaUrl(projectId, startNode?.media.posterPath, startNode?.media.posterUrl)
    || (startNode?.media.kind !== 'video' ? storyMediaUrl(projectId, startNode?.media.assetPath, startNode?.media.url) : undefined);
  const endingCount = useMemo(() => story.nodes.filter(node => node.role === 'ending' || Boolean(node.ending)).length, [story.nodes]);

  function markCopied() {
    setCopied(true);
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setCopied(false);
      copiedTimerRef.current = null;
    }, 2200);
  }

  async function tryAutoCopy(url: string): Promise<boolean> {
    if (!navigator.clipboard?.writeText) return false;
    try {
      await navigator.clipboard.writeText(url);
      if (mountedRef.current) markCopied();
      return true;
    } catch {
      // fail-open: clipboard auto-copy may require focus; manual copy button stays visible.
      return false;
    }
  }

  async function refreshStatus() {
    if (refreshing || workingRef.current) return;
    const seq = ++statusSeqRef.current;
    const mutBefore = mutationSeqRef.current;
    setRefreshing(true);
    setErrorMsg(null);
    try {
      const next = await interactiveApi.getShareStatus(projectId, story.id, { refresh: true });
      if (!mountedRef.current || seq !== statusSeqRef.current || mutBefore !== mutationSeqRef.current || workingRef.current) return;
      setStatus(next);
      onStatusChange?.(next);
      if (next.refreshFailed && next.refreshError) setErrorMsg(next.refreshError);
    } catch (error) {
      if (!mountedRef.current || seq !== statusSeqRef.current || mutBefore !== mutationSeqRef.current || workingRef.current) return;
      setErrorMsg(error instanceof Error ? error.message : copy.operationFailed);
    } finally {
      if (mountedRef.current && seq === statusSeqRef.current) setRefreshing(false);
    }
  }

  async function publish(mode: InteractiveShareMode, allowPlaceholders = false) {
    if (workingRef.current) return;
    const seq = ++mutationSeqRef.current;
    statusSeqRef.current++;
    workingRef.current = 'publish';
    setWorking('publish');
    setRefreshing(false);
    setConfirmingStop(false);
    setErrorMsg(null);
    setBlocked(null);
    try {
      if (hasUnsavedEdits) {
        const ok = await onSaveBeforeShare();
        if (!mountedRef.current || seq !== mutationSeqRef.current) return;
        if (!ok) {
          setErrorMsg(copy.savePendingError);
          return;
        }
      }
      const trackingAction = mode === 'publish' ? (isPublished ? 'update' : 'publish') : mode;
      trackUiClick('interactive', 'share_story', { work_id: projectId, option_value: trackingAction });
      const res = await interactiveApi.publishShare(projectId, story.id, { mode, allowPlaceholders });
      if (!mountedRef.current || seq !== mutationSeqRef.current) return;
      const next: InteractiveShareStatusResponse = {
        projectId,
        storyId: story.id,
        title: story.title,
        accountSignedIn: true,
        accountEmail: status?.accountEmail,
        connectorInstalled: true,
        freshness: 'fresh',
        active: res.publication,
      };
      setStatus(next);
      onStatusChange?.(next);
      const autoCopied = res.publication.url && !res.updated && mode !== 'resume'
        ? await tryAutoCopy(res.publication.url)
        : false;
      pushToast(
        mode === 'resume'
          ? copy.resumedToast
          : res.updated
            ? copy.updatedToast
            : autoCopied
              ? copy.publishedAndCopiedToast
              : copy.publishedToast,
        'success',
      );
    } catch (error) {
      if (!mountedRef.current || seq !== mutationSeqRef.current) return;
      if (error instanceof InteractiveExportBlockedError) {
        setBlocked({ mode, report: error.validation });
      } else {
        setErrorMsg(error instanceof Error ? error.message : copy.operationFailed);
      }
    } finally {
      if (seq === mutationSeqRef.current) {
        workingRef.current = null;
        if (mountedRef.current) setWorking(null);
      }
    }
  }

  async function confirmStopSharing() {
    if (workingRef.current || !active || active.status === 'stopped') return;
    const seq = ++mutationSeqRef.current;
    statusSeqRef.current++;
    trackUiClick('interactive', 'share_story', { work_id: projectId, option_value: 'stop' });
    workingRef.current = 'stop';
    setWorking('stop');
    setRefreshing(false);
    setConfirmingStop(false);
    setErrorMsg(null);
    try {
      const res = await interactiveApi.unpublishShare(projectId, story.id);
      if (!mountedRef.current || seq !== mutationSeqRef.current) return;
      const next: InteractiveShareStatusResponse = {
        projectId,
        storyId: story.id,
        title: story.title,
        accountSignedIn: signedIn,
        accountEmail: status?.accountEmail,
        connectorInstalled: status?.connectorInstalled ?? true,
        freshness: status?.freshness ?? 'unknown',
        active: res.publication,
      };
      setStatus(next);
      onStatusChange?.(next);
      pushToast(copy.stoppedToast, 'info');
    } catch (error) {
      if (!mountedRef.current || seq !== mutationSeqRef.current) return;
      setErrorMsg(error instanceof Error ? error.message : copy.operationFailed);
    } finally {
      if (seq === mutationSeqRef.current) {
        workingRef.current = null;
        if (mountedRef.current) setWorking(null);
      }
    }
  }

  async function copyUrl() {
    if (!active?.url) return;
    trackUiClick('interactive', 'share_story', { work_id: projectId, option_value: 'copy' });
    try {
      await navigator.clipboard.writeText(active.url);
      if (!mountedRef.current) return;
      markCopied();
      pushToast(copy.copied, 'success');
    } catch {
      // fail-open: clipboard API may be restricted in non-secure contexts; notify user to copy manually.
      pushToast(copy.copyFailed, 'error');
    }
  }

  function openUrl() {
    if (!active?.url) return;
    window.open(active.url, '_blank', 'noopener,noreferrer');
  }

  function handlePopupKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && !busy) return;
    if (event.key === 'Escape') event.preventDefault();
    event.stopPropagation();
  }

  const blockedErrors = blocked?.report.issues.filter(issue => issue.severity === 'error') ?? [];
  const onlyMissingMedia = Boolean(
    blocked && !blocked.report.budgetExceeded && blockedErrors.length > 0
    && blockedErrors.every(issue => issue.code === 'unconfirmed_placeholder'),
  );

  return (
    <>
      <LazyStyle id="interactive-share" css={interactiveShareCss} />
      <Modal
        open
        size="md"
        title={copy.title}
        confirmLoading={busy}
        labels={{ close: copy.close }}
        footer={null}
        className="otv-ig-share-modal"
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !busy) onClose();
        }}
      >
        <div
          className="otv-ig-share-body"
          data-testid="interactive-share-modal"
          onKeyDown={handlePopupKeyDown}
        >
              {loading ? (
                <p className="otv-ig-share-hint">{copy.loading}</p>
              ) : !signedIn ? (
                <div className="otv-ig-share-signin" data-testid="interactive-share-signin">
                  <h3>{copy.signInTitle}</h3>
                  <Button
                    variant="primary"
                    size="sm"
                    icon={<RiLoginBoxLine size={14} />}
                    disabled={!canSignIn}
                    title={canSignIn ? undefined : copy.signInUnavailable}
                    data-testid="interactive-share-signin-btn"
                    onClick={() => void loginOpenDesign({ hookId: 'sidebar_signin' })}
                  >
                    {copy.signInAction}
                  </Button>
                </div>
              ) : (
                <>
                  <div className="otv-ig-share-story-card" data-testid="interactive-share-story-card">
                    <div className="otv-ig-share-thumb">
                      {coverThumb ? <img src={coverThumb} alt="" /> : <RiFilmLine size={18} />}
                    </div>
                    <div className="otv-ig-share-story-info">
                      <p className="otv-ig-share-story-name">{story.title}</p>
                      <p className="otv-ig-share-story-meta">
                        {copy.storyMeta(story.nodes.length, endingCount)}
                      </p>
                    </div>
                    <div className="otv-ig-share-badges">
                      {isPublished && (
                        <span className="otv-ig-share-badge-pill" data-testid="interactive-share-live-badge">
                          <Badge dot variant={isOutdated ? 'warning' : 'success'} />
                          {isOutdated ? copy.outdatedBadge : copy.liveBadge}
                        </span>
                      )}
                      {isStopped && (
                        <span className="otv-ig-share-badge-pill" data-testid="interactive-share-stopped-badge">
                          <Badge dot variant="warning" />
                          {copy.stoppedBadge}
                        </span>
                      )}
                      {active && (
                        <Button
                          size="xs"
                          variant="ghost"
                          icon={<RiRefreshLine size={14} />}
                          aria-label={copy.refreshStats}
                          title={copy.refreshStats}
                          disabled={refreshing || busy}
                          onClick={() => void refreshStatus()}
                        />
                      )}
                    </div>
                  </div>

                  {working === 'publish' ? (
                    <div className="otv-ig-share-stages" role="status" data-testid="interactive-share-progress">
                      {copy.publishingStages.map((label, idx) => {
                        const stageState = idx < publishStage ? 'done' : idx === publishStage ? 'active' : 'pending';
                        return (
                          <div key={label} className="otv-ig-share-stage" data-state={stageState}>
                            {stageState === 'done'
                              ? <RiCheckboxCircleLine size={14} />
                              : <Badge dot variant={stageState === 'active' ? 'success' : 'neutral'} />}
                            <span>{label}</span>
                          </div>
                        );
                      })}
                    </div>
                  ) : isPublished && active.url ? (
                    <div className="otv-ig-share-panel" data-testid="interactive-share-live-panel">
                      <div className="otv-ig-share-url-row">
                        <Input
                          size="default"
                          className="otv-ig-share-url-input"
                          readOnly
                          value={active.url}
                          aria-label={copy.title}
                          data-testid="interactive-share-url"
                          onFocus={event => event.currentTarget.select()}
                        />
                        <Button
                          size="md"
                          variant="primary"
                          icon={copied ? <RiCheckLine size={14} /> : <RiFileCopyLine size={14} />}
                          data-testid="interactive-share-copy"
                          onClick={() => void copyUrl()}
                        >
                          {copied ? copy.copiedBtn : copy.copyLink}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<RiExternalLinkLine size={14} />}
                          aria-label={copy.openLink}
                          title={copy.openLink}
                          data-testid="interactive-share-open"
                          onClick={openUrl}
                        />
                      </div>

                      <div className="otv-ig-share-qr-row">
                        <ShareQrSvg url={active.url} title={copy.qrTitle} />
                        <div className="otv-ig-share-qr-info">
                          <p className="otv-ig-share-qr-title">{copy.qrTitle}</p>
                          {active.stats && (
                            <p className="otv-ig-share-hint" data-testid="interactive-share-stats">
                              {copy.statsLabel(active.stats.plays, active.stats.uniquePlayers)}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {confirmingStop && (
                    <div className="otv-ig-share-confirm" role="alert" data-testid="interactive-share-stop-confirm">
                      <span className="otv-ig-share-hint">{copy.confirmStop}</span>
                      <div className="otv-ig-share-actions-group">
                        <Button size="xs" variant="secondary" disabled={busy} onClick={() => setConfirmingStop(false)}>
                          {copy.cancel}
                        </Button>
                        <Button
                          size="xs"
                          variant="primary"
                          disabled={busy}
                          data-testid="interactive-share-stop-confirm-btn"
                          onClick={() => void confirmStopSharing()}
                        >
                          {copy.confirmStopAction}
                        </Button>
                      </div>
                    </div>
                  )}

                  {blocked && (
                    <div className="otv-ig-share-issues" role="alert" data-testid="interactive-share-blocked">
                      <strong>{studio.resolveIssues}</strong>
                      {blocked.report.budgetExceeded && <p className="otv-ig-share-hint">{studio.budgetExceeded}</p>}
                      {blockedErrors.map(issue => (
                        <div key={issue.id} className="otv-ig-share-issues-item">
                          <span>{issue.message}</span>
                          {issue.nodeId && (
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => {
                                onClose();
                                onFocusIssue(issue.nodeId);
                              }}
                            >
                              {studio.locate}
                            </Button>
                          )}
                        </div>
                      ))}
                      {onlyMissingMedia && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          data-testid="interactive-share-allow-placeholders"
                          onClick={() => void publish(blocked.mode, true)}
                        >
                          {copy.allowPlaceholdersShare}
                        </Button>
                      )}
                    </div>
                  )}

                  <div className="otv-ig-share-actions">
                    {isPublished ? (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<RiStopCircleLine size={14} />}
                          loading={working === 'stop'}
                          disabled={busy}
                          data-testid="interactive-share-stop"
                          onClick={() => setConfirmingStop(prev => !prev)}
                        >
                          {working === 'stop' ? copy.stopping : copy.stopAction}
                        </Button>
                        <Button
                          size="sm"
                          variant={isOutdated ? 'primary' : 'secondary'}
                          icon={<RiShareForwardLine size={14} />}
                          loading={working === 'publish'}
                          disabled={busy}
                          data-testid="interactive-share-update"
                          onClick={() => void publish('publish')}
                        >
                          {working === 'publish' ? copy.updating : copy.updateAction}
                        </Button>
                      </>
                    ) : isStopped ? (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<RiLink size={14} />}
                          disabled={busy}
                          data-testid="interactive-share-new-link"
                          onClick={() => void publish('new_link')}
                        >
                          {copy.newLinkAction}
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          icon={<RiShareForwardLine size={14} />}
                          loading={working === 'publish'}
                          disabled={busy}
                          data-testid="interactive-share-resume"
                          onClick={() => void publish('resume')}
                        >
                          {working === 'publish' ? copy.publishing : copy.resumeAction}
                        </Button>
                      </>
                    ) : (
                      <div className="otv-ig-share-actions-group" style={{ marginLeft: 'auto' }}>
                        <Button
                          size="sm"
                          variant="primary"
                          icon={<RiShareForwardLine size={14} />}
                          loading={working === 'publish'}
                          disabled={busy}
                          data-testid="interactive-share-publish"
                          onClick={() => void publish('publish')}
                        >
                          {working === 'publish' ? copy.publishing : copy.publishAction}
                        </Button>
                      </div>
                    )}
                  </div>
                </>
              )}
              {errorMsg && (
                <p className="otv-ig-share-hint" role="alert" data-testid="interactive-share-error">
                  {errorMsg}
                </p>
              )}
        </div>
      </Modal>
    </>
  );
}

const dialogRow: CSSProperties = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--od-space-8)' };
const dialogStack: CSSProperties = { display: 'grid', gap: 'var(--od-space-12)', alignContent: 'start' };

export function ExportIssuesDialog({ report, zh, onFocus, onRetry, onClose }: {
  report: ValidationReport;
  zh: boolean;
  onFocus: (nodeId?: string) => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const { studio } = getInteractiveStudioCopy(zh);
  const [allow, setAllow] = useState(false);
  const errors = report.issues.filter(issue => issue.severity === 'error');
  const hasPlaceholderIssue = errors.some(issue => issue.code === 'unconfirmed_placeholder');
  const canAllowPlaceholders = !report.budgetExceeded && hasPlaceholderIssue
    && errors.every(issue => issue.code === 'unconfirmed_placeholder');
  return (
    <Modal
      open
      size="lg"
      title={studio.resolveIssues}
      labels={{ close: studio.cancel }}
      footer={null}
      className="otv-ig-export-dialog"
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <div data-testid="interactive-export-blocked" style={dialogStack}>
        {report.budgetExceeded && <p>{studio.budgetExceeded}</p>}
        {report.issues.map(issue => (
          <div key={issue.id}>
            <strong>{issue.message}</strong>
            <p>{issue.fixHint}</p>
            <Button size="sm" variant="outline" onClick={() => onFocus(issue.nodeId)}>{studio.locate}</Button>
          </div>
        ))}
        {canAllowPlaceholders && (
          <Checkbox
            className="otv-ig-checkbox"
            data-testid="interactive-allow-placeholders"
            checked={allow}
            onChange={event => setAllow(event.target.checked)}
          >
            {studio.allowPlaceholders}
          </Checkbox>
        )}
        <div style={dialogRow}>
          {canAllowPlaceholders && <Button disabled={!allow} onClick={onRetry}>{studio.exportAgain}</Button>}
          <Button variant="secondary" onClick={onClose}>{studio.cancel}</Button>
        </div>
      </div>
    </Modal>
  );
}
