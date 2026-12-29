import { MediaThumbnail } from '@/components/common/MediaThumbnail';
import { InlineVideo } from '@/components/common/InlineVideo';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import AlertTriangle from 'open-design-ui/icons/alert-line';
import ArrowRight from 'open-design-ui/icons/arrow-right-line';
import Check from 'open-design-ui/icons/check-line';
import Copy from 'open-design-ui/icons/file-copy-line';
import Download from 'open-design-ui/icons/download-line';
import Film from 'open-design-ui/icons/film-line';
import ImageGenerate from 'open-design-ui/icons/image-ai-line';
import Loader2 from 'open-design-ui/icons/loader-4-line';
import Play from 'open-design-ui/icons/play-line';
import RefreshCw from 'open-design-ui/icons/refresh-line';
import Sparkles from 'open-design-ui/icons/sparkling-2-line';
import Square from 'open-design-ui/icons/stop-fill';
import VideoGenerate from 'open-design-ui/icons/video-on-ai-line';
import Volume2 from 'open-design-ui/icons/volume-up-line';
import Wand2 from 'open-design-ui/icons/magic-line';
import { Alert } from 'open-design-ui/alert';
import { Button } from 'open-design-ui/button';
import type { AdaptWorkflowResult } from '@shared/remake-types';
import type { AdaptProductionSettings, CanvasDocument, CanvasNode, WorkflowJob } from '@shared/types';
import { audioModeLocked, configureProduction, editedPortraitRisk, readProduction, directVideoLocked, supportsDirectVideo } from '@shared/adapt-production';
import { episodeLimitWarning, planShotTiming } from '@shared/adapt-timing';
import { sanitizeUserErrorMessage } from '@shared/media-limit';
import { api, ApiError } from '../../api/client';
import { checkFrameChoice, frameReason, frameSnapshot, type FrameChoice, type QueuedFrame } from './frame-actions';
import { ProductionAccountError, productionScope } from './production-scope';
import { remakeApi, remakeErrorMessage } from '../../api/remake';
import { ElapsedTime, sourceClock } from './ElapsedTime';
import { currentObservation, directVideoNotice, reviewNotice, revisionFromIssue, seekFilm, supportsRevision } from './film-review';
import { useI18n } from '../../store/useI18n';
import { useAppStore } from '../../store/useAppStore';
import { formatQuoteError, isContentSafetyError } from '../../utils/errorDisplay';
import { videoOrders } from '../../i18n/video-orders';
import { videoRecoveryNotice } from '../../store/videoRecovery';
import { ProductionSettings, useProductionModels } from './ProductionSettings';
import { isNodeDone, nodePrimaryAssetUrl, ShotOrderChoice, shotRecoveries, switchedOrderError, switchedShotOrder, type ShotRecovery } from './ShotOrderChoice';

interface AdaptProductionStageProps {
  analysisId?: string;
  workflow: AdaptWorkflowResult;
  liveCast?: boolean;
  onSettings: (next: AdaptProductionSettings) => void;
  copiedBrief: boolean;
  onOpenCanvas: () => void;
  onOpenStoryboard: () => void;
  onOpenDraft?: () => void;
  onCopyBrief: () => void;
  /** Back to the source's breakdown page to start another adaptation; this one stays as it is. */
  onAdaptAgain?: () => void;
}

const issueKind = { picture: '画面', motion: '动作', sound: '声音', story: '剧情' };

const isNodeContentSafety = (text: string) => isContentSafetyError(text) || /safety|风控|违规/i.test(text);

function needsRevision(node?: CanvasNode) {
  return node?.data.status === 'error' && isNodeContentSafety(node.data.errorMessage || '');
}

function humanizeNodeError(raw?: string, errorCode?: string): string {
  const quote = formatQuoteError(raw ?? '', useAppStore.getState().locale, errorCode);
  if (quote) return quote;
  if (!raw) return '这一镜生成未成功，可直接点下方按钮重试。';
  const sanitized = sanitizeUserErrorMessage(raw, true);
  if (sanitized && sanitized !== raw) return sanitized;
  const lower = raw.toLowerCase();
  if (lower.includes('video submission and charge unknown') || raw.includes('视频提交和扣费状态未知')) {
    return '视频提交和扣费状态未知，已暂停后续拍摄。请先核对工作区订单，避免重复下单。';
  }
  if (lower.includes('still pending confirmation') || raw.includes('视频订单待确认')) {
    return '视频订单待确认。请先查询原订单，避免重复下单。';
  }
  if (lower.includes('video download failed after generation')) {
    return '视频已生成，下载未完成。请打开「无限画布」→「任务队列」→「取回原视频」。重新生成可能再次扣费。';
  }
  if (lower.includes('membership entitlement is temporarily unavailable')) return '会员权益服务暂时不可用，未能提交图片。请稍后重试失败项。';
  if (raw.includes('模型与声音设置')) return raw;
  if (lower.includes('unknown or unavailable model')) return '当前模型已不可用。请打开「模型与声音设置」更换模型，再继续生成。';
  if (/tier_model_not_entitled|tier_limit_exceeded|plan does not include|套餐不含/.test(lower)) {
    return '当前套餐不含该模型。已完成的素材会保留，请在「模型与声音设置」更换模型后继续。';
  }
  if (lower.includes('server_busy')) return '生成服务正忙。请稍后再试，已完成的素材会保留。';
  if (lower.includes('provider_error')) return '模型服务未返回素材。可以稍后重试，或在「模型与声音设置」更换模型。';
  if (raw.includes('上游节点未完成')) return '正在等待前面的素材完成。';
  if (isNodeContentSafety(lower)) {
    return '这一镜未通过平台内容审核。请先调整场面或台词，再拍摄。';
  }
  if (/502|503|504|timeout|aborted|network|fetch failed|econnreset/i.test(lower)) {
    return '上游模型暂时超时或网络波动，直接重试这一镜即可（已完成镜头不会重扣费）。';
  }
  if (/429|rate.?limit|quota|concurrency|排队/i.test(lower)) {
    return '当前生成队列较忙，稍等几秒点重试即可继续。';
  }
  if (/audio|tts|voice/i.test(lower)) {
    return '这一镜配音生成失败，可单独重试配音或留空台词。';
  }
  return `生成失败：${raw.slice(0, 90)}`;
}

function submissionError(err: unknown) {
  if (err instanceof ProductionAccountError) return err.message;
  const switched = switchedOrderError(err);
  if (switched) return switched;
  if (err instanceof ApiError && (err.body as { code?: string } | null)?.code === 'account_changed') {
    void useAppStore.getState().refreshAccount(true);
    return '提交时未能确认账号和工作区，本次未提交。请核对当前账号后再试。';
  }
  return humanizeNodeError(err instanceof Error ? err.message : undefined);
}

