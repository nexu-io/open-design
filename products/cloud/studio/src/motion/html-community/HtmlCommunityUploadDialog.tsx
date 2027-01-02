import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { Alert, alertActionClasses } from 'open-design-ui/alert';
import { Button as PromptButton } from 'open-design-ui/button';
import { RiArrowLeftLine, RiArrowRightLine, RiCheckLine, RiCloseLine, RiSparklingFill, RiTimeLine, RiUpload2Line, RiUser3Line } from 'open-design-ui/icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiUrl } from '../../../../shared/api-paths';
import { inferHtmlCategoryFromMetadata, type HtmlCommunityItem } from '../../../../shared/html-community';
import { useI18n, type Translate } from '../../i18n/I18n';
import { startDirectAccountSignIn } from '../directSignIn';
import { HtmlCommunityApiError, htmlCommunityClient, htmlPublicationError } from './htmlCommunityClient';
import {
  formatByteSize,
  normalizePastedHtmlDocument,
  packPreparedBundleForUpload,
  prepareOptimizedUploadBundle,
  type PreparedClientUploadBundle,
} from './htmlDropIngestion';
import { HtmlUploadDropzone, type UploadSourceTab, type WorkspaceProjectOption } from './HtmlUploadDropzone';
import { HtmlUploadMetadataForm, type CoverPreviewTab, type UploadDraftState } from './HtmlUploadMetadataForm';
import {
  ConfettiCannon,
  HtmlPublishingStage,
  HtmlUploadResultPanel,
  type ConfettiBurst,
  type ConfettiMode,
} from './HtmlUploadResultPanel';
import { useHtmlCommunityLayout } from './htmlCommunityLayout';

type UploadStep = 1 | 2 | 3;
type DeployRequestBody = Parameters<typeof htmlCommunityClient.uploadAndDeploy>[0];

function createInitialDraft(item?: HtmlCommunityItem | null): UploadDraftState {
  return {
    title: item?.title || '',
    description: item?.description || '',
    category: item?.category ?? 'web-apps',
    tagsInput: item ? item.tags.join(', ') : '',
    allowRemix: item ? item.allowRemix : true,
    showShareShell: Boolean(item?.showShareShell),
    submitToCommunity: item ? item.visibility === 'public' : true,
    privateRequested: item?.visibility === 'private',
  };
}

function resolveProjectPreviewUrl(targetKind: string, targetId: string): string | null {
  if (!targetId) return null;
  if (targetKind === 'design') return apiUrl(`design/raw/${encodeURIComponent(targetId)}/index.html`);
  if (targetKind === 'game') return apiUrl(`games/${encodeURIComponent(targetId)}/play/`);
  return null;
}

function pastedHtmlError(kind: ReturnType<typeof normalizePastedHtmlDocument>['kind'], t: Translate) {
  if (kind === 'empty') return t('Paste your HTML code before publishing.');
  if (kind === 'invalid') return t('Include at least one valid HTML tag.');
  if (kind === 'jsx_warning') {
    return t('This looks like React/JSX code. Export it as a standalone .html file or .zip bundle to host directly.');
  }
  return null;
}

