import { Dialog } from '@base-ui/react/dialog';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiUrl } from '../../../../shared/api-paths';
import { inferHtmlCategoryFromMetadata, type HtmlCommunityItem } from '../../../../shared/html-community';
import { useI18n, type Translate } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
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
    title: draft.title.trim() || undefined,
    description: draft.description.trim() || undefined,
    category: draft.category,
    tags: draft.tagsInput.split(/[,\uFF0C]/).map(s => s.trim()).filter(Boolean),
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

  if (selectedFiles.length === 0) return { ok: false, error: t('Select an HTML file, folder, or ZIP archive first.') };
  const prepared = preparedBundle?.ok ? preparedBundle : await prepareOptimizedUploadBundle(selectedFiles);
  if (!prepared.ok) {
    return {
      ok: false,
      error: prepared.blockingErrorKey ? t(prepared.blockingErrorKey, prepared.blockingErrorParams) : t('Could not publish HTML package.'),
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
  updatingItem?: HtmlCommunityItem | null;
  onShareAnother?: () => void;
  onClose: () => void;
  onUploaded: (result: { item: HtmlCommunityItem; notice: string }) => void;
  onOpenProfile: () => void;
  onNotify?: (message: string, variant?: 'info' | 'error') => void;
}) {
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
  const [submitting, setSubmitting] = useState(false);
  const [publishStage, setPublishStage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [needsSignInPrompt, setNeedsSignInPrompt] = useState(false);
  const [result, setResult] = useState<{ item: HtmlCommunityItem; notice: string } | null>(null);
  const [coverTab, setCoverTab] = useState<CoverPreviewTab>('desktop');
  const [confettiBurst, setConfettiBurst] = useState<ConfettiBurst | null>(null);

  const stageTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const analysisSeqRef = useRef(0);
  const titleEdited = useRef(false);
  const updatingItemRef = useRef(updatingItem);
  updatingItemRef.current = updatingItem;

  const patchDraft = useCallback((patch: Partial<UploadDraftState>) => {
    setDraft(prev => ({ ...prev, ...patch }));
  }, []);

  const fireConfetti = useCallback((mode: ConfettiMode) => {
    setConfettiBurst(prev => ({ id: (prev?.id ?? 0) + 1, mode }));
  }, []);

  const clearStageTimers = useCallback(() => {
    for (const timer of stageTimersRef.current) clearTimeout(timer);
    stageTimersRef.current = [];
  }, []);

  const resetSession = useCallback((nextItem: HtmlCommunityItem | null | undefined, tab: UploadSourceTab = 'files', html = '') => {
    setStep(1);
    setSourceTab(tab);
    setDragging(false);
    setSelectedFiles([]);
    setPreparedBundle(null);
    setAnalyzingBundle(false);
    setHtmlCode(html);
    setDebouncedHtmlCode(html);
    setLocalHtmlPreview(null);
    titleEdited.current = false;
    setDraft(createInitialDraft(nextItem));
    setError(null);
    setNeedsSignInPrompt(false);
    setResult(null);
    setCoverTab('desktop');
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
    options?: { fireMicroConfetti?: boolean; isStale?: () => boolean },
  ) => {
    const seq = ++analysisSeqRef.current;
    const isStale = () => seq !== analysisSeqRef.current || Boolean(options?.isStale?.());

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
        setLocalHtmlPreview(null);
        setStep(1);
        if (prepared.blockingErrorKey) setError(t(prepared.blockingErrorKey, prepared.blockingErrorParams));
        return;
      }

      setLocalHtmlPreview(prepared.previewSrcDoc);
      if (!updatingItemRef.current) {
        const nextTitle = prepared.inferredTitle || '';
        const keepTitle = titleEdited.current;
        setDraft(prev => ({
          ...prev,
          title: keepTitle ? prev.title : nextTitle,
          description: prev.description || prepared.inferredDescription || '',
          category: inferHtmlCategoryFromMetadata({ title: nextTitle, description: prepared.inferredDescription }),
        }));
      }
      setStep(2);
      if (options?.fireMicroConfetti) fireConfetti('micro');
    } finally {
      if (seq === analysisSeqRef.current) setAnalyzingBundle(false);
    }
  }, [fireConfetti, t]);

  useEffect(() => {
    if (!open) {
      clearStageTimers();
      analysisSeqRef.current += 1;
      setAnalyzingBundle(false);
      return;
    }
    let cancelled = false;
    const trimmedInitialHtml = initialHtml?.trim() ? initialHtml : '';
    resetSession(updatingItem, trimmedInitialHtml ? 'paste' : 'files', trimmedInitialHtml);

    if (initialFiles && initialFiles.length > 0) {
      void analyzeAndStageFiles(initialFiles, { isStale: () => cancelled });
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
  }, [analyzeAndStageFiles, clearStageTimers, initialFiles, initialHtml, open, resetSession, updatingItem]);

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
      const notice = deployed.notice ?? '';
      setResult({ item: deployedItem, notice });
      setStep(3);
      setCoverTab('desktop');
      if (deployedItem.moderationStatus !== 'pending') fireConfetti('celebrate');
      onUploaded({ item: deployedItem, notice });
      if (notice && deployedItem.moderationStatus !== 'pending') onNotify?.(t(notice), 'info');
    } catch (err) {
      if (err instanceof HtmlCommunityApiError && (err.status === 401 || err.code === 'AUTH_REQUIRED')) {
        setNeedsSignInPrompt(true);
        setError(t('Sign in to deploy to Cloud.'));
      } else {
        setError(htmlPublicationError(err, t, t('Could not publish HTML package.')));
      }
    } finally {
      clearStageTimers();
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const nextVersionNum = updatingItem ? (updatingItem.webPublish?.version ?? 1) + 1 : null;
  const pendingReview = step === 3 && result?.item.moderationStatus === 'pending';
  const steps: Array<{ id: UploadStep; label: string }> = [
    { id: 1, label: t('Pick work') },
    { id: 2, label: t('Details & Publish') },
    { id: 3, label: pendingReview ? t('Pending review') : t('Share!') },
  ];

  return (
    <Dialog.Root open={open} onOpenChange={next => { if (!next && !submitting) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="om-design-dialog-backdrop om-html-dialog-backdrop" />
        <Dialog.Popup className="om-html-dialog-popup om-html-upload-popup" data-step={step} aria-label={t('Share Your Creation')}>
          <div className="om-html-upload-top">
            <div className="om-html-upload-header">
              <div className="grid min-w-0 gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Dialog.Title className="m-0 text-base font-bold text-text-0">
                    {pendingReview ? t('Pending review') : updatingItem ? t('Update Published Version') : t('Share Your Creation')}
                  </Dialog.Title>
                  {!pendingReview && <span className="om-html-status-pill" data-tone="success">
                    {updatingItem && nextVersionNum ? t('Keeps live link · v{version}', { version: nextVersionNum }) : t('Free cloud hosting')}
                  </span>}
                </div>
                <Dialog.Description className="m-0 text-xs text-text-muted">
                  {pendingReview ? t('Your page will be available after approval.') : updatingItem
                    ? t('Replace the bundle or HTML below without changing your live share URL.')
                    : t('Turn any webpage into a shareable link in seconds')}
                </Dialog.Description>
              </div>
              <IconButton type="button" variant="ghost" aria-label={t('Close')} disabled={submitting} onClick={onClose} icon={<RemixIcon name="close-line" size={16} />} />
            </div>

            <nav className="om-html-upload-steps" aria-label={t('Upload source')}>
              {steps.map((item, idx) => {
                const state = step > item.id ? 'done' : step === item.id ? 'active' : 'upcoming';
                const lineFilled = step > item.id || (submitting && item.id === 2);
                return (
                  <div key={item.id} className="om-html-upload-step-wrap">
                    <div className="om-html-upload-step" data-state={state}>
                      <span className="om-html-upload-step-num" aria-hidden="true">
                        {state === 'done' ? <RemixIcon name="check-line" size={12} /> : item.id}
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
          </div>

          <div className="om-html-upload-body">
            {submitting ? (
              <HtmlPublishingStage title={draft.title} category={draft.category} draftPreview={draftPreview} publishStage={publishStage} />
            ) : pendingReview && result ? (
              <div className="om-html-celebrate-hero" role="status">
                <div className="om-html-celebrate-hero-main">
                  <RemixIcon name="time-line" size={20} />
                  <strong className="min-w-0 truncate">{result.item.title}</strong>
                </div>
              </div>
            ) : step === 3 && result ? (
              <HtmlUploadResultPanel
                item={result.item} updatingItem={updatingItem} nextVersionNum={nextVersionNum}
                resultPreview={resultPreview} coverTab={coverTab} onSelectCoverTab={setCoverTab} onFireConfetti={fireConfetti}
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
                isFileSource={sourceTab === 'files'} preparedBundle={preparedBundle} sourceSummaryLabel={sourceSummaryLabel}
                draftPreview={draftPreview} draft={draft}
                onPatchDraft={patch => {
                  if (patch.title !== undefined) titleEdited.current = true;
                  patchDraft(patch);
                }} error={error}
                needsSignInPrompt={needsSignInPrompt} onSwitchSource={() => setStep(1)}
              />
            )}
          </div>

          {!submitting && ((step === 3 && Boolean(result)) || step === 2 || (step === 1 && (sourceTab === 'paste' || sourceTab === 'mcp'))) && (
            <div className="om-html-upload-footer">
              {step === 3 && result ? (
                <>
                  <Button type="button" size="sm" variant="ghost" onClick={resetWizard}>
                    <RemixIcon name="upload-2-line" size={14} /><span>{t('Share another')}</span>
                  </Button>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" size="sm" variant="ghost" onClick={() => { onClose(); onOpenProfile(); }}>
                      <RemixIcon name="user-3-line" size={14} /><span>{t('View in My Profile')}</span>
                    </Button>
                    <Button type="button" variant="plain" className="om-html-warm-cta" onClick={onClose}>{t('Done')}</Button>
                  </div>
                </>
              ) : step === 2 ? (
                <>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setStep(1)}>
                    <RemixIcon name="arrow-left-line" size={14} /><span>{t('Back')}</span>
                  </Button>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="plain" className="om-html-warm-cta om-html-warm-cta-shimmer" onClick={() => void runDeploy()}>
                      <RemixIcon name="sparkling-fill" size={15} />
                      <span>{updatingItem ? t('Publish New Version') : t('Publish & Get Link')}</span>
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <Button type="button" size="sm" variant="ghost" onClick={() => { setError(null); setSourceTab('files'); }}>
                    <RemixIcon name="arrow-left-line" size={14} /><span>{t('Back')}</span>
                  </Button>
                  {sourceTab === 'paste' && (
                    <Button type="button" variant="plain" className="om-html-warm-cta" onClick={handleProceedFromPaste}>
                      <span>{t('Continue to Publish')}</span><RemixIcon name="arrow-right-line" size={14} />
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
        </Dialog.Popup>
        <ConfettiCannon burst={confettiBurst} />
      </Dialog.Portal>
    </Dialog.Root>
  );
}
