import { copyTextToClipboard } from '../utils/clipboard';
import { withTemplateAttribution } from '../../../shared/template-prompts';
import { slugField } from './reporting';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';
import { useEffect, useState } from 'react';
import { isEditableTemplate, formatTemplateViews, type GalleryTemplate, type TemplatePage } from '../../../shared/catalog';
import { externalAgentSetupAvailable } from '../utils/cloudFeatures';
import { isKnownCloudGuest } from '../utils/cloudRuntime';
import { hostNames, templatePrompt, type IntegrationHost, type IntegrationInfo } from '../../../shared/integration';
import { useI18n } from '../i18n/I18n';
import { MotionIcon } from './icons';
import { motionApi } from './useWorkspace';
import { useWorkspaceChrome } from './WorkspaceFrame';
import { trackMotion } from './tracking';
import { TemplateUsageBadge } from './TemplateUsageBadge';
import { recordTemplateUsage } from './templateUsageCount';
import { RiApps2Line, RiArrowRightLine, RiArrowRightUpLine, RiEyeLine, RiScissorsLine, RiSearchLine } from 'open-design-ui/icons';

const categories = [
  ['builtin', 'Ready to edit'], ['featured', 'Featured references'], ['ads', 'Product promos'],
  ['motion', 'Motion design'], ['script', 'Talking head'], ['all', 'All templates'],
] as const;

