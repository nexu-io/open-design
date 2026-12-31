import { useExternalAgentSetupAvailable } from '../utils/cloudFeatures';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n/I18n';
import { copyTextWithMethod } from '../utils/clipboard';
import { assetMediaUrl, type AssetReference } from '../../../shared/asset-library';
import { uploadLibraryAsset } from './assetClient';
import { AssetUploadError } from './assetUploadError';
import { matchingSkillsForQuery, templateSearchBrief, validReferenceLink } from './templateSearch';
import * as tracking from './templateLibraryTracking';
import type { ListContext } from './templateLibraryTracking';
import { copyTextToClipboard } from '../utils/clipboard';
import styles from './TemplateLibraryDialog.module.css';
import { RiArrowRightLine, RiArrowRightUpLine, RiCloseLine, RiFileCopyLine, RiFilmLine, RiFolderOpenLine, RiSearchLine } from 'open-design-ui/icons';

type Mode = 'reference' | 'describe';
type RequestCallbacks = {
  onActivity: () => ListContext;
  showToast: (message: string, kind: 'info' | 'error') => unknown;
};
type SearchRecovery = {
  home?: false;
  query: string; context: ListContext; reason: 'no_results' | 'unsuitable' | 'catalog_empty';
  searchAction?: ReactNode; visible: boolean; expanded: boolean; onExpand: () => void;
  onOpenSkill?: (id: string, trigger: HTMLButtonElement) => void;
};
type HomeReference = { home: true; titleId: string; onClose: () => void };