async function buildDeployRequestBody(params: {
  sourceTab: UploadSourceTab;
  htmlCode: string;
  selectedProjectKey: string;
  selectedFiles: File[];
  preparedBundle: PreparedClientUploadBundle | null;
  draft: UploadDraftState;
  updatingItem?: HtmlCommunityItem | null;
  t: Translate;
}): Promise<{ ok: true; body: DeployRequestBody } | { ok: false; error: string }> {
  const { sourceTab, htmlCode, selectedProjectKey, selectedFiles, preparedBundle, draft, updatingItem, t } = params;
  const publishToCommunity = draft.privateRequested ? false : draft.submitToCommunity;
  const basePayload = {
    ...(updatingItem ? { updateSubmissionId: updatingItem.id } : {}),
    title: draft.title.trim().slice(0, 160) || undefined,
    description: draft.description.trim().slice(0, 2000) || undefined,
    category: draft.category,
    tags: draft.tagsInput.split(/[,\uFF0C]/).map(s => s.trim().slice(0, 48)).filter(Boolean).slice(0, 12),
    allowRemix: draft.allowRemix,
    showShareShell: draft.showShareShell,
    submitToCommunity: publishToCommunity,
    publishToCommunity,
    visibility: (draft.privateRequested ? 'private' : draft.submitToCommunity ? 'public' : 'unlisted') as 'public' | 'unlisted' | 'private',
  };

  if (sourceTab === 'paste') {
    const analysis = normalizePastedHtmlDocument(htmlCode);
    const error = pastedHtmlError(analysis.kind, t);
    if (error) return { ok: false, error };
    return { ok: true, body: { ...basePayload, mode: 'html', htmlContent: analysis.html } };
  }

  if (sourceTab === 'project') {
    const [targetKind, targetId] = selectedProjectKey.split(':');
    if (!targetKind || !targetId) return { ok: false, error: t('Select a project to publish.') };
    return {
      ok: true,
      body: { ...basePayload, mode: 'project', project: { targetKind: targetKind as 'design' | 'game' | 'motion', targetId } },
    };
  }

  if (sourceTab !== 'files' || selectedFiles.length === 0) {
    return { ok: false, error: t('Select an HTML file, folder, or ZIP archive first.') };
  }
  const prepared = preparedBundle;
  if (!prepared?.ok) {
    return {
      ok: false,
      error: prepared?.blockingErrorKey ? t(prepared.blockingErrorKey, prepared.blockingErrorParams) : t('Could not publish HTML package.'),
    };
  }
  const packed = await packPreparedBundleForUpload(prepared);
  return {
    ok: true,
    body: packed.mode === 'files'
      ? { ...basePayload, mode: 'files', files: packed.files }
      : { ...basePayload, mode: 'zip', zipBase64: packed.zipBase64 },
  };
}