export function HomeTemplates({ onSelect }: { onSelect?: (template: GalleryTemplate) => void }) {
  const { t, locale } = useI18n();
  const { workspace, switchingDisabled, guestMode, startGuestSignIn } = useWorkspaceChrome();
  const [category, setCategory] = useState<string>('builtin');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [attempt, retry] = useState(0);
  const [page, setPage] = useState<TemplatePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [manualCopy, setManualCopy] = useState('');
  const [info, setInfo] = useState<IntegrationInfo | null>(null);
  const [host, setHost] = useState<IntegrationHost>('codex');
  const [preview, setPreview] = useState<GalleryTemplate | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true); setError('');
      const params = new URLSearchParams({ category, query, offset: String(offset), limit: '6', grouped: 'true', covered: 'true' });
      void motionApi<TemplatePage>('/template-catalog?' + params, { signal: controller.signal }).then(next => {
        if (!controller.signal.aborted) setPage(previous => offset && previous ? { ...next, items: [...previous.items, ...next.items] } : next);
      }).catch(err => { if (!controller.signal.aborted) setError((err as Error).message); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, query ? 180 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [category, query, offset, attempt]);
  // Refresh only the catalog; never reload the editor or the current project.
  useEffect(() => {
    if (!page?.catalogVersion) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void motionApi<TemplatePage>('/template-catalog?limit=1', { signal: controller.signal }).then(next => {
        if (controller.signal.aborted) return;
        if (next.catalogVersion !== page.catalogVersion) { setOffset(0); setPage(null); retry(value => value + 1); }
        else setPage(previous => previous && previous.catalogVersion === next.catalogVersion && previous.warning !== next.warning
          ? { ...previous, warning: next.warning } : previous);
      }).catch(() => {});
    }, 5_000);
    return () => { clearInterval(timer); controller.abort(); };
  }, [page?.catalogVersion]);
  useEffect(() => {
    if (onSelect || isKnownCloudGuest() || !externalAgentSetupAvailable()) return;
    const controller = new AbortController();
    void motionApi<IntegrationInfo>('/integration', { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setInfo(data);
    }).catch(() => {});
    return () => controller.abort();
  }, [onSelect]);
  function filter(nextCategory: string, nextQuery = query) {
    setCategory(nextCategory); setQuery(nextQuery); setOffset(0); setPage(null); setLoading(true); setFeedback(''); setManualCopy('');
  }
  async function copy(template: GalleryTemplate) {
    setFeedback(''); setManualCopy('');
    const copyAttemptId = crypto.randomUUID();
    const fields = { page_name: 'home', copy_attempt_id: copyAttemptId, ...slugField('template_id', template.id) } as const;
    void trackMotion('ui_click', { area: 'templates', element: 'copy_template', ...fields });
    try {
      const connection = info ?? await motionApi<IntegrationInfo>('/integration');
      setInfo(connection);
      const prompt = withTemplateAttribution(templatePrompt(connection, host, template, locale), template.id, copyAttemptId, 'editor', locale);
      try {
        if (!(await copyTextToClipboard(prompt))) throw new Error('Clipboard copy failed');
        void trackMotion('template_instruction_copy_result', { host_product: host, template_entry: 'editor', ...fields, copy_status: 'clipboard_written' });
        setFeedback(t('Copied. Send it to {agent} to recreate this template.', { agent: hostNames[host] }));
      } catch {
        void trackMotion('template_instruction_copy_result', { host_product: host, template_entry: 'editor', ...fields, copy_status: 'manual_fallback_shown' });
        setManualCopy(prompt); setFeedback(t('Copy the instruction below and send it to your Agent.'));
      }
    } catch (err) {
      void trackMotion('template_instruction_copy_result', { host_product: host, template_entry: 'editor', ...fields, copy_status: 'failed' });
      setFeedback((err as Error).message);
    }
  }
  function action(template: GalleryTemplate) {
    recordTemplateUsage(template.id);
    if (onSelect) { if (!switchingDisabled) { setPreview(null); onSelect(template); } return; }
    if (isEditableTemplate(template)) {
      if (!switchingDisabled) {
        setPreview(null);
        if (guestMode && startGuestSignIn) {
          startGuestSignIn({ action: 'use_template', templateId: template.id });
        } else {
          void workspace.open('templates', template.id);
        }
      }
    }
    else void copy(template);
  }
  return <section className="motion-home-templates" aria-labelledby="home-template-title">
    <div className="motion-section-heading"><h2 id="home-template-title">{t('Templates')}</h2><RiApps2Line size={20} className="motion-icon" /></div>
    <div className="motion-template-toolbar">
      <div className="motion-template-filters" role="group" aria-label={t('Template categories')}>
        {categories.map(([id, label]) => <Button variant="plain" key={id} aria-pressed={category === id} onClick={() => filter(id)}>{id === 'builtin' && <RiScissorsLine size={14} className="motion-icon" />}{t(label)}</Button>)}
      </div>
      <Input size="default" type="search" className="motion-template-search" prefix={<RiSearchLine size={15} className="motion-icon text-text-muted" />} maxLength={200} value={query} placeholder={t('Search templates…')} aria-label={t('Search templates')} onChange={event => filter(category, event.target.value)} />
    </div>
    {category !== 'builtin' && !onSelect && <label className="motion-template-agent">{t('Copy instruction for')}<select aria-label={t('Agent for template instructions')} value={host} onChange={event => setHost(event.target.value as IntegrationHost)}>{(['codex', 'claude', 'deepseek', 'mcp'] as const).map(id => <option key={id} value={id}>{hostNames[id]}</option>)}</select></label>}
    {feedback && <p className="motion-template-feedback" role="status">{feedback}</p>}
    {manualCopy && <textarea className="motion-manual-copy" aria-label={t('Template instruction')} readOnly value={manualCopy} onFocus={event => event.target.select()} />}
    <div className="motion-template-grid" aria-busy={loading}>
      {page?.items.map(template => <article className="motion-home-template" key={template.id} data-template-id={template.id}>
        <Button variant="plain" className="motion-template-cover" onClick={() => setPreview(template)} aria-label={t('Preview {title}', { title: template.title })}>
          {template.posterUrl && <img src={template.posterUrl} alt={template.title} loading="lazy" />}
          <span className="motion-template-duration">{template.duration != null ? `${template.duration}s` : template.ratio}</span>
          {isEditableTemplate(template) && <span className="motion-editable-badge"><RiScissorsLine size={12} className="motion-icon" />{t('Ready to edit')}</span>}
          <span className="motion-template-preview-hint"><RiEyeLine className="motion-icon" />{t('Preview')}</span>
        </Button>
        <div className="motion-template-info">
          <div className="om-template-card-meta om-motion-template-meta">
            <h3 className="om-template-card-meta-title" title={template.title}>{template.title}</h3>
            <TemplateUsageBadge templateId={template.id} />
          </div>
          <div className="motion-template-footer"><div><a href={template.sourceUrl} target="_blank" rel="noreferrer">{template.authorName || template.author}<RiArrowRightUpLine size={11} className="motion-icon" /></a>{template.social && <small title={`${template.social.platform} · ${template.social.views} · ${template.social.syncedAt}`}>{formatTemplateViews(template.social.views, locale)} {t('views')}</small>}</div>
            <Button variant="plain" className="motion-button" disabled={(Boolean(onSelect) || isEditableTemplate(template)) && switchingDisabled} onClick={() => action(template)}><MotionIcon name={onSelect ? 'plus' : isEditableTemplate(template) ? 'scissors' : 'copy'} size={14} />{t(onSelect ? 'Use template' : isEditableTemplate(template) ? 'Open and edit' : 'Copy to recreate')}</Button>
          </div>
        </div>
      </article>)}
    </div>
    {page?.warning && <p role="status">{t(page.warning)}</p>}
    {loading && <p className="motion-home-empty" role="status">{t('Loading templates…')}</p>}
    {error && <div className="motion-home-empty" role="alert">{t(error)} <Button variant="plain" className="motion-button" onClick={() => retry(value => value + 1)}>{t('Retry')}</Button></div>}
    {!loading && !error && page?.items.length === 0 && <p className="motion-home-empty">{t('No matching templates. Try another name or category.')}</p>}
    {page?.next != null && !error && <Button variant="plain" className="motion-button motion-more-templates" disabled={loading} onClick={() => setOffset(page.next!)}>{t('More templates')}<RiArrowRightLine className="motion-icon" /></Button>}
    {preview && <TemplatePreview template={preview} selecting={Boolean(onSelect)} busy={switchingDisabled} onClose={() => setPreview(null)} onAction={action} feedback={feedback} manualCopy={manualCopy} />}
  </section>;
}