/** The library prepares a request. Only the user can send it in their own chat. */
export function TemplateSearchRecovery(props: RequestCallbacks & (SearchRecovery | HomeReference)) {
  const { t } = useI18n(), recoveryId = useId();
  const externalAgentSetup = useExternalAgentSetupAvailable();
  const { onActivity, showToast } = props;
  const query = props.home ? '' : props.query;
  const formTitleId = props.home ? props.titleId : `${recoveryId}-form`;
  const entry = props.home ? 'library_home' : undefined;
  const [mode, setMode] = useState<Mode | undefined>(props.home ? 'reference' : undefined);
  const [source, setSource] = useState<'link' | 'local'>('link');
  const [reference, setReference] = useState(''), [referenceNotes, setReferenceNotes] = useState('');
  const [description, setDescription] = useState('');
  const [manual, setManual] = useState<{ query: string; brief: string } | null>(null);
  const [copying, setCopying] = useState(false);
  const [importing, setImporting] = useState(false);
  const [localVideo, setLocalVideo] = useState<(AssetReference & { name: string }) | null>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const busy = useRef(false), shown = useRef<string | undefined>(undefined), skillsShown = useRef<string | undefined>(undefined), section = useRef<HTMLElement>(null);
  const start = useRef<HTMLButtonElement>(null), focusStart = useRef(false);
  const formElement = useRef<HTMLFormElement>(null), focusField = useRef(false);
  const context = props.home ? undefined : props.context;
  const reason = props.home ? undefined : props.reason;
  const onOpenSkill = props.home ? undefined : props.onOpenSkill;
  const expanded = props.home || (props.visible && props.expanded);
  const recommendedSkills = useMemo(
    () => (reason === 'no_results' && query.trim() && onOpenSkill ? matchingSkillsForQuery(query, t, 3) : []),
    [reason, query, onOpenSkill, t],
  );
  useEffect(() => {
    if (!reason || !context || !expanded || !section.current || typeof IntersectionObserver === 'undefined') return;
    const key = context.resultSetId;
    if (!key || shown.current === key) return;
    const observer = new IntersectionObserver(entries => {
      if (document.hidden || !entries.some(entry => entry.isIntersecting && entry.intersectionRatio > 0)) return;
      shown.current = key; tracking.reportRecoveryShown(reason, context); observer.disconnect();
    }, { threshold: 0.01 });
    observer.observe(section.current);
    return () => observer.disconnect();
  }, [expanded, context, reason]);
  useEffect(() => {
    if (!expanded || mode || !context?.resultSetId || recommendedSkills.length === 0) return;
    if (skillsShown.current === context.resultSetId) return;
    skillsShown.current = context.resultSetId;
    tracking.reportZeroResultSkillsShown(recommendedSkills.length, context);
  }, [expanded, mode, context, recommendedSkills.length]);
  useEffect(() => {
    if (focusStart.current && !mode) { focusStart.current = false; start.current?.focus(); }
  }, [mode]);
  useEffect(() => {
    if (!focusField.current) return;
    focusField.current = false;
    const selector = mode === 'reference' ? 'input[type=url]' : 'textarea';
    formElement.current?.querySelector<HTMLElement>(selector)?.focus();
  }, [mode, source]);

  function choose(next: Mode) {
    tracking.reportRecoveryAction(next, onActivity(), entry);
    if (next === 'describe' && !description) setDescription(query);
    focusField.current = true; setMode(next); setManual(null);
  }
  function back() {
    if (props.home) { props.onClose(); return; }
    focusStart.current = true; setMode(undefined); setManual(null);
  }
  function selectSource(next: 'link' | 'local') {
    if (next === source) return;
    tracking.reportRecoveryAction('reference_source_select', onActivity(), entry, next);
    focusField.current = next === 'link';
    setSource(next);
    setManual(null);
  }
  async function importVideo(file: File) {
    const importContext = onActivity();
    setImporting(true);
    setManual(null);
    try {
      const asset = await uploadLibraryAsset(file, { modality: 'video' });
      setLocalVideo({ assetId: asset.id, versionId: asset.currentVersionId, name: file.name });
      tracking.reportReferenceImport('success', importContext, entry);
    } catch (error) {
      const rejection = error instanceof AssetUploadError && error.outcome === 'rejected' ? error : undefined;
      tracking.reportReferenceImport(rejection ? 'failure' : 'unknown', importContext, entry, rejection?.reason);
      const message = rejection?.reason === 'size' ? 'Choose a video up to 500 MB.'
        : rejection ? 'Choose a readable video file.'
          : 'Could not confirm the video import. Check Assets or choose the video again.';
      showToast(t(message), 'error');
    } finally {
      setImporting(false);
    }
  }
  const valid = mode === 'reference'
    ? source === 'local' ? Boolean(localVideo) && !importing : validReferenceLink(reference)
    : Boolean(description.trim());
  async function copy() {
    if (busy.current || !mode || !valid) return;
    const draft = { query, description: mode === 'reference' ? referenceNotes : description };
    let brief: string;
    if (mode === 'reference' && source === 'local') {
      if (!localVideo) return;
      const { assetId, versionId } = localVideo;
      const mediaUrl = new URL(assetMediaUrl(assetId, versionId), window.location.origin).href;
      brief = templateSearchBrief({ ...draft, mode, source, asset: { assetId, versionId }, mediaUrl }, t);
    } else {
      brief = templateSearchBrief(mode === 'describe' ? { ...draft, mode } : { ...draft, mode, source: 'link', reference }, t);
    }
    busy.current = true; setCopying(true);
    const attemptId = tracking.newTrackingId();
    const actionContext = onActivity();
    const sourceKind = mode === 'reference' ? source : 'description';
    tracking.reportRecoveryAction('copy_brief', actionContext, entry, sourceKind);
    try {
      const method = await copyTextWithMethod(brief);
      if (!method) throw new Error('Clipboard copy failed');
      setManual(null);
      tracking.reportSearchHandoff(sourceKind, attemptId, 'clipboard_written', actionContext, entry, method);
      showToast(t('Request copied. Paste the request in your chat and send it.'), 'info');
    } catch {
      setManual({ query, brief });
      tracking.reportSearchHandoff(sourceKind, attemptId, 'manual_fallback', actionContext, entry);
      showToast(t('Copy failed. Select and copy the instruction below.'), 'error');
    } finally { busy.current = false; setCopying(false); }
  }
  const pickerLabel = t(importing ? 'Importing…' : localVideo ? 'Replace video' : 'Choose local video');
  const fileNameId = `${recoveryId}-filename`;
  const form = mode && <form ref={formElement} aria-labelledby={formTitleId} className={styles.recoveryForm} onSubmit={event => { event.preventDefault(); void copy(); }}>
    <div className={styles.recoveryHeading}>
      <div><h3 id={formTitleId} className="om-media-detail-title">{t(mode === 'reference' ? 'Add your reference' : 'Describe your video')}</h3>
        <p className={styles.description}>{t('Copy the request, then paste it into the chat where you use OpenMotion and send it to start.')}</p></div>
      {props.home ? <Button variant="plain" type="button" className={`${styles.iconButton} ${styles.recoveryDismiss}`} onClick={back} aria-label={t('Close')}><RiCloseLine size={20} className="motion-icon" /></Button>
        : <Button size="sm" variant="ghost" type="button" className="om-button h-auto" onClick={back} disabled={copying}>{t('Back')}</Button>}
    </div>
    {mode === 'reference' && <>
      <div className={styles.recoveryActions} role="group" aria-label={t('Reference video')}>
        <Button variant="plain" className="om-button om-filter-pill" type="button" aria-pressed={source === 'link'} disabled={copying} onClick={() => selectSource('link')}>{t('Video link')}</Button>
        <Button variant="plain" className="om-button om-filter-pill" type="button" aria-pressed={source === 'local'} disabled={copying} onClick={() => selectSource('local')}>{t('Local video')}</Button>
      </div>
      {source === 'link' ? <label className="om-label">{t('Reference video')}<Input autoComplete="off" type="url" required maxLength={2000} value={reference} disabled={copying} onChange={event => { setReference(event.target.value); setManual(null); }} placeholder="https://…" /></label>
        : <div className={styles.referenceFile}>
          <input ref={filePicker} type="file" accept="video/*" hidden onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void importVideo(file);
          }} />
          <Button size="sm" variant="ghost" type="button" className="om-button h-auto" disabled={copying || importing}
            aria-label={pickerLabel} aria-describedby={localVideo ? fileNameId : undefined} onClick={() => {
              tracking.reportRecoveryAction('choose_local_video', onActivity(), entry, 'local');
              filePicker.current?.click();
            }}>
            <RiFolderOpenLine size={16} />
            {localVideo ? <>
              <span id={fileNameId} className={styles.referenceFilename} role="status" title={localVideo.name}>{localVideo.name}</span>
              <span className={styles.referenceFileAction}>{pickerLabel}</span>
            </> : pickerLabel}
          </Button>
        </div>}
    </>}
    <label key={mode} className="om-label">{t(mode === 'describe' ? 'What video do you want to make?' : 'What would you like to keep or change? (optional)')}
      <span className={`om-field ${styles.recoveryField}`}>
        <textarea maxLength={1000} required={mode === 'describe'} rows={3}
          value={mode === 'describe' ? description : referenceNotes} disabled={copying} onChange={event => {
            const update = mode === 'describe' ? setDescription : setReferenceNotes;
            update(event.target.value); setManual(null);
          }} />
      </span>
    </label>
    {manual?.query === query && <label className="om-label">{t('Creation instruction')}<span className={`om-field ${styles.recoveryField}`}><textarea readOnly value={manual.brief} rows={5} onFocus={event => event.target.select()} /></span></label>}
    <div className={styles.recoveryFooter}>
      <div className={styles.recoveryPrimary}>
        <Button size="sm" variant="ghost" type="submit" className="om-button h-auto" data-primary disabled={copying || !valid}>{t('Copy request')}<RiFileCopyLine size={16} className="motion-icon" /></Button>
      </div>
      <div className={styles.resourceLinks}>
        <Button variant="plain" type="button" className={`om-text-link ${styles.repositoryLink}`} data-quiet disabled={copying} onClick={() => choose(mode === 'reference' ? 'describe' : 'reference')}>
          {t(mode === 'reference' ? 'Describe your video' : 'Add your reference')}</Button>
        {externalAgentSetup && <a className={`om-text-link ${styles.repositoryLink}`} data-quiet href="/mcp-setup" target="_blank" rel="noopener noreferrer">{t('Connect an Agent')}<RiArrowRightUpLine size={14} className="motion-icon" /></a>}
      </div>
    </div>
  </form>;
  if (props.home) return form;
  if (!props.visible) return null;
  if (!props.expanded) return <div className={styles.recoveryTeaser}><Button size="sm" variant="ghost" className="om-button h-auto" onClick={props.onExpand}>{t('Nothing suitable?')}</Button></div>;
  const title = t(reason === 'no_results' ? 'No templates match the current conditions.' : reason === 'catalog_empty' ? 'No templates available yet.' : 'Nothing suitable?');
  return <section ref={section} className={styles.searchRecovery} data-form={mode ? 'open' : undefined} aria-label={t('Find another starting point')}>
    <div className={styles.recoveryStatus}>
      <span className={styles.recoveryMark} aria-hidden="true"><RiSearchLine size={20} className="motion-icon" /></span>
      <div className={styles.recoveryStatusCopy}>
        <h2 className="om-media-detail-title">{title}</h2>
        <p className="om-muted">{t(reason === 'catalog_empty' ? 'You can still make a video from a reference.' : 'Keep looking, or make the video you had in mind.')}</p>
      </div>
      {props.searchAction && <div className={styles.recoverySearchAction}>{props.searchAction}</div>}
    </div>
    <div className={styles.recoveryBody}>
      {!mode && recommendedSkills.length > 0 && onOpenSkill && (
        <div className={styles.recoverySkills} data-zero-result-skills="">
          <div className={styles.recoverySkillsHeader}>
            <h3 className="om-title">{t('Try a matching Skill')}</h3>
            <p className="om-muted">{t('No template matched yet, but these Skills can build it:')}</p>
          </div>
          <div className={styles.recoverySkillList}>
            {recommendedSkills.map((skill, index) => (
              <Button
                key={skill.id}
                variant="plain"
                type="button"
                className={`om-button ${styles.recoverySkillButton}`}
                onClick={event => {
                  tracking.reportZeroResultSkillClicked(skill, index + 1, onActivity());
                  onOpenSkill(skill.id, event.currentTarget);
                }}
              >
                <span className={styles.recoverySkillCopy}>
                  <strong>{t(skill.title)}</strong>
                  <small>{t(skill.useWhen)}</small>
                </span>
                <RiArrowRightLine size={16} className="motion-icon" />
              </Button>
            ))}
          </div>
        </div>
      )}
      {form || <div className={styles.recoveryIntro}>
        <span aria-hidden="true" className="om-avatar"><RiFilmLine size={18} className="motion-icon" /></span>
        <div>
          <h3 className="om-title">{t('Start with a reference')}</h3>
          <p className="om-muted">{t('Use a video link or local video to create an editable project.')}</p>
        </div>
        <div className={styles.recoveryPrimary}>
          <Button size="sm" variant="ghost" ref={start} className="om-button h-auto" data-primary onClick={() => choose('reference')}>
            {t('Make a video from a reference')}<RiArrowRightLine size={16} className="motion-icon" />
          </Button>
        </div>
      </div>}
    </div>
  </section>;
}