export function AdaptProductionStage({
  analysisId, workflow, liveCast = false,
  onSettings,
  copiedBrief,
  onOpenCanvas,
  onOpenStoryboard,
  onOpenDraft,
  onCopyBrief,
  onAdaptAgain,
}: AdaptProductionStageProps) {
  const catalog = useProductionModels();
  const { remake: { studio: t }, videoRecovery } = useI18n();
  const pushToast = useAppStore((s) => s.pushToast);
  const displayedAccount = useAppStore(s => s.accountStatus);
  const resolveScope = async () => {
    const current = () => useAppStore.getState().accountStatus;
    const scope = await productionScope(displayedAccount, current, async () => {
      const store = useAppStore.getState();
      if (!store.bootstrapped) await store.bootstrap();
      return store.refreshAccount(false, { skipModels: true });
    });
    if (!mountedRef.current) throw new Error('页面已关闭。');
    return scope;
  };

  const [canvas, setCanvas] = useState<CanvasDocument | null>(null);
  const [runningMode, setRunningMode] = useState<'idle' | 'preview' | 'full' | 'retry' | 'stitch'>('idle');
  const [serverRunning, setServerRunning] = useState(false);
  const [batchId, setBatchId] = useState<string>();
  const [frameQueue, setFrameQueue] = useState<QueuedFrame[]>([]);
  const [frameEdits, setFrameEdits] = useState<Record<string, string>>({});
  const [jobStarted, setJobStarted] = useState<number>();
  const [recoveries, setRecoveries] = useState<ShotRecovery[]>([]);
  const [videoJobs, setVideoJobs] = useState<WorkflowJob[]>([]);
  const recovery = recoveries[0];
  const [retrieving, setRetrieving] = useState(false);
  const [nodeProgress, setNodeProgress] = useState<string>();
  const [reviewing, setReviewing] = useState<'frames' | 'film'>();
  const player = useRef<HTMLVideoElement>(null);
  const [busyNodeId, setBusyNodeId] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [stageError, setStageError] = useState<string | null>(null);
  const [pendingRevision, setRevision] = useState<{
    number: number; note: string; generating?: boolean; filmAssetId?: string;
    proposal?: { summary: string; action: string; prompt: string }; error?: string;
  }>();
  const mountedRef = useRef(true);
  const onSettingsRef = useRef(onSettings);
  onSettingsRef.current = onSettings;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshCanvas = useCallback(async () => {
    try {
      const [next, jobs] = await Promise.all([
        api.getCanvas(workflow.projectId, workflow.canvasId),
        api.listJobs(workflow.projectId).catch(() => []),
      ]);
      const activeJobs = jobs.filter(
        (j) =>
          j.projectId === workflow.projectId &&
          (!j.canvasId || j.canvasId === workflow.canvasId) &&
          (j.status === 'running' || j.status === 'queued'),
      );
      const hasActiveJob = activeJobs.length > 0;
      if (mountedRef.current) {
        const starts = activeJobs.map(job => Date.parse(job.startedAt)).filter(Number.isFinite);
        setJobStarted(starts.length ? Math.min(...starts) : undefined);
        setCanvas(next);
        setVideoJobs(jobs);
        setServerRunning(hasActiveJob);
        setBatchId(activeJobs.find(j => j.kind === 'workflow')?.id);
        const nodeJobs = activeJobs.filter(j => j.kind === 'node' && j.nodeId);
        const detail = nodeJobs.find(j =>
          /^(视频已生成，正在(?:重新)?下载|会员权益服务暂时不可用，正在重试|正在核对上一段)/.test(j.message ?? '')) ??
          nodeJobs.find(j => /^云端(?:排队|生成|处理)中（已等待/.test(j.message ?? ''));
        const progressNode = detail && next.nodes.find(n => n.id === detail.nodeId);
        setNodeProgress(progressNode ? progressNode.data.label + ' · ' + detail?.message : undefined);
        const reviewingFilm = activeJobs.some(j => /正在(?:审片|核对成片|回看成片)/.test(j.message ?? ''));
        const reviewingFrames = activeJobs.some(j => j.kind === 'workflow' && j.message?.startsWith('正在核对相邻首帧'));
        setReviewing(reviewingFilm ? 'film' : reviewingFrames ? 'frames' : undefined);
      }
      return { canvas: next, hasActiveJob };
    } catch {
      return null;
    }
  }, [workflow.projectId, workflow.canvasId]);

  useEffect(() => {
    setCanvas(null);
    setStageError(null);
    setRunningMode('idle');
    setServerRunning(false);
    setNodeProgress(undefined);
    setRecoveries([]);
    setBatchId(undefined);
    setFrameQueue([]);
    setFrameEdits({});
    setReviewing(undefined);
    setBusyNodeId(null);
    void refreshCanvas().then((res) => {
      if (mountedRef.current && res?.canvas) onSettingsRef.current(readProduction(res.canvas.nodes));
    });
  }, [workflow.projectId, workflow.canvasId, refreshCanvas]);

  const hasRunningNode = useMemo(
    () => (canvas?.nodes ?? []).some((n) => n.data.status === 'running'),
    [canvas],
  );
  const isGenerating = runningMode !== 'idle' || busyNodeId !== null || serverRunning || hasRunningNode;
  const busy = isGenerating || savingSettings || retrieving || frameQueue.length > 0;

  // Keep unresolved cloud orders reachable from the studio after a cancelled
  // wait or an interrupted download. Never recover an old or superseded take.
  useEffect(() => {
    let current = true;
    setRecoveries([]);
    if (!canvas || isGenerating) return;
    const candidates = canvas.nodes.filter(n => n.type === 'video' && n.data.lastJobId &&
      (n.data.status === 'error' || n.data.status === 'idle' || n.data.status === 'waiting'));
    if (!candidates.length) return;
    void api.getProject(workflow.projectId).then(({ project }) => {
      if (!current) return;
      setRecoveries(shotRecoveries(project, workflow.canvasId, candidates, videoJobs));
    }).catch(() => {});
    return () => { current = false; };
  }, [canvas, videoJobs, isGenerating, workflow.projectId, workflow.canvasId]);

  const retrieveOriginal = async (original: ShotRecovery) => {
    if (busy) return;
    setRetrieving(true);
    setStageError(null);
    try {
      await resolveScope();
      const result = await api.recoverVideoOrder(workflow.projectId, original.id);
      await refreshCanvas();
      const notice = videoRecoveryNotice(videoRecovery, result, original);
      if (notice) {
        if (mountedRef.current) pushToast(notice, 'warning');
        return;
      }
      const copy = videoOrders[useAppStore.getState().locale];
      if (result.status === 'failed' || result.status === 'cancelled') {
        if (mountedRef.current) setStageError(copy.failed);
        return;
      }
      if (result.status !== 'saved') {
        if (mountedRef.current) pushToast(copy.processing, 'info');
        return;
      }
      if (mountedRef.current) pushToast(copy.recovered, 'success');
    } catch (error) {
      if (mountedRef.current) setStageError(error instanceof ApiError && error.status === 403
        ? '请切回提交原订单的账号和工作区再取回视频。' : submissionError(error));
    } finally {
      if (mountedRef.current) setRetrieving(false);
    }
  };

  useEffect(() => {
    if (!isGenerating) return;
    const timer = window.setInterval(() => {
      void refreshCanvas();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [isGenerating, refreshCanvas]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, CanvasNode>();
    for (const node of canvas?.nodes ?? []) map.set(node.id, node);
    return map;
  }, [canvas]);

  const settings = readProduction(canvas?.nodes ?? []);
  const direct = Boolean(settings.directVideo);
  const portraitRisk = editedPortraitRisk(settings.videoModel, liveCast, direct);
  const autoRisk = portraitRisk && settings.videoModelMode === 'auto';
  const denied = canvas?.nodes.filter(n => n.type === 'video' && n.data.status === 'error' &&
    n.data.errorCode === 'tier_limit_exceeded').map(n => n.data.model).filter((id): id is string => !!id);
  const activeModelDenied = Boolean(settings.videoModel && denied?.includes(settings.videoModel));
  const canSwitchSource = Boolean(canvas && !directVideoLocked(canvas.nodes));
  const directAvailable = supportsDirectVideo(catalog.videoModel.find(m => m.id === settings.videoModel));
  const prepNodes = useMemo(
    () => direct ? [] :
      (canvas?.nodes ?? []).filter(
        (n) => n.id.startsWith('adapt-char-') || n.id.startsWith('adapt-scene-'),
      ),
    [canvas, direct],
  );
  const shotCards = useMemo(
    () =>
      workflow.shots.map((shot, idx) => {
        const num = idx + 1;
        const imgNode = direct ? undefined : nodeMap.get(`adapt-shot-${num}-img`);
        const vidNode = nodeMap.get(`adapt-shot-${num}-vid`);
        const ttsNode = nodeMap.get(`adapt-shot-${num}-tts`);
        const review = vidNode?.data.adaptFrameReview;
        const paused = review?.status === 'hold' && vidNode?.data.status === 'error' && isNodeDone(imgNode);
        const held = paused && review.frameId === imgNode?.data.outputAssets?.[0]?.id;
        return { num, shot, imgNode, vidNode, ttsNode, held, redrawn: paused && !held };
      }),
    [workflow.shots, nodeMap, direct],
  );
  const canRevise = (num: number) => {
    const card = shotCards[num - 1];
    const script = nodeMap.get('adapt-script')?.data.scriptShots?.find(s => s.index === num && s.videoNodeId === card?.vidNode?.id);
    const frame = card?.imgNode?.data;
    const image = frame?.outputAssets?.[0];
    const hasFrame = script?.imageNodeId === card?.imgNode?.id && frame?.status === 'completed' &&
      !frame.stale && image?.kind === 'image' && !image.sourceProjectId;
    return Boolean(analysisId && workflow.runId && canvas && card && !card.held && !card.redrawn &&
      script && (script.dialogue ?? '').trim() === card.shot.dialogue.trim() &&
      supportsRevision(num, direct, card.vidNode?.data, canvas.edges, hasFrame));
  };
  const failedPrep = prepNodes.find(n => n.data.status === 'error');
  const pendingCheck = shotCards.find(c => c.held || c.redrawn);
  const blockedShot = shotCards.find(c => needsRevision(c.vidNode) || needsRevision(c.imgNode) || needsRevision(c.ttsNode));
  const editorNode = nodeMap.get('adapt-editor');
  const { videoModel: activeVideoModel, imageModel: activeImageModel, burnSubtitles: activeBurnSubtitles } = settings;
  const changeSettings = async (next: AdaptProductionSettings) => {
    if (busy || !canvas) return;
    setSavingSettings(true);
    try {
      const latest = await api.getCanvas(workflow.projectId, workflow.canvasId);
      configureProduction(latest, workflow, next, catalog.videoModel.find(m => m.id === next.videoModel));
      const saved = await api.saveCanvas(workflow.projectId, latest);
      if (mountedRef.current) {
        setStageError(null);
        setCanvas(saved);
        onSettings(next);
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '保存设置失败，请重试。', 'error');
      await refreshCanvas();
    } finally {
      if (mountedRef.current) setSavingSettings(false);
    }
  };

  const stats = useMemo(() => {
    const charNodes = prepNodes.filter((n) => n.id.startsWith('adapt-char-'));
    const sceneNodes = prepNodes.filter((n) => n.id.startsWith('adapt-scene-'));
    const charTotal = charNodes.length;
    const charDone = charNodes.filter(isNodeDone).length;
    const sceneTotal = sceneNodes.length;
    const sceneDone = sceneNodes.filter(isNodeDone).length;
    const prepTotal = prepNodes.length;
    const prepDone = prepNodes.filter(isNodeDone).length;
    const imgTotal = direct ? 0 : shotCards.length;
    const imgDone = shotCards.filter((s) => isNodeDone(s.imgNode)).length;
    const vidTotal = shotCards.length;
    const vidDone = shotCards.filter((s) => isNodeDone(s.vidNode)).length;
    const ttsNodes = shotCards.map((s) => s.ttsNode).filter((n): n is CanvasNode => Boolean(n));
    const ttsTotal = ttsNodes.length;
    const ttsDone = ttsNodes.filter(isNodeDone).length;
    const charRunning = charNodes.filter((n) => n.data.status === 'running').length;
    const sceneRunning = sceneNodes.filter((n) => n.data.status === 'running').length;
    const runningImgNums = shotCards.filter((s) => s.imgNode?.data.status === 'running').map((s) => s.num);
    const runningVidNums = shotCards.filter((s) => s.vidNode?.data.status === 'running').map((s) => s.num);
    const runningTtsNums = shotCards.filter((s) => s.ttsNode?.data.status === 'running').map((s) => s.num);
    const editorRunning = editorNode?.data.status === 'running';
    const editorDone = isNodeDone(editorNode) && !editorNode?.data.stale &&
      vidDone === vidTotal && ttsDone === ttsTotal;

    const failedNodes = [
      ...prepNodes.filter((n) => n.data.status === 'error'),
      ...shotCards.flatMap((s) =>
        [s.imgNode, s.vidNode, s.ttsNode].filter((n): n is CanvasNode => n?.data.status === 'error'),
      ),
      ...(editorNode?.data.status === 'error' && !(direct && editorNode.data.errorMessage?.includes('上游节点未完成')) ? [editorNode] : []),
    ];
    const failedShotNums = Array.from(
      new Set(
        shotCards
          .filter(
            (s) =>
              s.imgNode?.data.status === 'error' ||
              s.vidNode?.data.status === 'error' ||
              s.ttsNode?.data.status === 'error',
          )
          .map((s) => s.num),
      ),
    );
    const allUnits = prepTotal + imgTotal + vidTotal + ttsTotal + (editorNode ? 1 : 0);
    const doneUnits = prepDone + imgDone + vidDone + ttsDone + (editorDone ? 1 : 0);
    const percent = allUnits > 0 ? Math.round((doneUnits / allUnits) * 100) : 0;

    return {
      charTotal,
      charDone,
      charRunning,
      sceneTotal,
      sceneDone,
      sceneRunning,
      prepTotal,
      prepDone,
      imgTotal,
      imgDone,
      runningImgNums,
      vidTotal,
      vidDone,
      runningVidNums,
      ttsTotal,
      ttsDone,
      runningTtsNums,
      editorRunning,
      editorDone,
      failedNodes,
      failedShotNums,
      allUnits,
      doneUnits,
      percent,
    };
  }, [prepNodes, shotCards, editorNode, direct]);

  const finalVideoUrl = nodePrimaryAssetUrl(workflow.projectId, editorNode);
  const canStitchOnly = stats.vidDone > 0 && !stats.editorDone && !busy;
  const film = stats.editorDone ? currentObservation(editorNode?.data, editorNode?.data.adaptFilmReview) : undefined;
  const revision = !pendingRevision?.filmAssetId || pendingRevision.filmAssetId === film?.assetId
    ? pendingRevision : undefined;

  const collectPendingNodeIds = (limitShots?: number): string[] => {
    const ids: string[] = [];
    const targetShots = typeof limitShots === 'number' ? shotCards.slice(0, limitShots) : shotCards;
    const neededPrepIds = new Set<string>();

    if (typeof limitShots === 'number') {
      const charIndexById = new Map(workflow.characters.map((c, idx) => [c.id, `adapt-char-${idx + 1}`]));
      const sceneIndexById = new Map(workflow.scenes.map((s, idx) => [s.id, `adapt-scene-${idx + 1}`]));
      for (const item of targetShots) {
        const sceneNodeId = sceneIndexById.get(item.shot.sceneId);
        if (sceneNodeId) neededPrepIds.add(sceneNodeId);
        for (const cid of item.shot.characterIds) {
          const charNodeId = charIndexById.get(cid);
          if (charNodeId) neededPrepIds.add(charNodeId);
        }
      }
    }

    for (const node of prepNodes) {
      if (typeof limitShots === 'number' && !neededPrepIds.has(node.id)) continue;
      if (!isNodeDone(node)) ids.push(node.id);
    }
    for (const item of targetShots) {
      if (item.imgNode && !isNodeDone(item.imgNode)) ids.push(item.imgNode.id);
      if (item.vidNode && !isNodeDone(item.vidNode)) ids.push(item.vidNode.id);
      if (item.ttsNode && !isNodeDone(item.ttsNode)) ids.push(item.ttsNode.id);
    }
    if (typeof limitShots !== 'number' && editorNode && !stats.editorDone) {
      ids.push(editorNode.id);
    }
    return ids;
  };

  const runBatch = async (mode: 'preview' | 'full' | 'retry', nodeIds: string[]) => {
    if (nodeIds.length === 0) {
      setStageError(null);
      return;
    }
    if (nodeIds.some(id => nodeMap.get(id)?.type === 'video')) {
      if (autoRisk) return setStageError(t.editedPortraitAuto);
      if (activeModelDenied) return setStageError('当前工作区套餐不含此视频模型。请先在「模型与声音设置」更换模型后继续，已完成的素材会保留。');
    }
    setStageError(null);
    setRunningMode(mode);
    try {
      if (!canvas?.revision) throw new Error('请等待画布加载完成。');
      const accountScope = await resolveScope();
      const res = await api.runWorkflow(workflow.projectId, workflow.canvasId, { nodeIds }, canvas.revision, accountScope);
      if (mountedRef.current && res.canvas) setCanvas(res.canvas);
      await refreshCanvas();
    } catch (err) {
      const state = await refreshCanvas();
      const stillRunning = Boolean(
        state?.hasActiveJob || state?.canvas.nodes.some((n) => n.data.status === 'running'),
      );
      if (mountedRef.current && !stillRunning) {
        setStageError(submissionError(err));
      }
    } finally {
      if (mountedRef.current) {
        setRunningMode('idle');
        setCancelling(false);
      }
    }
  };

  const showBlockedShot = () => {
    if (!blockedShot) return;
    if (canRevise(blockedShot.num) && needsRevision(blockedShot.vidNode)) {
      setRevision(prev => prev?.number === blockedShot.num ? prev : { number: blockedShot.num, note: '' });
    }
    document.getElementById('adapt-shot-card-' + blockedShot.num)?.scrollIntoView({ block: 'center' });
  };

  const proposeShot = async () => {
    if (!revision || revision.generating || !analysisId || !workflow.runId) return;
    const { number, note } = revision;
    const pending = { ...revision, generating: true };
    setRevision(pending);
    try {
      const proposal = await remakeApi.reviseAdaptShot({
        analysisId, runId: workflow.runId, index: number, note: note.trim() || undefined,
      });
      if (mountedRef.current) setRevision(prev => prev === pending ? { ...revision, proposal } : prev);
    } catch (err) {
      if (mountedRef.current) setRevision(prev => prev === pending
        ? { ...revision, error: remakeErrorMessage(err, '导演暂时无法调整这一镜。', t.linkErrors) } : prev);
    }
  };

  const handleRunFull = async () => {
    if (busy) return;
    const state = await refreshCanvas();
    if (state?.hasActiveJob || state?.canvas.nodes.some((n) => n.data.status === 'running')) return;
    const latest = state?.canvas ?? canvas;
    if (!latest) return;
    if (blockedShot) return showBlockedShot();
    const ids = collectPendingNodeIds();
    if (ids.length === 0 && editorNode) {
      await handleStitchOnly();
      return;
    }
    await runBatch('full', ids);
  };

  const handleRunPreview = async () => {
    if (busy) return;
    const state = await refreshCanvas();
    if (state?.hasActiveJob || state?.canvas.nodes.some((n) => n.data.status === 'running')) return;
    if (blockedShot && blockedShot.num <= 2) return showBlockedShot();
    const ids = collectPendingNodeIds(Math.min(2, shotCards.length));
    if (ids.length === 0) return;
    await runBatch('preview', ids);
  };

  const handleRetryAllFailed = async () => {
    if (busy) return;
    if (blockedShot) return showBlockedShot();
    const failedIds = stats.failedNodes.map((n) => n.id);
    if (failedIds.length === 0) return;
    await runBatch('retry', failedIds);
  };

  const handleStitchOnly = async () => {
    if (!editorNode) return;
    setStageError(null);
    setRunningMode('stitch');
    try {
      if (!canvas?.revision) throw new Error('请等待画布加载完成。');
      const accountScope = await resolveScope();
      const res = await api.runNode(workflow.projectId, workflow.canvasId, editorNode.id, undefined, canvas.revision, accountScope);
      if (mountedRef.current && res.canvas) setCanvas(res.canvas);
      else await refreshCanvas();
    } catch (err) {
      if (mountedRef.current) {
        setStageError(submissionError(err));
      }
    } finally {
      if (mountedRef.current) setRunningMode('idle');
    }
  };

  const handleRunSingleNode = async (
    nodeId: string, overrides?: Record<string, unknown>, verified?: { scope: string; revision: string }, confirmedVideoOrderId?: string,
  ) => {
    if (autoRisk && nodeMap.get(nodeId)?.type === 'video' && !overrides?.model) return setStageError(t.editedPortraitAuto);
    setStageError(null);
    setBusyNodeId(nodeId);
    try {
      const retake = shotCards.find(card => card.vidNode?.id === nodeId);
      const model = catalog.videoModel.find(m => m.id === overrides?.model);
      if (retake && model) {
        const durationSec = planShotTiming(retake.shot, model).durationSec;
        const total = shotCards.reduce((sum, card) => sum + (card === retake ? durationSec :
          card.vidNode?.data.outputAssets?.[0]?.durationSec ?? card.vidNode?.data.durationSec ?? card.shot.durationSec), 0);
        const warning = episodeLimitWarning(total);
        if (warning) throw new Error(warning);
        overrides = { ...overrides, durationSec };
      }
      if (!canvas?.revision) throw new Error('请等待画布加载完成。');
      const accountScope = verified?.scope ?? await resolveScope();
      let expectedRevision = verified?.revision ?? canvas.revision;
      if (retake && canRevise(retake.num) && typeof overrides?.prompt === 'string') {
        // A proposal is ephemeral until accepted. Make the approved direction
        // the source of subsequent retakes, preserving the existing take history.
        const edited = structuredClone(canvas);
        const target = edited.nodes.find(n => n.id === nodeId);
        if (!target) throw new Error('镜头已变更，请刷新后检查。');
        target.data.prompt = overrides.prompt;
        const approved = revision?.proposal;
        if (approved?.prompt === overrides.prompt && revision?.number === retake.num) {
          target.data.adaptDirection = { summary: approved.summary, action: approved.action };
        }
        const saved = await api.saveCanvas(workflow.projectId, edited);
        if (!saved.revision) throw new Error('未能确认修改的版本，请刷新后检查。');
        expectedRevision = saved.revision;
        if (mountedRef.current) setCanvas(saved);
      }
      const res = await api.runNode(workflow.projectId, workflow.canvasId, nodeId, overrides, expectedRevision, accountScope, undefined, undefined, confirmedVideoOrderId);
      if (mountedRef.current && res.canvas) setCanvas(res.canvas);
      else await refreshCanvas();
    } catch (err) {
      if (mountedRef.current) {
        setStageError(submissionError(err));
      }
      await refreshCanvas();
    } finally {
      if (mountedRef.current) setBusyNodeId(null);
    }
  };

  const runFrame = (number: number, choice: FrameChoice, source: CanvasDocument, correction?: string, scope?: string) => {
    const image = source.nodes.find(n => n.id === 'adapt-shot-' + number + '-img');
    const video = source.nodes.find(n => n.id === 'adapt-shot-' + number + '-vid');
    if (!image || !video || !source.revision) return;
    const model = readProduction(source.nodes).imageModel;
    void handleRunSingleNode(choice === 'redraw' ? image.id : video.id, choice === 'redraw' ? {
      ...(model ? { model } : {}),
      prompt: [image.data.prompt, correction && '本次首帧调整（以此为准）：' + correction].filter(Boolean).join('\n'),
    } : undefined, scope ? { scope, revision: source.revision } : undefined);
  };

  const chooseFrame = (number: number, choice: FrameChoice, correction?: string) => {
    if (!canvas || cancelling) return;
    if (!busy) return runFrame(number, choice, canvas, correction);
    const scope = displayedAccount?.accountScope;
    const snapshot = frameSnapshot(canvas, number);
    if (!scope || !batchId || !snapshot) return;
    setFrameQueue(prev => prev.some(item => item.number === number) ? prev :
      [...prev, { number, choice, correction, batchId, snapshot, scope }]);
  };

  // Only this open production page owns the queue. Never run a second writer
  // against the batch's revision, or replay a submission after a lost response.
  const dispatchFrame = useEffectEvent(async (entry: QueuedFrame, signal: AbortSignal) => {
    try {
      const scope = await resolveScope();
      if (signal.aborted) return;
      const [latest, jobs] = await Promise.all([
        api.getCanvas(workflow.projectId, workflow.canvasId), api.listJobs(workflow.projectId),
      ]);
      if (signal.aborted) return;
      const reason = checkFrameChoice(entry, latest, jobs, scope);
      setCanvas(latest);
      setFrameQueue(prev => prev.filter(item => item !== entry));
      if (reason) {
        pushToast('第 ' + entry.number + ' 镜未提交。' + reason, 'warning');
        return;
      }
      runFrame(entry.number, entry.choice, latest, entry.correction, scope);
    } catch (error) {
      if (signal.aborted) return;
      setFrameQueue([]);
      setStageError(error instanceof ProductionAccountError ? error.message : '无法核对当前任务，已取消排队。请检查后重试。');
    }
  });
  const nextFrame = frameQueue[0];
  useEffect(() => {
    if (!nextFrame || isGenerating || cancelling || savingSettings) return;
    const controller = new AbortController();
    void dispatchFrame(nextFrame, controller.signal);
    return () => controller.abort();
  }, [nextFrame, isGenerating, cancelling, savingSettings, workflow.projectId, workflow.canvasId]);

  const handleCancelActive = async () => {
    setFrameQueue([]);
    if (!isGenerating) return;
    setCancelling(true);
    try {
      const jobs = await api.listJobs(workflow.projectId);
      const activeJobs = jobs.filter(
        (j) =>
          j.projectId === workflow.projectId &&
          (!j.canvasId || j.canvasId === workflow.canvasId) &&
          (j.status === 'running' || j.status === 'queued'),
      );
      await Promise.all(activeJobs.map((j) => api.cancelJob(j.id, workflow.projectId).catch(() => undefined)));
    } finally {
      await refreshCanvas();
      if (mountedRef.current) setCancelling(false);
    }
  };

  const formatNums = (nums: number[]) => (nums.length ? `（第 ${nums.map((n) => `#${n}`).join('、')} 镜）` : '');

  const activeStepSummary = (() => {
    if (recovery?.errorCode && !isGenerating) return videoRecovery.check(recovery.taskId);
    if (retrieving) return '正在核对原订单并取回已完成的视频…';
    if (recovery?.pending && !isGenerating) return recovery.label + ' 已提交，结果待确认。请先查询原订单，避免重复下单。';
    if (recovery && !isGenerating) return recovery.label + ' 已在云端生成，可取回原视频，无需重新下单。';
    if (nextFrame && !isGenerating) return '正在核对第 ' + nextFrame.number + ' 镜的排队请求…';
    if (reviewing === 'film' && isGenerating) return '正在回看成片，核对画面、动作、声音和剧情…';
    if (reviewing === 'frames' && isGenerating && !stats.runningVidNums.length) return '正在核对同场相邻镜头的首帧，检查人物、动作和道具是否连贯…';
    if (!isGenerating && pendingCheck) {
      return pendingCheck.held
        ? '第 ' + pendingCheck.num + ' 镜可能不连贯，已暂缓生成这段视频。请查看首帧后决定是否重画。'
        : '第 ' + pendingCheck.num + ' 镜已重画。继续拍摄会先复核新首帧。';
    }
    if (runningMode === 'stitch' || stats.editorRunning) {
      return stats.ttsTotal > 0 ? '正在配音并剪辑压制最终成片…' : activeBurnSubtitles ? '正在合成最终成片并烧录中文字幕…' : '正在剪辑压制最终成片…';
    }
    if (isGenerating && nodeProgress) return nodeProgress;
    if (runningMode === 'preview' && direct) return '正在按剧本试拍前两镜…';
    if (runningMode === 'preview') {
      if (stats.sceneRunning > 0) return `试拍前 2 镜：正在统一场景光影底图 (${stats.sceneDone}/${stats.sceneTotal})…`;
      if (stats.runningImgNums.length > 0) return `试拍前 2 镜：正在绘制首帧画面${formatNums(stats.runningImgNums)}…`;
      if (stats.runningVidNums.length > 0) return `试拍前 2 镜：正在生成动态视频${formatNums(stats.runningVidNums)}…`;
      return '正在试拍前 2 镜（统一场景光影 → 首帧 → 动态视频）…';
    }
    if (runningMode === 'retry') return '正在只重拍失败镜头，已完成素材全部保留…';
    if (runningMode === 'full' || isGenerating) {
      if (stats.charRunning > 0 || stats.charDone < stats.charTotal) {
        return `正在补齐角色定妆 (${stats.charDone}/${stats.charTotal})…`;
      }
      if (stats.sceneRunning > 0 || (stats.sceneTotal > 0 && stats.sceneDone < stats.sceneTotal && stats.imgDone === 0)) {
        return `正在统一 ${stats.sceneTotal} 个场景光影底图 (${stats.sceneDone}/${stats.sceneTotal})，马上开始画分镜…`;
      }
      if (stats.runningImgNums.length > 0 || (!stats.runningVidNums.length && stats.imgDone < stats.imgTotal)) {
        return `正在绘制分镜首帧 (${stats.imgDone}/${stats.imgTotal})${formatNums(stats.runningImgNums)}…`;
      }
      if (stats.runningVidNums.length > 0 || stats.vidDone < stats.vidTotal) {
        return `正在生成动态视频 (${stats.vidDone}/${stats.vidTotal})${formatNums(stats.runningVidNums)}…`;
      }
      if (stats.runningTtsNums.length > 0) {
        return `正在生成角色配音 (${stats.ttsDone}/${stats.ttsTotal})${formatNums(stats.runningTtsNums)}…`;
      }
      return stats.ttsTotal > 0 ? '正在配音并合成最终成片…' : activeBurnSubtitles ? '正在合成最终成片与硬字幕…' : '正在合成最终成片…';
    }
    if (failedPrep) return failedPrep.data.label + '未完成。' + humanizeNodeError(failedPrep.data.errorMessage, failedPrep.data.errorCode);
    const failedShot = stats.failedNodes.find(n => !n.data.errorMessage?.includes('上游节点未完成'));
    if (failedShot) return humanizeNodeError(failedShot.data.errorMessage, failedShot.data.errorCode);
    if (finalVideoUrl && stats.editorDone) return '完整改编短片已成片，可直接播放下载，或点右上角进画布精修。';
    if (stats.vidTotal && stats.vidDone === stats.vidTotal && stats.ttsDone === stats.ttsTotal) return '镜头已齐，合成时会使用每一镜的最新版本。';
    if (stats.vidDone > 0) return `已完成 ${stats.vidDone}/${stats.vidTotal} 镜视频，可继续拍完剩余镜头或直接合成预览。`;
    if (direct) return directVideoNotice;
    return `角色与剧本已同步就绪（共 ${workflow.shots.length} 镜），在这里直接一键开拍出片，无需研究底层节点。`;
  })();

  const scenePreparing =
    stats.sceneRunning > 0 ||
    (isGenerating && stats.charDone >= stats.charTotal && stats.sceneTotal > 0 && stats.sceneDone < stats.sceneTotal && stats.runningImgNums.length === 0);
  const charActive = stats.charRunning > 0 || (isGenerating && stats.charDone < stats.charTotal);
  const imgActive = !charActive && (scenePreparing || stats.runningImgNums.length > 0);
  const vidActive = stats.runningVidNums.length > 0;
  const finishActive = stats.runningTtsNums.length > 0 || stats.editorRunning || runningMode === 'stitch';

  const phases: Array<{ label: string; value: string; detail?: string; done: boolean; active: boolean }> = [
    {
      label: '角色定妆',
      value: `${stats.charDone}/${stats.charTotal}`,
      detail: charActive ? '正在生成未锁定角色定妆…' : undefined,
      done: stats.charDone >= stats.charTotal && stats.charTotal > 0,
      active: charActive,
    },
    {
      label: '分镜首帧画面',
      value: `${stats.imgDone}/${stats.imgTotal}`,
      detail: scenePreparing
        ? `正在统一场景光影底图 (${stats.sceneDone}/${stats.sceneTotal})…`
        : stats.runningImgNums.length > 0
          ? `正在画第 ${stats.runningImgNums.map((n) => `#${n}`).join('、')} 镜…`
          : stats.sceneTotal > 0 && stats.sceneDone < stats.sceneTotal && stats.imgDone === 0
            ? `开拍时自动统一 ${stats.sceneTotal} 个场景光影`
            : undefined,
      done: stats.imgDone >= stats.imgTotal && stats.imgTotal > 0 && stats.sceneDone >= stats.sceneTotal,
      active: imgActive,
    },
    {
      label: '动态视频镜头',
      value: `${stats.vidDone}/${stats.vidTotal}`,
      detail: stats.runningVidNums.length > 0
        ? `正在拍第 ${stats.runningVidNums.map((n) => `#${n}`).join('、')} 镜…`
        : undefined,
      done: stats.vidDone >= stats.vidTotal && stats.vidTotal > 0,
      active: vidActive,
    },
    {
      label: stats.ttsTotal > 0 ? '配音与成片合成' : activeBurnSubtitles ? '硬字幕与成片合成' : '成片合成',
      value: stats.editorDone
        ? '已成片'
        : stats.editorRunning || runningMode === 'stitch'
          ? '合成中…'
          : stats.ttsTotal > 0
            ? `配音 ${stats.ttsDone}/${stats.ttsTotal}`
            : '待合成',
      detail: stats.runningTtsNums.length > 0
        ? `正在配第 ${stats.runningTtsNums.map((n) => `#${n}`).join('、')} 镜台词…`
        : stats.editorRunning || runningMode === 'stitch'
          ? '正在压制最终 MP4…'
          : undefined,
      done: stats.editorDone,
      active: finishActive,
    },
  ];

  return (
    <div className="adp-prod" data-testid="adapt-production-stage">
      <section className="adp-block">
        <div className="adp-lead">
          <span className="adp-kicker">
            开拍成片 · {workflow.shots.length} 镜 ·{' '}
            {stats.editorDone ? '成片已完成' : `进度 ${stats.percent}% · ${stats.vidDone}/${stats.vidTotal} 镜视频`}
          </span>
          <h1 className="adp-lead-title">《{workflow.adaptedTitle}》</h1>
          <p className="adp-lead-text" role="status">
            {activeStepSummary}
          </p>
          {!busy && settings.autoFilmReview && <p className="adp-note">{reviewNotice(settings)}</p>}
        </div>

        <div className="adp-prod-toolbar">
          <div className="adp-row">
            {retrieving ? (
              <Button type="button" size="lg" disabled loading>正在核对原订单</Button>
            ) : !busy && recovery ? (
              <Button type="button" variant="primary" size="lg" onClick={() => retrieveOriginal(recovery)}
                data-testid="adapt-recover-video" icon={<Download size={14} aria-hidden="true" />}>
                {recovery.pending ? '查询原订单' : '取回原视频'}
              </Button>
            ) : !busy ? (
              <>
                <Button
                  type="button"
                  variant="primary"
                  size="lg"
                  icon={<Sparkles size={14} aria-hidden="true" />}
                  onClick={pendingCheck?.held
                    ? () => document.getElementById('adapt-shot-card-' + pendingCheck.num)?.scrollIntoView({ block: 'center' })
                    : handleRunFull}
                  data-testid="adapt-run-full-btn"
                >
                  {pendingCheck?.held ? '查看待确认的首帧' : blockedShot ? '查看需调整的镜头' : stats.editorDone
                    ? '重新合成完整成片'
                    : stats.vidDone === stats.vidTotal && stats.ttsDone === stats.ttsTotal
                      ? '合成完整成片'
                      : stats.vidDone > 0
                      ? '继续拍完剩余镜头并合片'
                      : '一键生成完整短片'}
                </Button>
                {stats.vidDone < Math.min(2, shotCards.length) && shotCards.length > 2 && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    icon={<Play size={13} aria-hidden="true" />}
                    onClick={handleRunPreview}
                    data-testid="adapt-run-preview-btn"
                  >
                    先试拍前 2 镜看效果
                  </Button>
                )}
                {canStitchOnly && stats.vidDone < stats.vidTotal && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    icon={<Film size={13} aria-hidden="true" />}
                    onClick={handleStitchOnly}
                  >
                    把已拍好的 {stats.vidDone} 镜先合成预览
                  </Button>
                )}
              </>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="lg"
                icon={<Square size={14} aria-hidden="true" />}
                loading={cancelling}
                disabled={cancelling}
                onClick={handleCancelActive}
              >
                {cancelling ? '正在停止…' : '停止生成'}
              </Button>
            )}
          </div>

          <div className="adp-row">
            {canvas && <ProductionSettings stage="prod" liveCast={liveCast}
              sceneDurations={workflow.shots.some(s => s.lines) ? workflow.shots.map(s => s.requestedDurationSec ?? s.durationSec) : undefined}
              onOpenDraft={onOpenDraft} sourceLocked={!canSwitchSource} list={catalog} value={settings} busy={busy} excluded={denied}
              locked={audioModeLocked(canvas.nodes)} onChange={next => void changeSettings(next)} />}
            <Button type="button" variant="ghost" size="md" onClick={onOpenStoryboard}>
              分镜表
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="md"
              icon={
                copiedBrief ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />
              }
              onClick={onCopyBrief}
            >
              {copiedBrief ? '已复制指令' : '复制 Agent 指令'}
            </Button>
            {onAdaptAgain && (
              <Button
                type="button"
                variant="ghost"
                size="md"
                onClick={onAdaptAgain}
                data-testid="adapt-again-btn"
              >
                用这部原片再改一版
              </Button>
            )}
            <Button type="button" variant="ghost" size="md" onClick={onOpenCanvas}>
              在无限画布中打开（高级模式）
              <ArrowRight size={13} aria-hidden="true" />
            </Button>
          </div>
        </div>

        <ol className="adp-prod-phases">
          {(direct ? phases.slice(2) : phases).map((phase, idx) => (
            <li key={phase.label} className="adp-prod-phase" data-done={phase.done} data-active={phase.active}>
              <span className="adp-prod-phase-label">
                <span className="adp-formula-num">{String(idx + 1).padStart(2, '0')}</span>
                {phase.label}
              </span>
              <span className="adp-prod-phase-val">
                {phase.value}
                {phase.active ? (
                  <Loader2 size={14} className="adp-spin" aria-hidden="true" />
                ) : (
                  phase.done && <Check size={14} aria-hidden="true" />
                )}
              </span>
              {phase.detail && <span className="adp-note">{phase.detail}</span>}
            </li>
          ))}
        </ol>

        {busy && (
          <div className="adp-prod-progress-wrap">
            <div className="adp-prod-progress-meta">
              <span className="adp-prod-progress-live">
                <Loader2 size={12} className="adp-spin" aria-hidden="true" />
                {activeStepSummary}
              </span>
              <span className="adp-note">
                {isGenerating && <>已用时<ElapsedTime since={jobStarted} /> · </>}总进度 {stats.percent}%（{stats.doneUnits}/{stats.allUnits}）
              </span>
            </div>
            <div
              className="adp-prod-progress-track"
              role="progressbar"
              aria-label="出片进度"
              aria-valuenow={stats.percent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="adp-prod-progress-fill" style={{ width: `${Math.max(4, stats.percent)}%` }} />
            </div>
          </div>
        )}

        {portraitRisk && !stageError && <Alert variant="neutral" description={autoRisk ? t.editedPortraitAuto : t.editedPortraitFixed} />}
        {stageError && !(pendingCheck && stageError.includes('首帧待确认')) && (
          <Alert variant="error" description={stageError} />
        )}

        {stats.failedNodes.length > 0 && !pendingCheck && !busy && !recovery && (
          <div className="adp-prod-error-bar">
            <div className="adp-prod-error-text">
              <AlertTriangle size={14} aria-hidden="true" />
              <span>
                {failedPrep
                  ? '先补齐角色或场景素材，再继续生成。未开拍的镜头会保留。'
                  : stats.failedShotNums.length > 0
                  ? `第 ${stats.failedShotNums.map((n) => `#${n}`).join('、')} 镜生成未成功，已完成镜头已保留，不会重复扣费。`
                  : `有 ${stats.failedNodes.length} 项素材生成未成功，可直接一键重试。`}
              </span>
            </div>
            {failedPrep && canSwitchSource && directAvailable && (
              <Button type="button" variant="secondary" size="sm" data-testid="adapt-switch-direct"
                onClick={() => void changeSettings({ ...settings, directVideo: true })}>
                切换为文生视频
              </Button>
            )}
            {failedPrep && (
              <Button type="button" variant="secondary" size="sm"
                data-testid="adapt-retry-prep" onClick={() => void handleRunSingleNode(failedPrep.id)}>
                只重试这张
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={<RefreshCw size={12} aria-hidden="true" />}
              onClick={handleRetryAllFailed}
            >
              {blockedShot ? '查看第 ' + blockedShot.num + ' 镜' : '一键重试失败项'}
            </Button>
          </div>
        )}
      </section>

      {finalVideoUrl && (
        <section className="adp-block">
          <video ref={player} className="adp-prod-final-video" src={finalVideoUrl} controls playsInline />
          <div className="adp-prod-final-bar">
            <div className="adp-prod-final-text">
              <span className="adp-prod-final-title">《{workflow.adaptedTitle}》{stats.editorDone ? '完整成片已就绪' : editorNode?.data.stale ? '上次合成' : '合成预览'}</span>
              <span className="adp-note">
                {stats.editorDone ? '可下载成片，也可单独重拍后再合成。' : editorNode?.data.stale ? '已更换镜头，合成后可查看新版本。' : '当前为预览，补齐镜头并重新合成后再下载完整成片。'}
              </span>
            </div>
            <div className="adp-row">
              <Button type="button" variant="ghost" size="md" onClick={onOpenCanvas}>
                去画布精修 / 续拍第 2 集
              </Button>
              <a
                className="adp-download-link"
                href={finalVideoUrl}
                download={`${workflow.adaptedTitle || 'adapted-short-drama'}.mp4`}
              >
                <Download size={13} aria-hidden="true" />
                {stats.editorDone ? '下载完整 MP4' : '下载预览 MP4'}
              </a>
            </div>
          </div>
          {stats.editorDone && !isGenerating && (
            <div className="adp-film-review" data-testid="adapt-film-review">
              <span className="adp-note" role="status">
                {film?.status === 'passed' ? '自动审片未发现明显问题。' :
                  film?.status === 'issues' && film.issues.length
                    ? `自动审片发现 ${film.issues.length} 处需要确认，点击时间回看。`
                    : !film && !settings.autoFilmReview ? '本版未开启自动审片。' : '本版暂无可用的自动审片结果，请播放确认。'}
              </span>
              {film?.retake && (
                <span className="adp-note">
                  第 {film.retake.shotNumber} 镜{film.retake.outcome === 'accepted' ? '补拍后通过复审，已换用新版并保留原版。' :
                    film.retake.outcome === 'kept' ? '补拍后未通过复审，已保留原版。' : '补拍未完成，已保留原版。'}
                </span>
              )}
              {film?.status === 'issues' && film.issues.map((issue, index) => {
                const target = revisionFromIssue(issue, shotCards.length);
                const canAdjust = target && canRevise(target.number);
                const tenth = Math.floor(issue.atSec * 10) % 10;
                const clock = sourceClock(Math.floor(issue.atSec)) + (tenth ? '.' + tenth : '');
                return (
                  <div className="adp-film-issue" key={index}>
                    <Button type="button" size="sm" variant="secondary" aria-label={`回看成片 ${clock}`}
                      onClick={() => seekFilm(player.current, issue.atSec)}>{clock}</Button>
                    <div className="adp-prod-final-text">
                      <span>{issueKind[issue.kind]}{target && ` · 第 ${target.number} 镜`}　{issue.reason}</span>
                      <span className="adp-note">{issue.suggestion}</span>
                    </div>
                    {target && (
                      <Button type="button" variant="ghost" size="sm" disabled={busy || revision?.generating}
                        onClick={() => {
                          player.current?.pause();
                          if (canAdjust && !revision) setRevision({ ...target, filmAssetId: film.assetId });
                          requestAnimationFrame(() => {
                            const card = document.getElementById('adapt-shot-card-' + target.number);
                            card?.querySelector('textarea')?.focus({ preventScroll: true });
                            card?.scrollIntoView({ block: 'center' });
                          });
                        }}>{canAdjust && !revision ? '带入导演调整' : '查看这一镜'}</Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section className="adp-block">
        <div className="adp-block-head">
          <div className="adp-heading">
            <h2 className="adp-section-title">逐镜进度</h2>
            <span className="adp-note">
              {stats.vidDone} / {stats.vidTotal} 镜已出视频 · 每一镜都可以单独重拍
            </span>
          </div>
        </div>

        <div className="adp-prod-shots-grid">
          {shotCards.map(({ num, shot, imgNode, vidNode, ttsNode, held, redrawn }) => {
            const review = vidNode?.data.adaptFrameReview;
            const continuity = currentObservation(vidNode?.data, vidNode?.data.adaptContinuity);
            const imgUrl = nodePrimaryAssetUrl(workflow.projectId, imgNode);
            const vidUrl = held || redrawn ? null : nodePrimaryAssetUrl(workflow.projectId, vidNode);
            const ttsUrl = nodePrimaryAssetUrl(workflow.projectId, ttsNode);
            const imgRunning = imgNode?.data.status === 'running' || busyNodeId === imgNode?.id;
            const vidRunning = vidNode?.data.status === 'running' || busyNodeId === vidNode?.id;
            const ttsRunning = ttsNode?.data.status === 'running' || busyNodeId === ttsNode?.id;
            const isRunning = imgRunning || vidRunning || ttsRunning;

            const errNode =
              imgNode?.data.status === 'error'
                ? imgNode
                : vidNode?.data.status === 'error'
                  ? vidNode
                  : ttsNode?.data.status === 'error'
                    ? ttsNode
                    : undefined;

            const adjustable = canRevise(num);
            const reviewingShot = adjustable && revision?.number === num;
            const direction = vidNode?.data.adaptDirection;
            const shotLabel = direction ? '改拍 · ' + direction.summary : direct ? '原分镜 · ' + shot.title : shot.title;
            const original = recoveries.find(order => order.nodeId === vidNode?.id);
            const switched = switchedShotOrder(original, vidNode, canvas, activeVideoModel);
            const checkingOrder = isGenerating && errNode === vidNode &&
              vidNode?.data.errorMessage?.includes('still pending confirmation');
            const policyHold = needsRevision(errNode);
            const queued = frameQueue.find(item => item.number === num);
            const canQueue = Boolean(batchId && displayedAccount?.accountScope && !cancelling && !isRunning &&
              held && canvas && frameSnapshot(canvas, num));
            const waiting = held || redrawn;
            const editKey = num + '/' + review?.frameId + '/' + review?.key;
            const correction = frameEdits[editKey] ?? review?.correction ?? '';
            const statusText = original || checkingOrder
              ? (original?.pending || checkingOrder ? '订单待确认' : '待取回') + (vidUrl ? ' · 显示上次视频' : '')
              : queued ? (queued.choice === 'redraw' ? '已排队重画' : '已排队拍摄')
              : policyHold ? '需要调整' : held ? '首帧待确认' : redrawn ? '已重画 · 待复核'
              : vidRunning
                ? '生成视频中…'
                : imgRunning
                  ? '绘制首帧中…'
                  : ttsRunning
                    ? '配音中…'
                    : errNode?.data.errorMessage?.includes('上游节点未完成') ? '等待素材' : errNode
                      ? vidUrl ? '重拍失败 · 显示上次视频' : '生成失败'
                      : vidUrl ? '视频已完成' : imgUrl
                        ? '首帧已出 · 待拍视频'
                        : '待生成';

            const currentVideoModel = vidNode?.data.model ?? '';
            const clipSec = vidNode?.data.outputAssets?.[0]?.durationSec;
            const displaySec = clipSec ? Math.round(clipSec * 10) / 10 : vidNode?.data.durationSec ?? shot.durationSec;
            const fallbackVideoModel = currentVideoModel.includes('magi-2')
              ? 'opendesign:happywan'
              : 'opendesign:magi-2';
            const fallbackVideoLabel = fallbackVideoModel.includes('magi-2') ? 'MAGI-2' : 'HappyWan';

            return (
              <article
                key={num}
                id={'adapt-shot-card-' + num}
                className="adp-prod-shot"
                data-state={waiting || original || checkingOrder ? 'review' : errNode ? 'error' : vidUrl ? 'done' : isRunning ? 'running' : 'idle'}
              >
                <div className="adp-prod-shot-media">
                  {vidUrl ? (
                    <InlineVideo src={vidUrl} label="播放" muted loop />
                  ) : imgUrl ? (
                    <MediaThumbnail src={imgUrl} alt={shot.title} />
                  ) : (
                    <div className="adp-prod-shot-placeholder">
                      {isRunning ? (
                        <Loader2 size={18} className="adp-spin" aria-hidden="true" />
                      ) : (
                        <Film size={18} aria-hidden="true" />
                      )}
                    </div>
                  )}
                  <span className="adp-prod-shot-badge">
                    S{String(num).padStart(2, '0')} · {displaySec}s
                  </span>
                  <span className="adp-prod-shot-status" data-tone={waiting || original || checkingOrder ? 'review' : errNode ? 'error' : vidUrl ? 'done' : 'neutral'}>
                    {isRunning && <Loader2 size={10} className="adp-spin" aria-hidden="true" />}
                    {statusText}
                  </span>
                </div>

                <div className="adp-prod-shot-body">
                  <div className="adp-prod-shot-title" title={shotLabel}>
                    {shotLabel}
                  </div>
                  {adjustable && !reviewingShot && vidNode?.data.prompt && (
                    <div className="adp-shot-revision">
                      <details>
                        <summary>查看当前拍法</summary>
                        {direction && <p>原分镜 · {shot.title}</p>}
                        {direction?.action || vidNode.data.prompt}
                        {continuity?.status === 'observed' && continuity.ending && <p>实际收尾 · {continuity.ending}</p>}
                      </details>
                    </div>
                  )}
                  {shot.dialogue && (
                    <p className="adp-prod-shot-line">
                      {ttsUrl && <Volume2 size={12} aria-hidden="true" />} “{shot.dialogue}”
                    </p>
                  )}

                  {held ? (
                    <div className="adp-frame-check">
                      <label>
                        <strong>重画建议</strong>{!queued && !isRunning && <span> · 可修改</span>}
                        <textarea className="adp-inline" rows={4} maxLength={600}
                          aria-label={'第 ' + num + ' 镜重画建议'} data-testid="adapt-frame-correction"
                          value={correction} readOnly={Boolean(queued || isRunning)} placeholder="写下希望调整的画面"
                          onChange={e => {
                            const text = e.currentTarget.value;
                            setFrameEdits(prev => ({ ...prev, [editKey]: text }));
                          }} />
                      </label>
                      <details open={!review?.correction}>
                        <summary>为什么暂停这一镜</summary>
                        {frameReason(vidNode?.data.errorMessage)}
                      </details>
                      {busy && !isRunning && <p role="status">
                        {queued ? '本轮结束后自动' + (queued.choice === 'redraw' ? '重画首帧' : '保留首帧并拍摄') + '。离开本页会取消排队。'
                          : cancelling ? '正在停止生成…'
                          : savingSettings ? '正在保存拍摄设置…'
                          : (stats.runningVidNums.length ? '第 ' + stats.runningVidNums.join('、') + ' 镜正在拍摄。' : '本轮还在生成。') +
                            (canQueue ? '可先排队，本轮结束后执行。' : '结束后可处理这张首帧。')}
                      </p>}
                    </div>
                  ) : checkingOrder ? (
                    <p className="adp-note">本轮结束后可查询原订单，暂时无需重拍。</p>
                  ) : switched ? null : original ? (
                    <p className="adp-note">{original.errorCode ? videoRecovery.check(original.taskId)
                      : original.pending ? '订单待确认，查询后可取回已生成的视频。' : '云端已生成，取回原视频即可继续。'}</p>
                  ) : !redrawn && errNode ? (
                    <p className="adp-prod-shot-err">{humanizeNodeError(errNode.data.errorMessage, errNode.data.errorCode)}</p>
                  ) : review?.status === 'unavailable' ? (
                    <p className="adp-note">未能自动核对相邻首帧，请预览确认动作衔接。</p>
                  ) : null}

                  {continuity?.status === 'unavailable' && (
                    <p className="adp-note">未能自动回看这一镜的结尾，请播放检查衔接。</p>
                  )}
                  {reviewingShot && revision && vidNode && (
                    <div className="adp-shot-revision">
                      <textarea className="adp-inline" rows={2} disabled={busy || revision.generating}
                        aria-label={`第 ${num} 镜调整想法`} maxLength={300} value={revision.note}
                        placeholder="想怎么改？留空由导演重新安排动作和运镜"
                        onChange={e => setRevision({ number: num, note: e.target.value, filmAssetId: revision.filmAssetId })} />
                      {revision.error && <p role="alert" className="adp-prod-shot-err">{revision.error}</p>}
                      {revision.proposal && (
                        <>
                          <p>{revision.proposal.summary}</p>
                          <details><summary>查看拍摄提示词</summary>{revision.proposal.prompt}</details>
                        </>
                      )}
                      <div className="adp-row">
                        {revision.proposal ? (
                          <Button type="button" size="sm" variant="primary" disabled={busy}
                            icon={<VideoGenerate size={13} aria-hidden="true" />}
                            onClick={() => {
                              const proposal = revision.proposal;
                              if (!proposal) return;
                              setRevision(undefined);
                              void handleRunSingleNode(vidNode.id, { prompt: proposal.prompt });
                            }}>采用并重拍这一镜</Button>
                        ) : (
                          <Button type="button" size="sm" variant="secondary" loading={revision.generating}
                            disabled={busy || revision.generating} onClick={() => void proposeShot()}>
                            {revision.generating ? '导演正在调整…' : '生成改拍方案'}
                          </Button>
                        )}
                        <Button type="button" size="sm" variant="ghost" disabled={revision.generating}
                          onClick={() => setRevision(undefined)}>取消</Button>
                      </div>
                    </div>
                  )}
                  <div className="adp-prod-shot-actions">
                    {!original && !checkingOrder && adjustable && !reviewingShot && (errNode ? errNode === vidNode : vidUrl) && (
                      <Button type="button" variant="secondary" size="sm"
                        disabled={busy || revision?.generating} icon={<Wand2 size={12} aria-hidden="true" />}
                        onClick={() => setRevision({ number: num, note: '' })}>导演调整这一镜</Button>
                    )}
                    {checkingOrder ? null : switched && vidNode ? (
                      <ShotOrderChoice number={num} order={switched.order} busy={busy} onCheck={() => retrieveOriginal(switched)}
                        onConfirmNew={() => void handleRunSingleNode(vidNode.id, switched.overrides, undefined, switched.id)} />
                    ) : original ? (
                      <Button type="button" variant="secondary" size="sm" disabled={busy}
                        data-testid={'adapt-recover-video-' + num}
                        aria-label={'第 ' + num + ' 镜' + (original.pending ? '查询原订单' : '取回原视频')}
                        onClick={() => retrieveOriginal(original)}>
                        {original.pending ? '查询原订单' : '取回原视频'}
                      </Button>
                    ) : policyHold && (!adjustable || errNode !== vidNode) ? (
                      <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onOpenCanvas}>
                        去画布调整内容
                      </Button>
                    ) : reviewingShot || policyHold ? null : queued ? (
                      <Button type="button" variant="secondary" size="sm" data-testid="adapt-cancel-frame"
                        onClick={() => setFrameQueue(prev => prev.filter(item => item !== queued))}>取消排队</Button>
                    ) : held && imgNode && vidNode ? (
                      <>
                        <Button type="button" variant="secondary" size="sm" disabled={(busy && !canQueue) || !correction.trim()}
                          icon={<ImageGenerate size={13} aria-hidden="true" />}
                          data-testid="adapt-redraw-frame" onClick={() => chooseFrame(num, 'redraw', correction.trim())}>
                          {canQueue ? '按建议排队重画' : '按建议重画首帧'}
                        </Button>
                        <Button type="button" variant="ghost" size="sm" disabled={busy && !canQueue}
                          icon={<VideoGenerate size={13} aria-hidden="true" />}
                          data-testid="adapt-keep-frame" onClick={() => chooseFrame(num, 'keep')}>
                          {canQueue ? '保留并排队拍摄' : '保留首帧并拍摄'}
                        </Button>
                      </>
                    ) : redrawn && vidNode ? (
                      <Button
                        type="button" variant="secondary" size="sm" disabled={busy}
                        icon={<VideoGenerate size={13} aria-hidden="true" />}
                        onClick={() => void runBatch('retry', [vidNode.id])}
                      >
                        复核并拍摄
                      </Button>
                    ) : errNode ? (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          icon={<RefreshCw size={12} aria-hidden="true" />}
                          disabled={busy}
                          onClick={() => {
                            if (imgNode && errNode.id === imgNode.id) {
                              const ids = [
                                imgNode.id,
                                ...(vidNode && !isNodeDone(vidNode) ? [vidNode.id] : []),
                                ...(ttsNode && !isNodeDone(ttsNode) ? [ttsNode.id] : []),
                              ];
                              void runBatch('retry', ids);
                            } else {
                              void handleRunSingleNode(errNode.id);
                            }
                          }}
                        >
                          重试这一镜
                        </Button>
                        {!settings.videoModelMode && !shot.lines && errNode.id === vidNode?.id && catalog.videoModel.some(m => m.id === fallbackVideoModel) && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            icon={<VideoGenerate size={13} aria-hidden="true" />}
                            disabled={busy}
                            onClick={() =>
                              void handleRunSingleNode(errNode.id, { model: fallbackVideoModel })
                            }
                          >
                            换 {fallbackVideoLabel} 重拍
                          </Button>
                        )}
                      </>
                    ) : vidNode && (imgUrl || direct) ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        icon={<VideoGenerate size={13} aria-hidden="true" />}
                        disabled={busy}
                        onClick={() =>
                          void handleRunSingleNode(
                            vidNode.id,
                            activeVideoModel && activeVideoModel !== vidNode.data.model
                              ? { model: activeVideoModel }
                              : undefined,
                          )
                        }
                      >
                        {vidUrl ? '重拍视频' : '单拍这一镜'}
                      </Button>
                    ) : imgNode ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        icon={<ImageGenerate size={13} aria-hidden="true" />}
                        disabled={busy}
                        onClick={() =>
                          void handleRunSingleNode(
                            imgNode.id,
                            activeImageModel && activeImageModel !== imgNode.data.model
                              ? { model: activeImageModel }
                              : undefined,
                          )
                        }
                      >
                        先画这一镜首帧
                      </Button>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