export function HtmlCommunityUploadDialog({
  open,
  initialFiles,
  initialHtml,
  initialSourceTab,
  updatingItem,
  onShareAnother,
  onClose,
  onUploaded,
  onOpenProfile,
  onNotify,
}: {
  open: boolean;
  initialFiles?: File[] | null;
  initialHtml?: string | null;
  initialSourceTab?: UploadSourceTab;
  updatingItem?: HtmlCommunityItem | null;
  onShareAnother?: () => void;
  onClose: () => void;
  onUploaded: (result: { item: HtmlCommunityItem; notice: string }) => void;
  onOpenProfile: () => void;
  onNotify?: (message: string, variant?: 'info' | 'error') => void;
}) {
  const layout = useHtmlCommunityLayout();
  const workspace = layout === 'workspace';
  const { t } = useI18n();

  const [step, setStep] = useState<UploadStep>(1);
  const [sourceTab, setSourceTab] = useState<UploadSourceTab>('files');
  const [dragging, setDragging] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [preparedBundle, setPreparedBundle] = useState<PreparedClientUploadBundle | null>(null);
  const [analyzingBundle, setAnalyzingBundle] = useState(false);
  const [htmlCode, setHtmlCode] = useState('');
  const [debouncedHtmlCode, setDebouncedHtmlCode] = useState('');
  const [localHtmlPreview, setLocalHtmlPreview] = useState<string | null>(null);
  const [projects, setProjects] = useState<WorkspaceProjectOption[]>([]);
  const [selectedProjectKey, setSelectedProjectKey] = useState('');
  const [draft, setDraft] = useState<UploadDraftState>(() => createInitialDraft(updatingItem));
  const [coverTab, setCoverTab] = useState<CoverPreviewTab>('desktop');
  const [submitting, setSubmitting] = useState(false);
  const [publishStage, setPublishStage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [needsSignInPrompt, setNeedsSignInPrompt] = useState(false);
  const [result, setResult] = useState<{ item: HtmlCommunityItem; notice: string } | null>(null);
  const [confettiBurst, setConfettiBurst] = useState<ConfettiBurst | null>(null);

  const stageTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const analysisSeqRef = useRef(0);
  const analysisEdits = useRef<Partial<UploadDraftState>>({});
  const manualFieldsRef = useRef<Set<'title' | 'description' | 'category'>>(new Set());
  const lastInferredRef = useRef<{ title: string; description: string }>({ title: '', description: '' });
  const updatingItemRef = useRef(updatingItem);
  updatingItemRef.current = updatingItem;
  const tRef = useRef(t);
  tRef.current = t;

  const canPublish = sourceTab !== 'files' || (!analyzingBundle && preparedBundle?.ok === true);
  const patchDraft = useCallback((patch: Partial<UploadDraftState>) => {
    if (analyzingBundle) Object.assign(analysisEdits.current, patch);
    setDraft(prev => ({ ...prev, ...patch }));
    if (canPublish && !needsSignInPrompt) setError(null);
  }, [analyzingBundle, canPublish, needsSignInPrompt]);

  const patchDraftFromUser = useCallback((patch: Partial<UploadDraftState>) => {
    if (patch.title !== undefined) manualFieldsRef.current.add('title');
    if (patch.description !== undefined) manualFieldsRef.current.add('description');
    if (patch.category !== undefined) manualFieldsRef.current.add('category');
    patchDraft(patch);
  }, [patchDraft]);

  const fireConfetti = useCallback((mode: ConfettiMode) => {
    setConfettiBurst(prev => ({ id: (prev?.id ?? 0) + 1, mode }));
  }, []);

  const clearStageTimers = useCallback(() => {
    for (const timer of stageTimersRef.current) clearTimeout(timer);
    stageTimersRef.current = [];
  }, []);

  const resetSession = useCallback((
    nextItem: HtmlCommunityItem | null | undefined,
    tab: UploadSourceTab = 'files',
    html = '',
    initialStep: UploadStep = 1,
  ) => {
    setStep(initialStep);
    setSourceTab(tab);
    setDragging(false);
    setSelectedFiles([]);
    setPreparedBundle(null);
    setAnalyzingBundle(false);
    setHtmlCode(html);
    setDebouncedHtmlCode(html);
    setLocalHtmlPreview(null);
    analysisEdits.current = {};
    manualFieldsRef.current.clear();
    lastInferredRef.current = { title: '', description: '' };
    setDraft(createInitialDraft(nextItem));
    setCoverTab('desktop');
    setError(null);
    setNeedsSignInPrompt(false);
    setResult(null);
    setConfettiBurst(null);
    setPublishStage(0);
  }, []);

  useEffect(() => clearStageTimers, [clearStageTimers]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedHtmlCode(htmlCode), 160);
    return () => clearTimeout(timer);
  }, [htmlCode]);

  const resetWizard = () => {
    clearStageTimers();
    analysisSeqRef.current += 1;
    onShareAnother?.();
    resetSession(null);
    setSelectedProjectKey('');
  };

  const analyzeAndStageFiles = useCallback(async (
    files: File[],
    options?: { fireMicroConfetti?: boolean; replaceDraftMetadata?: boolean; keepStepOnError?: boolean; isStale?: () => boolean },
  ) => {
    const seq = ++analysisSeqRef.current;
    const isStale = () => seq !== analysisSeqRef.current || Boolean(options?.isStale?.());

    analysisEdits.current = {};
    setLocalHtmlPreview(null);
    setSelectedFiles(files);
    setSourceTab('files');
    setPreparedBundle(null);
    setAnalyzingBundle(true);
    setError(null);

    try {
      const prepared = await prepareOptimizedUploadBundle(files);
      if (isStale()) return;

      setPreparedBundle(prepared);
      if (!prepared.ok) {
        if (!options?.replaceDraftMetadata && !options?.keepStepOnError) setStep(1);
        if (prepared.blockingErrorKey) setError(tRef.current(prepared.blockingErrorKey, prepared.blockingErrorParams));
        return;
      }

      setLocalHtmlPreview(prepared.previewSrcDoc);
      if (!updatingItemRef.current) {
        const nextTitle = prepared.inferredTitle || '';
        const nextDesc = prepared.inferredDescription || '';
        const edits = analysisEdits.current;
        const manual = manualFieldsRef.current;
        const prevInferred = lastInferredRef.current;
        lastInferredRef.current = { title: nextTitle, description: nextDesc };
        setDraft(prev => {
          const canRefreshTitle = options?.replaceDraftMetadata || !prev.title.trim() || prev.title === prevInferred.title;
          const canRefreshDesc = options?.replaceDraftMetadata || !prev.description.trim() || prev.description === prevInferred.description;
          return {
            ...prev,
            title: edits.title !== undefined || manual.has('title')
              ? prev.title
              : (canRefreshTitle ? (nextTitle || prev.title) : prev.title),
            description: edits.description !== undefined || manual.has('description')
              ? prev.description
              : (canRefreshDesc ? nextDesc : prev.description),
            category: edits.category !== undefined || manual.has('category')
              ? prev.category
              : inferHtmlCategoryFromMetadata({ title: nextTitle, description: prepared.inferredDescription }),
            ...edits,
          };
        });
      }
      setStep(2);
      if (options?.fireMicroConfetti) fireConfetti('micro');
    } catch {
      if (!isStale()) setError(tRef.current('Could not publish HTML package.'));
    } finally {
      if (seq === analysisSeqRef.current) setAnalyzingBundle(false);
    }
  }, [fireConfetti]);

  useEffect(() => {
    if (!open) {
      clearStageTimers();
      analysisSeqRef.current += 1;
      setAnalyzingBundle(false);
      return;
    }
    let cancelled = false;
    const trimmedInitialHtml = initialHtml?.trim() ? initialHtml : '';
    const hasInitialFiles = Boolean(initialFiles && initialFiles.length > 0);
    const nextTab: UploadSourceTab = trimmedInitialHtml ? 'paste' : (initialSourceTab ?? 'files');
    resetSession(updatingItem, nextTab, trimmedInitialHtml, workspace && hasInitialFiles ? 2 : 1);

    if (hasInitialFiles && initialFiles) {
      void analyzeAndStageFiles(initialFiles, { keepStepOnError: workspace, isStale: () => cancelled });
    } else if (trimmedInitialHtml) {
      const analysis = normalizePastedHtmlDocument(trimmedInitialHtml);
      setLocalHtmlPreview(analysis.kind === 'jsx_warning' ? null : analysis.html || null);
      if (!updatingItem) {
        setDraft(prev => ({
          ...prev,
          title: analysis.title || '',
          description: analysis.description || '',
          tagsInput: '',
          category: inferHtmlCategoryFromMetadata({ title: analysis.title, description: analysis.description }),
        }));
      }
    }

    void htmlCommunityClient.fetchWorkspaceProjects()
      .then(res => {
        if (cancelled) return;
        setProjects(res.projects);
        const first = res.projects[0];
        if (first) setSelectedProjectKey(prev => prev || `${first.targetKind}:${first.targetId}`);
      })
      .catch(() => {
        if (!cancelled) setProjects([]);
      });

    return () => {
      cancelled = true;
    };
  }, [workspace, analyzeAndStageFiles, clearStageTimers, initialFiles, initialHtml, initialSourceTab, open, resetSession, updatingItem]);

  const totalBytes = useMemo(() => selectedFiles.reduce((sum, f) => sum + f.size, 0), [selectedFiles]);
  const selectedProject = useMemo(
    () => projects.find(p => `${p.targetKind}:${p.targetId}` === selectedProjectKey) ?? null,
    [projects, selectedProjectKey],
  );
  const pastedAnalysis = useMemo(() => normalizePastedHtmlDocument(debouncedHtmlCode), [debouncedHtmlCode]);

  const draftPreview = useMemo(() => {
    if (sourceTab === 'paste') {
      return { srcDoc: pastedAnalysis.kind === 'jsx_warning' ? null : pastedAnalysis.html || null, src: null };
    }
    if (sourceTab === 'project' && selectedProject) {
      return { srcDoc: null, src: resolveProjectPreviewUrl(selectedProject.targetKind, selectedProject.targetId) };
    }
    return { srcDoc: localHtmlPreview, src: null };
  }, [localHtmlPreview, pastedAnalysis, selectedProject, sourceTab]);

  const resultPreview = useMemo(() => {
    if (!result) return { srcDoc: null, src: null };
    const src = result.item.previewUrl || (result.item.deploymentMode !== 'cloud' ? result.item.shareUrl : null) || null;
    if (src) return { srcDoc: null, src };
    return draftPreview.srcDoc ? { srcDoc: draftPreview.srcDoc, src: null } : { srcDoc: null, src: result.item.shareUrl || null };
  }, [draftPreview.srcDoc, result]);

  const sourceSummaryLabel = useMemo(() => {
    if (sourceTab === 'paste') return t('HTML snippet ready');
    if (sourceTab === 'project' && selectedProject) return `${selectedProject.title} (${selectedProject.targetKind})`;
    if (preparedBundle?.ok) {
      return preparedBundle.keptFileCount === 1
        ? `${preparedBundle.entryFile || selectedFiles[0]?.name || 'index.html'} (${formatByteSize(preparedBundle.keptBytes)})`
        : t('{count} file(s) ready ({size})', { count: preparedBundle.keptFileCount, size: formatByteSize(preparedBundle.keptBytes) });
    }
    if (selectedFiles.length === 0) return '';
    return selectedFiles.length === 1
      ? `${selectedFiles[0]!.name} (${formatByteSize(totalBytes)})`
      : t('{count} file(s) ready ({size})', { count: selectedFiles.length, size: formatByteSize(totalBytes) });
  }, [preparedBundle, selectedFiles, selectedProject, sourceTab, t, totalBytes]);

  const handleLoadSampleHtml = (sampleHtml: string) => {
    setHtmlCode(sampleHtml);
    setDebouncedHtmlCode(sampleHtml);
    setLocalHtmlPreview(sampleHtml);
    if (!updatingItem) {
      patchDraft({
        title: 'Interactive Orbit Card',
        description: 'A lightweight interactive HTML widget ready for instant cloud sharing.',
        category: 'web-apps',
      });
    }
    setError(null);
  };

  const handleProceedFromPaste = () => {
    const analysis = normalizePastedHtmlDocument(htmlCode);
    const validationError = pastedHtmlError(analysis.kind, t);
    setError(validationError);
    if (validationError) return;
    setSourceTab('paste');
    setSelectedFiles([]);
    setPreparedBundle(null);
    setDebouncedHtmlCode(htmlCode);
    setLocalHtmlPreview(analysis.html);
    const nextTitle = draft.title.trim() || analysis.title || '';
    const nextDesc = draft.description.trim() || analysis.description || '';
    patchDraft({
      ...(nextTitle ? { title: nextTitle } : {}),
      ...(nextDesc && !draft.description.trim() ? { description: nextDesc } : {}),
      ...(!updatingItem ? { category: inferHtmlCategoryFromMetadata({ title: nextTitle, description: nextDesc }) } : {}),
    });
    setStep(2);
    fireConfetti('micro');
  };

  const handleSelectProject = (project: WorkspaceProjectOption) => {
    setSelectedProjectKey(`${project.targetKind}:${project.targetId}`);
    setSourceTab('project');
    setLocalHtmlPreview(null);
    patchDraft({
      title: project.title,
      category: inferHtmlCategoryFromMetadata({
        scenario: project.targetKind === 'game' ? 'game' : project.targetKind === 'motion' ? 'motion' : undefined,
        title: project.title,
      }),
    });
    setError(null);
    setStep(2);
    fireConfetti('micro');
  };

  const runDeploy = async () => {
    if (submitting || !canPublish) return;
    clearStageTimers();
    setSubmitting(true);
    setPublishStage(0);
    setError(null);
    setNeedsSignInPrompt(false);
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

    try {
      const built = await buildDeployRequestBody({
        sourceTab, htmlCode, selectedProjectKey, selectedFiles, preparedBundle, draft, updatingItem, t,
      });
      if (!built.ok) {
        setError(built.error);
        return;
      }

      const startedAt = performance.now();
      setPublishStage(1);
      stageTimersRef.current.push(
        setTimeout(() => setPublishStage(prev => Math.max(prev, 2)), 260),
        setTimeout(() => setPublishStage(prev => Math.max(prev, 3)), 620),
      );

      const deployed = await htmlCommunityClient.uploadAndDeploy(built.body);
      clearStageTimers();

      const prefersReduced = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
      if (!prefersReduced) {
        const remaining = Math.round(320 - (performance.now() - startedAt));
        if (remaining > 0) {
          await new Promise<void>(resolve => { stageTimersRef.current.push(setTimeout(resolve, remaining)); });
        }
      }
      setPublishStage(4);

      const deployedItem = deployed.item ?? deployed.submission;
      if (!deployedItem) {
        throw new Error(t('Could not publish HTML package.'));
      }
      const notice = deployed.notice ?? '';
      setResult({ item: deployedItem, notice });
      setStep(3);
      setCoverTab('desktop');
      if (deployedItem.moderationStatus !== 'pending') fireConfetti('celebrate');
      onUploaded({ item: deployedItem, notice });
      if (notice && deployedItem.moderationStatus !== 'pending') onNotify?.(t(notice), 'info');
    } catch (err) {
      let message: string;
      if (err instanceof HtmlCommunityApiError && (err.status === 401 || err.code === 'AUTH_REQUIRED' || err.code === 'UNAUTHORIZED')) {
        setNeedsSignInPrompt(true);
        message = t('Sign in to deploy to Cloud.');
      } else if (err instanceof HtmlCommunityApiError && err.code === 'SAFETY_CHECK_FAILED' && err.message) {
        message = err.message;
      } else {
        message = htmlPublicationError(err, t, t('Could not publish HTML package.'));
      }
      setError(message);
    } finally {
      clearStageTimers();
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const nextVersionNum = updatingItem ? (updatingItem.webPublish?.version ?? 1) + 1 : null;
  const pendingReview = step === 3 && result?.item.moderationStatus === 'pending';
  const published = step === 3 && result !== null;
  const dialogTitle = pendingReview
    ? t('Pending review')
    : workspace && published
      ? t('Published successfully')
      : updatingItem ? t('Update Published Version') : t('Share Your Creation');
  const steps: Array<{ id: UploadStep; label: string }> = [
    { id: 1, label: t('Pick work') },
    { id: 2, label: t('Details & Publish') },
    { id: 3, label: pendingReview ? t('Pending review') : t('Share!') },
  ];

  return (
    <Modal
      open={open}
      title={dialogTitle}
      labels={{ close: t('Dismiss') }}
      footer={null}
      className="om-od-modal-shell inset-0! top-0! left-0! translate-none! w-screen! h-dvh! max-w-none! max-h-none! pointer-events-none"
      onOpenChange={next => { if (!next && !submitting) onClose(); }}
    >
      <div className="contents" data-html-layout={layout}>
        {workspace && !submitting && step === 2 && error && (
          <div className="om-html-step2-error-bar pointer-events-auto">
            <Alert
              variant="info"
              role="alert"
              description={error}
              action={needsSignInPrompt ? (
                <Button
                  type="button"
                  size="sm"
                  variant="plain"
                  className={alertActionClasses}
                  onClick={() => void startDirectAccountSignIn('other_hook')}
                >
                  {t('Sign in to Cloud')}
                </Button>
              ) : undefined}
            />
          </div>
        )}
        <div className="om-html-dialog-popup om-html-upload-popup pointer-events-auto" data-step={step} aria-label={dialogTitle}>
          <div className="om-html-upload-top">
            <div className="om-html-upload-header">
              <div className="grid min-w-0 gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="m-0 text-base font-bold text-text-0">
                    {dialogTitle}
                  </h2>
                  {!pendingReview && <span className="om-html-status-pill" data-tone="success">
                    {updatingItem && nextVersionNum ? t('Keeps live link · v{version}', { version: nextVersionNum }) : t('Free cloud hosting')}
                  </span>}
                </div>
                {(pendingReview || !workspace || !published) && (
                  <p className="m-0 text-xs text-text-muted">
                    {pendingReview ? t('Your page will be available after approval.') : updatingItem
                      ? t('Replace the bundle or HTML below without changing your live share URL.')
                      : t('Turn any webpage into a shareable link in seconds')}
                  </p>
                )}
              </div>
              <PromptButton type="button" variant="ghost" aria-label={t('Close')} disabled={submitting} onClick={onClose} icon={<RiCloseLine size={16} />} />
            </div>

            {(!workspace || !published) && (
              <nav className="om-html-upload-steps" aria-label={t('Upload source')}>
                {steps.map((item, idx) => {
                  const state = step > item.id ? 'done' : step === item.id ? 'active' : 'upcoming';
                  const lineFilled = step > item.id || (submitting && item.id === 2);
                  return (
                    <div key={item.id} className="om-html-upload-step-wrap">
                      <div className="om-html-upload-step" data-state={state}>
                        <span className="om-html-upload-step-num" aria-hidden="true">
                          {state === 'done' ? <RiCheckLine size={12} /> : item.id}
                        </span>
                        <span>{item.label}</span>
                      </div>
                      {idx < steps.length - 1 && (
                        <span className="om-html-upload-step-line" aria-hidden="true">
                          <span className="om-html-upload-step-line-fill" data-filled={lineFilled || undefined} />
                        </span>
                      )}
                    </div>
                  );
                })}
              </nav>
            )}
          </div>

          <div className="om-html-upload-body">
            {submitting ? (
              <HtmlPublishingStage title={draft.title} category={draft.category} draftPreview={draftPreview} publishStage={publishStage} />
            ) : pendingReview && result ? (
              <div className="om-html-celebrate-hero" role="status">
                <div className="om-html-celebrate-hero-main">
                  <RiTimeLine size={20} />
                  <strong className="min-w-0 truncate">{result.item.title}</strong>
                </div>
              </div>
            ) : published ? (
              <HtmlUploadResultPanel
                item={result.item} updatingItem={updatingItem} nextVersionNum={nextVersionNum}
                resultPreview={resultPreview} coverTab={coverTab} onSelectCoverTab={setCoverTab} onFireConfetti={fireConfetti}
                onViewProfile={() => { onClose(); onOpenProfile(); }}
              />
            ) : step === 1 ? (
              <HtmlUploadDropzone
                sourceTab={sourceTab}
                onToggleSourceTab={tab => { setError(null); setSourceTab(prev => (prev === tab ? 'files' : tab)); }}
                dragging={dragging} onDraggingChange={setDragging} analyzingBundle={analyzingBundle}
                onFilesSelected={files => void analyzeAndStageFiles(files, { fireMicroConfetti: true })}
                htmlCode={htmlCode} onHtmlCodeChange={code => { setError(null); setHtmlCode(code); }} onLoadSampleHtml={handleLoadSampleHtml}
                pastedAnalysis={pastedAnalysis} title={draft.title} category={draft.category}
                projects={projects} selectedProjectKey={selectedProjectKey} onSelectProject={handleSelectProject} error={error}
              />
            ) : (
              <HtmlUploadMetadataForm
                isFileSource={sourceTab === 'files'} selectedFiles={selectedFiles} sourceSummaryLabel={sourceSummaryLabel}
                draftPreview={draftPreview} coverTab={coverTab} onSelectCoverTab={setCoverTab} draft={draft} onPatchDraft={patchDraftFromUser}
                preparedBundle={preparedBundle} error={error} needsSignInPrompt={needsSignInPrompt}
                analyzingBundle={analyzingBundle}
                onReuploadFiles={files => void analyzeAndStageFiles(files, { replaceDraftMetadata: true })}
                onSwitchSource={() => setStep(1)}
              />
            )}
          </div>

          {!submitting && (published || step === 2 || (step === 1 && (sourceTab === 'paste' || sourceTab === 'mcp'))) && (
            <div className="om-html-upload-footer">
              {!workspace ? (
                <>
                  {step === 3 && result ? (
                    <>
                      <Button type="button" size="sm" variant="ghost" onClick={resetWizard}>
                        <RiUpload2Line size={14} /><span>{t('Share another')}</span>
                      </Button>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button type="button" size="sm" variant="ghost" onClick={() => { onClose(); onOpenProfile(); }}>
                          <RiUser3Line size={14} /><span>{t('View in My Profile')}</span>
                        </Button>
                        <Button type="button" variant="plain" className="om-html-warm-cta" onClick={onClose}>{t('Done')}</Button>
                      </div>
                    </>
                  ) : step === 2 ? (
                    <>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setStep(1)}>
                        <RiArrowLeftLine size={14} /><span>{t('Back')}</span>
                      </Button>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button type="button" variant="plain" className="om-html-warm-cta om-html-warm-cta-shimmer" onClick={() => void runDeploy()}>
                          <RiSparklingFill size={15} />
                          <span>{updatingItem ? t('Publish New Version') : t('Publish & Get Link')}</span>
                        </Button>
                      </div>
                    </>
                  ) : (
                    <>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setSourceTab('files')}>
                        <RiArrowLeftLine size={14} /><span>{t('Back')}</span>
                      </Button>
                      {sourceTab === 'paste' && (
                        <Button type="button" variant="plain" className="om-html-warm-cta" onClick={handleProceedFromPaste}>
                          <span>{t('Continue to Publish')}</span><RiArrowRightLine size={14} />
                        </Button>
                      )}
                    </>
                  )}
                </>
              ) : published ? (
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="lg"
                    variant="secondary"
                    className="gap-1.5 rounded-full text-step-12 font-semibold [--motion-hover:transparent] enabled:hover:border-text-1"
                    onClick={resetWizard}
                  >
                    <RiUpload2Line size={14} /><span>{t('Share another')}</span>
                  </Button>
                  <Button type="button" variant="plain" className="om-html-warm-cta" onClick={onClose}>{t('Done')}</Button>
                </div>
              ) : step === 2 ? (
                <PromptButton
                  type="button"
                  variant="primary"
                  wide
                  icon={<RiSparklingFill />}
                  className="om-html-step2-publish-cta w-full"
                  disabled={!canPublish}
                  onClick={() => void runDeploy()}
                >
                  {updatingItem ? t('Publish New Version') : t('Publish Now')}
                </PromptButton>
              ) : (
                <>
                  {initialSourceTab === 'paste' ? (
                    <span />
                  ) : (
                    <Button type="button" size="sm" variant="ghost" onClick={() => { setError(null); setSourceTab('files'); }}>
                      <RiArrowLeftLine size={14} /><span>{t('Back')}</span>
                    </Button>
                  )}
                  {sourceTab === 'paste' && (
                    <PromptButton
                      type="button"
                      variant="primary"
                      wide
                      onClick={handleProceedFromPaste}
                    >
                      {t('Continue to Publish')}
                      <RiArrowRightLine />
                    </PromptButton>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        <ConfettiCannon burst={confettiBurst} />
      </div>
    </Modal>
  );
}