export function TemplateReferenceDialog({ trigger, onClose, ...callbacks }: RequestCallbacks & {
  trigger: HTMLButtonElement; onClose: () => void;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDivElement>(null);
  const [dialogEl, setDialogEl] = useState<HTMLDivElement | null>(null);
  const setDialogRef = useCallback((el: HTMLDivElement | null) => {
    dialog.current = el;
    setDialogEl(el);
  }, []);
  const titleId = useId();
  useEffect(() => {
    if (!dialogEl) return;
    dialogEl.querySelector<HTMLInputElement>('input[type=url]')?.focus({ preventScroll: true });
  }, [dialogEl]);
  useEffect(() => () => {
    const restore = () => {
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    };
    restore();
    queueMicrotask(restore);
  }, [trigger]);
  return (
    <Modal
      open
      title={t('Add your reference')}
      footer={null}
      className="om-od-modal-shell"
      onOpenChange={open => { if (!open) onClose(); }}
    >
      <div className={`${styles.library} contents!`}>
        <div
          ref={setDialogRef}
          className={`${styles.referenceDialog} static! m-0! w-[min(640px,calc(100vw-32px))]!`}
          data-search-recovery=""
        >
          <TemplateSearchRecovery home titleId={titleId} onClose={onClose} {...callbacks} />
        </div>
      </div>
    </Modal>
  );
}