function TemplatePreview({ template, selecting, busy, onClose, onAction, feedback, manualCopy }: { template: GalleryTemplate; selecting: boolean; busy: boolean; onClose: () => void; onAction: (template: GalleryTemplate) => void; feedback: string; manualCopy: string }) {
  const { t } = useI18n();
  const [selected, setSelected] = useState(template);
  const [failed, setFailed] = useState(false);
  return (
    <Modal
      open
      size="lg"
      title={selected.title}
      labels={{ close: t('Close preview') }}
      footer={null}
      onOpenChange={open => { if (!open) onClose(); }}
    >
      <div className="contents" onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation(); }}>
        <div className="motion-template-preview-stage">
          {selected.previewUrl ? <video key={selected.id} controls playsInline preload="metadata" poster={selected.posterUrl} src={selected.previewUrl} onError={() => setFailed(true)} aria-label={selected.title} /> : <img src={selected.posterUrl} alt={selected.title} />}
        </div>
        <div className="motion-template-preview-details">
          {failed && <p role="status">{t('Preview unavailable. You can still use the template instruction.')}</p>}
          {template.variants && <label>{t('Versions')}<select aria-label={t('Template version')} value={selected.id} onChange={event => { setSelected(template.variants!.find(item => item.id === event.target.value)!); setFailed(false); }}>{template.variants.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>}
          <p>{selected.description || selected.subtitle}</p>
          <div className="motion-template-footer"><a href={selected.sourceUrl} target="_blank" rel="noreferrer">{selected.authorName || selected.author}<RiArrowRightUpLine size={13} className="motion-icon" /></a><Button variant="plain" className="motion-button motion-button-primary" disabled={(selecting || isEditableTemplate(selected)) && busy} onClick={() => onAction(selected)}>{t(selecting ? 'Use template' : isEditableTemplate(selected) ? 'Open and edit' : 'Copy to recreate')}</Button></div>
          {feedback && <p role="status">{feedback}</p>}{manualCopy && <textarea className="motion-manual-copy" aria-label={t('Template instruction')} readOnly value={manualCopy} onFocus={event => event.target.select()} />}
        </div>
      </div>
    </Modal>
  );
}
