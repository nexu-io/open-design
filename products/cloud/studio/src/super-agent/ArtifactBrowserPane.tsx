import { IconButton } from 'open-design-ui/icon-button';
import { usePreviewSandbox } from '../components/DesktopPreviewFrame';
import { sameBrowserUrl } from './browserUrlComparison';
import { StaticDesignTemplatePreviewFrame } from './StaticDesignTemplatePreviewFrame';
import { SessionActions } from '../contexts/SessionActions';
import { embeddedEditors } from '../gameHostBoundary/editor';
import { createPortal } from 'react-dom';
import { Button } from 'open-design-ui/button';
import { gameFetch, gameResourceUrl } from '../gameHostBoundary/api';
import { subscribeAccountChanged } from '../gameHostBoundary/account';
import { Input } from 'open-design-ui/input';
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { assetMediaUrl } from '../../../shared/asset-library';
import { ensureActiveLocaleNamespaces } from '../i18n/messages';
import { ModelAssetPreview } from '../motion/ModelAssetPreview';
import { ModelCatalogView, type CatalogDimension } from './ModelCatalogView';
import { GameAssetPreview } from '../motion/gameAssetPreview';
import { apiRelativePath, apiUrl } from '../../../shared/api-paths';
import { detectGameAssetPreview } from '../../../shared/game-asset-preview';
import { computeMotionExportVersionMeta, isMediaArtifact } from './assetPresentation';
import { ImageArtifactView } from './ImageArtifactView';
import { isUncommittedMidTurnPilotMedia, resolveViewerMediaUrl } from './imagePreviewReadiness';
import { handleMotionExportDownload, resolveMotionExportDownloadUrl, resolveMotionExportPlayUrl } from './motionExportUrls';
import { brandCatalogFile, type BrandCatalogEntry } from '../../../shared/brand-catalog';
import { rankSearchResults } from '../../../shared/fuzzy-search';
import type { BrandKit } from '../../../shared/brand-kit';
import type { GameCard } from '../../../shared/game-contract';
import { hasPlayDetails, lookupGameForPlay } from './gamePlayDetails';
import type {
  BrowserColorScheme,
  BrowserConsoleEntry,
  BrowserPickedElement,
  WebPageState,
} from '../../../shared/browser';
import {
  designEditorHref,
  designRoutes,
  designViewports,
  type DesignViewportId,
} from '../../../shared/design-project';
import {
  NEW_VIEWER_TAB_ID,
  SUPER_AGENT_API,
  artifactCanonicalAddress,
  formatAttachmentBytes,
  isPlayableAdArtifact,
  safeBrowserTabId,
  type SuperAgentActionCard,
  type SuperAgentArtifact,
  type SuperAgentResourceAttachment,
} from '../../../shared/super-agent';
import { sanitizePreviewBridgeText } from '../../../shared/preview-bridge';
import { trackSuperAgentWorkspaceFileDownload } from './superAgentDownloadTracking';
import { OpenDesignLoadingMark } from '../components/ui/OpenDesignLoadingMark';
import { Popover } from '../components/ui/Popover';
import { MenuPanel } from '../components/ui/MenuPanel';
import { WebPublishPopover } from '../components/WebPublishPopover';
import { ProjectPresenceBar, ProjectVisibilityControl } from '../motion/ProjectCollabControls';
import { gameSharePlayCounts, normalizeWebPublishStats } from '../components/webPublishStats';
import { GameShareGuide, openGameShareFromRemix, shouldOfferShareGuide } from './GameShareGuide';
import type { WebPublishStatusResponse } from '../../../shared/web-publish';
import { Select } from '../components/ui/Select';
import { Skeleton } from '../components/ui/Skeleton';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { motionLayoutPresets, type MotionSelectionSnapshot, type MotionToolbarHost } from '../motion/superAgentMotionBridge';
import type { WebBrowserHandle } from '../motion/WebBrowser';
import {
  bundledGames,
  communityGames,
  coverUrl,
  gameApi,
  gameTrialPath,
  gameTrialPublication,
  genreCovers,
  genreLabels,
  isIsolatedGameFrame,
  isPlayableRemixDraft,
  playableUrl,
  rememberInstruction,
  resolveGameFrameUrl,
  sanitizeGamePickedElement,
  sanitizeGamePreviewPageUrl,
  sanitizeGamePreviewText,
  storedInstruction,
  type GameSearchProjectItem,
  type GameSearchTemplateItem,
} from '../motion/game/gameCatalog';
import { isolatedPreviewOrigin } from '../player/lib/previewLease';
import {
  clampVolume, readGameAudioPref, writeGameAudioPref,
  type GameAudioPref,
} from '../motion/game/gameAudioPref';
import { getExternalPlayableGameById, isExternalEmbedRemixBlocked, useExternalPlayableGames } from '../motion/game/externalPlayableGames';
import { useOptionalWorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { getPrivateCacheEpoch } from '../motion/swrCache';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useCloudDisklessMode, useIsKnownCloudGuest, usePrivateCacheEpoch } from '../utils/cloudRuntime';
import { openEntitlementModal } from '../motion/entitlementModalBus';
import { GameFeedStage } from '../motion/game/GameFeedStage';
import { generateRandomUuid, sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import { reportGameAction, reportGameClick, reportGameDetailShown, reportGamePreviewRefresh, type LeaderboardOrigin } from '../motion/game/gameTracking';
import { trackV2WorkLoadFinished } from '../motion/trackingV2';
import { GameBuildWaitStage } from './GameBuildWait';
import { useCheckoutReturnRefresh } from '../motion/entitlementAttribution';
import { useCloudWebMode as useBuildWaitCloudWebMode } from '../motion/entitlementModalBus';
import { useAccountSummary } from '../motion/AccountSettings';
import { getMotionSignedIn } from '../motion/trackingContext';
import { GameRemixHost, type GameRemixOverrides } from './GameRemixHost';
import { startDirectAccountSignIn } from '../motion/directSignIn';
import { readRemixSpec } from '../motion/game/gameSkins';
import type { FeedTransitionDirection } from '../motion/game/gameFeedEngine';
import { isMultiplayerGameArtifact, isPlayableGameCopy } from '../motion/game/gameSuperAgent';
import { diagnosticsActive, recordBrowserDiagnostic } from '../motion/diagnostics';
import { lazyWithChunkReload, preloadableLazyWithChunkReload } from '../utils/chunkReload';
import { ManagedMediaElement } from './ManagedMediaElement';
import { useDeferredIframeSource } from '../utils/useDeferredIframeSource';
import {
  BrowserAnnotationOverlay,
  type AnnotationContentBounds,
  type AnnotationOverlayTool,
  type BrowserAnnotationSubmitPayload,
} from './BrowserAnnotationOverlay';
import { compressAnnotationPngDataUrl } from './annotationImageCompression';
import { fileAttachmentIcon, resourceIcon } from './ResourcePickerDialog';
import { GamePublishPanel } from './gamePublish/GamePublishPanel';
import { buildGamePublishOpenInput, isTrialGameArtifact, resolveGameCloudTarget, resolvePublishableGameId, resolvePublishCoverUrl } from './gamePublish/gamePublishEntry';
import { gamePublishActions, useGamePublishSession } from './gamePublish/gamePublishStore';
import { GameTuningDrawer } from './GameTuningDrawer';
import { gameTuningActions, useGameTuningSession } from './gameTuningStore';
import { GamePreviewAudioControl } from './GamePreviewAudioControl';
import { readyShelfRevision, useGamePreviewDelivery } from './useGamePreviewDelivery';
import { GameStudioTopbar, type GameStudioTabId } from './GameStudioTopbar';
import {
  captureSuperAgentPreviewSnapshot,
  readSuperAgentFileContent,
  superAgentBrowserEndpoint,
  uploadSuperAgentAnnotationImage,
  tryUploadSuperAgentAnnotationScreenshot,
} from './superAgentClient';
import { MotionProjectArtifactView, type MotionProjectArtifactHandle } from './MotionProjectArtifactView';
import { TvCanvasArtifactView, type PendingTvCanvasFocus } from './TvCanvasArtifactView';
import { isTvStudioArtifact } from '../../../shared/tv-studio-host';
import { SimpleMarkdown } from './SimpleMarkdown';
import type { ActiveDesignProjectAccess, CompanionScreenshotPayload } from '../opendesign/OpenDesignStudioSurface';
import { PreviewLinkContext } from './PreviewLink';
import { appendDownloadParam } from './ArtifactDeliverableCard';
import { normalizeMediaUrl } from './MediaPreviewLightbox';
import { collectTvAssetProjectCandidates } from './tvCanvasCompanion';

type WebDevicePresetId = 'responsive' | 'desktop' | 'tablet' | 'mobile';

const COMPACT_VIEWER_TOOLBAR_WIDTH = 540;

const NEW_TAB_SHORTCUTS = [
  { id: 'model-catalog', label: 'Game asset catalog', icon: 'stack-line', tone: 'agent' },
  { id: 'all', label: 'All resources', icon: 'apps-2-line', tone: 'agent' },
  { id: 'web-apps', label: 'Web & Games', icon: 'layout-line', tone: 'agent' },
  { id: 'motion', label: 'Motion', icon: 'movie-line', tone: 'video' },
  { id: 'media', label: 'Media', icon: 'image-line', tone: 'image' },
  { id: 'brand-kit', label: 'Brand Kits', icon: 'palette-line', tone: 'audio' },
  { id: 'browser', label: 'Browser', icon: 'global-line', tone: 'video' },
] as const;

const WEB_DEVICE_PRESETS: { id: WebDevicePresetId; label: string; icon: string; width?: number; height?: number }[] = [
  { id: 'responsive', label: 'Responsive', icon: 'fullscreen-line' },
  { id: 'desktop', label: 'Desktop', icon: 'computer-line', width: 1280, height: 800 },
  { id: 'tablet', label: 'Tablet', icon: 'tablet-line', width: 768, height: 1024 },
  { id: 'mobile', label: 'Mobile', icon: 'smartphone-line', width: 390, height: 844 },
];

export { NEW_VIEWER_TAB_ID, safeBrowserTabId };

const CodeViewer = preloadableLazyWithChunkReload(() =>
  import('../design/CodeViewer').then(m => ({ default: m.CodeViewer })),
);
const EmbeddedDesignProjectEditor = preloadableLazyWithChunkReload(() =>
  Promise.all([
    import('../design/DesignProjectEditor'),
    ensureActiveLocaleNamespaces(['design']).catch(() => {}),
  ]).then(([m]) => ({ default: m.DesignProjectEditor })),
);
import { RiAddLine, RiAlertLine, RiArrowDownSLine, RiArrowLeftLine, RiArrowRightLine, RiArrowRightSLine, RiArrowRightUpLine, RiCameraLine, RiCheckLine, RiClockwiseLine, RiCloseLine, RiDeleteBinLine, RiDownload2Line, RiEqualizerLine, RiErrorWarningLine, RiExternalLinkLine, RiFileCopyLine, RiFilmLine, RiFolderLine, RiFolderOpenLine, RiFullscreenExitLine, RiFullscreenLine, RiGamepadFill, RiGamepadLine, RiGlobalLine, RiLayoutLine, RiLoader4Line, RiMoonFill, RiMoreLine, RiMovieLine, RiMusic2Line, RiPaletteLine, RiRefreshLine, RiRobotLine, RiSearchLine, RiSideBarLine, RiSparklingLine, RiStackLine, RiSunFill, RiTerminalBoxFill, RiUpload2Line, RiZoomInLine, RiZoomOutLine } from 'open-design-ui/icons';
const EmbeddedOpenDesignStudioSurface = preloadableLazyWithChunkReload(() =>
  Promise.all([
    import('../opendesign/OpenDesignStudioSurface'),
    ensureActiveLocaleNamespaces(['design', 'super-agent']).catch(() => {}),
  ]).then(([m]) => m),
);
const WebBrowser = lazyWithChunkReload(() =>
  import('../motion/WebBrowser').then(m => ({ default: m.WebBrowser })),
);

function artifactTabIcon(kind: SuperAgentArtifact["kind"], filePath?: string, mimeType?: string): string {
  switch (kind) {
    case 'design-project':
      return 'layout-line';
    case 'motion-project':
      return 'movie-line';
    case 'motion-export':
      return 'clapperboard-line';
    case 'asset-image':
      return 'image-line';
    case 'asset-3d':
    case 'model-catalog':
      return 'stack-line';
    case 'asset-video':
      return 'film-line';
    case 'asset-audio':
      return 'music-2-line';
    case 'brand-kit':
      return 'palette-line';
    case 'game-project':
      return 'gamepad-line';
    case 'workspace-file':
      return fileAttachmentIcon(filePath, mimeType);
    case 'web':
      return 'global-line';
    default:
      return 'file-line';
  }
}

const INTERNAL_ARTIFACT_ADDRESS = /^(?:design|motion|game|export|asset|brand|catalog):\/\//i;

function normalizeBrowserAddress(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  let candidate: string | null = null;
  if (/^https?:\/\//i.test(trimmed)) {
    candidate = trimmed;
  } else if (/^0\.0\.0\.0(?::\d+)?(?:\/.*)?$/.test(trimmed)) {
    candidate = `http://127.0.0.1${trimmed.slice('0.0.0.0'.length)}`;
  } else if (/^localhost(?::\d+)?(?:\/.*)?$/i.test(trimmed) || /^127\.0\.0\.1(?::\d+)?(?:\/.*)?$/.test(trimmed)) {
    candidate = `http://${trimmed}`;
  } else if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?::\d+)?(?:[/?#].*)?$/i.test(trimmed)) {
    candidate = `https://${trimmed}`;
  }
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.hostname ? candidate : null;
  } catch {
    return null;
  }
}

function artifactAddressDisplay(artifact: SuperAgentArtifact): string {
  if (artifact.kind === 'game-project') {
    if (!artifact.projectId && artifact.url && /^https?:\/\//i.test(artifact.url)) {
      try {
        return new URL(artifact.url).host;
      } catch {
        return artifact.title;
      }
    }
    return artifact.title;
  }
  if (
    artifact.kind === 'design-project'
    || artifact.kind === 'motion-project'
    || artifact.kind === 'motion-export'
    || isMediaArtifact(artifact.kind)
    || artifact.kind === 'brand-kit'
  ) {
    return artifact.title;
  }
  return artifactCanonicalAddress(artifact);
}
function searchWebUrl(query: string): string {
  return `https://www.bing.com/search?q=${encodeURIComponent(query.trim())}`;
}

function isInspectableGameFile(filePath: string): boolean {
  return /\.(?:html?|css|m?js|cjs|tsx?|jsx?|json|md|txt|csv|ya?ml|xml|svg|glsl|wgsl)$/i.test(filePath);
}

function matchRequestedCodeFile(files: string[], rawTarget?: string | null): string | undefined {
  if (!rawTarget || !files.length) return undefined;
  const clean = rawTarget.replace(/\\/g, '/').replace(/^\.\/+/, '').trim();
  if (!clean) return undefined;
  return (
    files.find(item => item === clean)
    ?? files.find(item => clean.endsWith(`/${item}`))
  );
}

function useInspectableCodeFiles({
  enabled,
  sourceKey,
  defaultPath,
  revisionKey,
  requestedFile,
  loadErrorFallback,
  loadFiles,
  readFile,
}: {
  enabled: boolean;
  sourceKey: string;
  defaultPath: string;
  revisionKey: string;
  requestedFile?: { path: string; seq: number } | null;
  loadErrorFallback: string;
  loadFiles: () => Promise<{ preferred: string; files: string[]; totalFiles?: number }>;
  readFile: (path: string) => Promise<string>;
}) {
  const { t } = useI18n();
  const [files, setFiles] = useState<string[]>([]);
  const [totalFiles, setTotalFiles] = useState<number | undefined>(undefined);
  const [selectedFile, setSelectedFile] = useState<string>(defaultPath);
  const [fileContent, setFileContent] = useState<string>('');
  const [loadingCode, setLoadingCode] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const selectedRef = useRef(selectedFile);
  selectedRef.current = selectedFile;
  const requestedRef = useRef(requestedFile?.path ?? null);
  requestedRef.current = requestedFile?.path ?? null;
  const loadFilesRef = useRef(loadFiles);
  loadFilesRef.current = loadFiles;
  const readFileRef = useRef(readFile);
  readFileRef.current = readFile;

  useEffect(() => {
    if (!enabled || !sourceKey) return;
    let cancelled = false;
    setLoadingCode(true);
    setCodeError(null);
    void loadFilesRef.current()
      .then(({ preferred, files: nextFiles, totalFiles: nextTotal }) => {
        if (cancelled) return;
        setFiles(nextFiles);
        setTotalFiles(typeof nextTotal === 'number' ? nextTotal : undefined);
        const requestedMatch = matchRequestedCodeFile(nextFiles, requestedRef.current);
        const resolved = requestedMatch
          ?? (nextFiles.includes(selectedRef.current) ? selectedRef.current : preferred);
        setSelectedFile(resolved);
        if (!resolved) {
          setFileContent('');
          setLoadingCode(false);
        }
      })
      .catch(error => {
        if (!cancelled) {
          setCodeError(error instanceof Error ? error.message : loadErrorFallback);
          setLoadingCode(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, sourceKey, revisionKey, loadErrorFallback]);

  useEffect(() => {
    if (!enabled || !requestedFile?.path || !files.length) return;
    const match = matchRequestedCodeFile(files, requestedFile.path);
    if (match) {
      setSelectedFile(match);
    }
  }, [enabled, requestedFile?.seq, requestedFile?.path, files]);

  useEffect(() => {
    if (!enabled || !sourceKey || !selectedFile) return;
    let cancelled = false;
    setLoadingCode(true);
    setCodeError(null);
    void readFileRef.current(selectedFile)
      .then(content => {
        if (!cancelled) setFileContent(content);
      })
      .catch(error => {
        if (!cancelled) setCodeError(error instanceof Error ? error.message : t('Could not read file'));
      })
      .finally(() => {
        if (!cancelled) setLoadingCode(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, sourceKey, selectedFile, revisionKey, t]);

  return { files, totalFiles, selectedFile, setSelectedFile, fileContent, loadingCode, codeError };
}

type CodeFileMeta = {
  icon: string;
  tone: 'html' | 'css' | 'js' | 'ts' | 'json' | 'doc' | 'asset' | 'plain';
  lang: string;
};

function codeFileMeta(filePath: string): CodeFileMeta {
  const lower = filePath.toLowerCase();
  if (/\.(?:html?|xml)$/.test(lower)) return { icon: 'code-s-slash-line', tone: 'html', lang: lower.endsWith('.xml') ? 'XML' : 'HTML' };
  if (/\.(?:css|scss|less)$/.test(lower)) return { icon: 'palette-line', tone: 'css', lang: 'CSS' };
  if (/\.(?:m?js|cjs|jsx)$/.test(lower)) return { icon: 'braces-line', tone: 'js', lang: 'JavaScript' };
  if (/\.tsx?$/.test(lower)) return { icon: 'braces-line', tone: 'ts', lang: 'TypeScript' };
  if (/\.json$/.test(lower)) return { icon: 'braces-line', tone: 'json', lang: 'JSON' };
  if (/\.(?:glsl|wgsl)$/.test(lower)) return { icon: 'file-code-line', tone: 'ts', lang: 'Shader' };
  if (/\.md$/.test(lower)) return { icon: 'markdown-line', tone: 'doc', lang: 'Markdown' };
  if (/\.txt$/.test(lower)) return { icon: 'file-text-line', tone: 'plain', lang: 'Text' };
  if (/\.svg$/.test(lower)) return { icon: 'file-image-line', tone: 'asset', lang: 'SVG' };
  return { icon: 'file-code-line', tone: 'plain', lang: 'Code' };
}

const PRIORITY_CODE_FILES = ['index.html', 'client.js', 'logic.js', 'main.js', 'game.js', 'app.js', 'style.css', 'styles.css'];
const COLLAPSED_FOLDERS = new Set(['vendor', 'node_modules', 'lib', 'third-party']);

function groupProjectFiles(files: string[]) {
  const rootFiles: string[] = [];
  const folderMap = new Map<string, string[]>();
  for (const filePath of files) {
    const slash = filePath.indexOf('/');
    if (slash === -1) {
      rootFiles.push(filePath);
    } else {
      const folder = filePath.slice(0, slash);
      const list = folderMap.get(folder) ?? [];
      list.push(filePath);
      folderMap.set(folder, list);
    }
  }
  rootFiles.sort((a, b) => {
    const ai = PRIORITY_CODE_FILES.indexOf(a);
    const bi = PRIORITY_CODE_FILES.indexOf(b);
    if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    return a.localeCompare(b);
  });
  const folders = [...folderMap.entries()]
    .sort(([a], [b]) => {
      const ac = COLLAPSED_FOLDERS.has(a.toLowerCase()) ? 1 : 0;
      const bc = COLLAPSED_FOLDERS.has(b.toLowerCase()) ? 1 : 0;
      if (ac !== bc) return ac - bc;
      return a.localeCompare(b);
    })
    .map(([name, list]) => ({
      name,
      files: list.sort((a, b) => a.localeCompare(b)),
      collapsedByDefault: COLLAPSED_FOLDERS.has(name.toLowerCase()),
    }));
  return { rootFiles, folders };
}

export const EXTERNAL_IFRAME_REVEAL_TIMEOUT_MS = 3500;

function ProjectPreviewCodeView({
  frameKey,
  title,
  previewUrl,
  srcDoc,
  sandbox: requestedSandbox,
  allow,
  mode,
  viewport,
  files,
  totalFiles,
  selectedFile,
  onSelectFile,
  fileContent,
  loadingCode,
  codeError,
  onNotify,
  frameRef,
  iframeRef,
  onIframeLoad,
  onFrameReady,
  onFrameFailed,
  fitTrialFrame = false,
  loadingBrand = false,
  revealTimeoutMs,
  onRevealTimeout,
  onBackgroundLoadingChange,
  posterUrl,
  awaitingSource = false,
  onRetry,
  overlay,
}: {
  frameKey: string;
  title: string;
  previewUrl: string;
  srcDoc?: string | null;
  sandbox: string;
  allow?: string;
  mode: 'preview' | 'code';
  viewport: DesignViewportId;
  files: string[];
  totalFiles?: number;
  selectedFile: string;
  onSelectFile: (path: string) => void;
  fileContent: string;
  loadingCode: boolean;
  codeError: string | null;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  frameRef?: RefObject<HTMLDivElement | null>;
  iframeRef?: RefObject<HTMLIFrameElement | null>;
  onIframeLoad?: () => void;
  onFrameReady?: () => void;
  onFrameFailed?: (reason: 'startup_failed' | 'timeout') => void;
  fitTrialFrame?: boolean;
  loadingBrand?: boolean;
  revealTimeoutMs?: number;
  onRevealTimeout?: () => void;
  onBackgroundLoadingChange?: (loading: boolean) => void;
  posterUrl?: string | null;
  awaitingSource?: boolean;
  onRetry?: () => void;
  overlay?: ReactNode;
}) {
  const { t } = useI18n();
  const sandbox = usePreviewSandbox(srcDoc != null ? null : previewUrl, requestedSandbox);
  const frameIdentity = `${frameKey}\0${previewUrl}\0${srcDoc ?? ''}\0${sandbox}`;
  const [loadedFrameIdentity, setLoadedFrameIdentity] = useState<string | null>(null);
  const [revealedFrameIdentity, setRevealedFrameIdentity] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [copiedCode, setCopiedCode] = useState(false);
  const onRevealTimeoutRef = useRef(onRevealTimeout);
  onRevealTimeoutRef.current = onRevealTimeout;
  const onBackgroundLoadingChangeRef = useRef(onBackgroundLoadingChange);
  onBackgroundLoadingChangeRef.current = onBackgroundLoadingChange;
  const onFrameReadyRef = useRef(onFrameReady); onFrameReadyRef.current = onFrameReady;
  const onFrameFailedRef = useRef(onFrameFailed);
  onFrameFailedRef.current = onFrameFailed;
  const reportedFrameOutcomeRef = useRef<string | null>(null);

  const hasFrameSource = mode === 'preview' && Boolean(previewUrl || srcDoc);
  const localIframeRef = useRef<HTMLIFrameElement | null>(null);
  const effectiveIframeRef = iframeRef ?? localIframeRef;
  const iframeKey = `${frameKey}\0${sandbox}`;
  const sourceReady = useDeferredIframeSource(effectiveIframeRef, iframeKey, hasFrameSource);
  const [startup, setStartup] = useState<{ frame: string; state: 'loading' | 'ready' | 'failed'; reason?: 'startup_failed' | 'timeout' } | null>(null);
  const startupState = startup?.frame === frameIdentity ? startup.state : undefined;
  const startupFailureReason = startup?.frame === frameIdentity && startup.state === 'failed'
    ? (startup.reason ?? 'startup_failed')
    : undefined;
  useEffect(() => {
    if (
      !hasFrameSource
      || (!apiRelativePath(previewUrl)?.startsWith('/games/')
        && !isIsolatedGameFrame(previewUrl))
    ) {
      return;
    }
    const expectedOrigin = isIsolatedGameFrame(previewUrl)
      ? (() => {
          try {
            return new URL(previewUrl, window.location.href).origin;
          } catch {
            return null;
          }
        })()
      : null;
    const onStartup = (event: MessageEvent) => {
      if (!effectiveIframeRef.current || event.source !== effectiveIframeRef.current.contentWindow || event.data?.type !== 'opengame:startup') return;
      // Startup failure responses (503/404) use `CSP: sandbox allow-scripts` without `allow-same-origin`,
      // resulting in opaque origin `'null'`. Permit `'null'` alongside the exact isolated origin while
      // keeping `event.source` strictly bound to this iframe's `contentWindow`.
      if (expectedOrigin) {
        if (event.origin !== expectedOrigin && event.origin !== 'null') return;
      } else if (event.origin !== 'null' && event.origin !== window.location.origin && event.origin !== '') {
        return;
      }
      const state = event.data.state;
      if (state === 'loading' || state === 'ready' || state === 'failed') {
        setStartup({
          frame: frameIdentity,
          state,
          ...(state === 'failed' ? { reason: 'startup_failed' as const } : {}),
        });
      }
    };
    window.addEventListener('message', onStartup);
    return () => window.removeEventListener('message', onStartup);
  }, [hasFrameSource, frameIdentity, effectiveIframeRef, previewUrl]);
  useEffect(() => {
    if (startupState !== 'loading') return;
    const timer = window.setTimeout(() => setStartup({ frame: frameIdentity, state: 'failed', reason: 'timeout' }), 120_000);
    return () => window.clearTimeout(timer);
  }, [frameIdentity, startupState]);
  const frameLoaded = hasFrameSource && sourceReady && loadedFrameIdentity === frameIdentity && startupState !== 'loading' && startupState !== 'failed';
  const frameRevealTimedOut = hasFrameSource && revealedFrameIdentity === frameIdentity;

  useEffect(() => {
    if (!frameLoaded) return;
    if (reportedFrameOutcomeRef.current === frameIdentity) return;
    // Defer one macrotask so any inline opengame:startup failure/loading postMessage
    // queued during HTML parse (e.g. 503/404 stub) cancels this before reporting success.
    const timer = window.setTimeout(() => {
      if (reportedFrameOutcomeRef.current === frameIdentity) return;
      reportedFrameOutcomeRef.current = frameIdentity;
      onFrameReadyRef.current?.();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [frameLoaded, frameIdentity]);

  useEffect(() => {
    if (startupState !== 'failed' || !startupFailureReason) return;
    if (reportedFrameOutcomeRef.current === frameIdentity) return;
    reportedFrameOutcomeRef.current = frameIdentity;
    onFrameFailedRef.current?.(startupFailureReason);
  }, [startupState, startupFailureReason, frameIdentity]);

  useEffect(() => {
    if (mode !== 'preview') {
      reportedFrameOutcomeRef.current = null;
      setStartup(null);
      setLoadedFrameIdentity(null);
      setRevealedFrameIdentity(null);
    }
  }, [mode]);

  useEffect(() => {
    if (!hasFrameSource || !sourceReady || frameLoaded || frameRevealTimedOut || !revealTimeoutMs || revealTimeoutMs <= 0) return;
    const timer = window.setTimeout(() => {
      setRevealedFrameIdentity(frameIdentity);
      onRevealTimeoutRef.current?.();
    }, revealTimeoutMs);
    return () => window.clearTimeout(timer);
  }, [hasFrameSource, sourceReady, frameLoaded, frameRevealTimedOut, revealTimeoutMs, frameIdentity]);

  const backgroundLoading = hasFrameSource && !frameLoaded && frameRevealTimedOut;

  useEffect(() => {
    onBackgroundLoadingChangeRef.current?.(backgroundLoading);
    return () => {
      onBackgroundLoadingChangeRef.current?.(false);
    };
  }, [backgroundLoading]);

  useEffect(() => {
    setCopiedCode(false);
  }, [selectedFile]);

  const grouped = useMemo(() => groupProjectFiles(files), [files]);
  const selectOptions = useMemo(() => {
    const ordered = [
      ...grouped.rootFiles,
      ...grouped.folders.flatMap(folder => folder.files),
    ];
    return ordered.map(filePath => ({
      value: filePath,
      label: filePath,
    }));
  }, [grouped]);
  const lineCount = useMemo(() => (fileContent ? fileContent.split('\n').length : 0), [fileContent]);
  const activeMeta = useMemo(() => codeFileMeta(selectedFile), [selectedFile]);

  const preset = designViewports.find(item => item.id === viewport) ?? designViewports[0];
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number } | null>(null);
  const hasFixedPreset = Boolean(preset.width && preset.height);

  useEffect(() => {
    if (mode !== 'preview' || !hasFixedPreset) {
      setStageSize(null);
      return;
    }
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const cs = typeof window !== 'undefined' ? window.getComputedStyle(el) : null;
      const padX = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 0;
      const padY = cs ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : 0;
      const width = Math.max(0, el.clientWidth - padX);
      const height = Math.max(0, el.clientHeight - padY);
      setStageSize(prev => (prev && prev.width === width && prev.height === height ? prev : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [mode, hasFixedPreset, viewport]);

  if (mode === 'code') {
    const handleCopyCode = async () => {
      if (!fileContent) return;
      try {
        await navigator.clipboard.writeText(fileContent);
        setCopiedCode(true);
        window.setTimeout(() => setCopiedCode(false), 1600);
        onNotify?.(t('Copied to clipboard'), 'info');
      } catch {
        onNotify?.(t('Could not copy to clipboard'), 'error');
      }
    };

    return (
      <div className="om-sa-code-view" data-sidebar-open={sidebarOpen || undefined}>
        {sidebarOpen && (
          <aside className="om-sa-code-sidebar" role="tablist" aria-label={t('Project files')}>
            <div className="om-sa-code-sidebar-head">
              <span>{t('Code files')}</span>
              <small
                title={
                  totalFiles && totalFiles > files.length
                    ? t('{shown} code files of {total} project files', { shown: files.length, total: totalFiles })
                    : undefined
                }
              >
                {totalFiles && totalFiles > files.length ? `${files.length}/${totalFiles}` : files.length}
              </small>
            </div>
            {grouped.rootFiles.map(filePath => {
              const meta = codeFileMeta(filePath);
              return (
                <Button
                  key={filePath}
                  variant="plain"
                  type="button"
                  role="tab"
                  aria-selected={selectedFile === filePath}
                  data-active={selectedFile === filePath || undefined}
                  title={filePath}
                  className="om-sa-code-file-row"
                  onClick={() => onSelectFile(filePath)}
                >
                  <RemixIcon name={meta.icon} size={13} className="om-sa-code-file-icon" data-tone={meta.tone} />
                  <span>{filePath}</span>
                </Button>
              );
            })}
            {grouped.folders.map(folder => {
              const containsActive = folder.files.includes(selectedFile);
              return (
                <details
                  key={folder.name}
                  className="om-sa-code-folder"
                  open={!folder.collapsedByDefault || containsActive || undefined}
                >
                  <summary className="om-sa-code-folder-head">
                    <RiArrowRightSLine size={12} className="om-sa-code-folder-chevron" />
                    <RiFolderLine size={13} className="om-sa-code-folder-icon om-sa-code-folder-icon-closed" />
                    <RiFolderOpenLine size={13} className="om-sa-code-folder-icon om-sa-code-folder-icon-open" />
                    <span className="om-sa-code-folder-name">{folder.name}</span>
                    <small className="om-sa-code-folder-count">{folder.files.length}</small>
                  </summary>
                  <div className="om-sa-code-folder-list">
                    {folder.files.map(filePath => {
                      const base = filePath.slice(folder.name.length + 1);
                      const meta = codeFileMeta(filePath);
                      return (
                        <Button
                          key={filePath}
                          variant="plain"
                          type="button"
                          role="tab"
                          aria-selected={selectedFile === filePath}
                          data-active={selectedFile === filePath || undefined}
                          title={filePath}
                          className="om-sa-code-file-row om-sa-code-file-nested"
                          onClick={() => onSelectFile(filePath)}
                        >
                          <RemixIcon name={meta.icon} size={13} className="om-sa-code-file-icon" data-tone={meta.tone} />
                          <span>{base}</span>
                        </Button>
                      );
                    })}
                  </div>
                </details>
              );
            })}
          </aside>
        )}

        <div className="om-sa-code-main">
          <div className="om-sa-code-header">
            <div className="om-sa-code-header-left">
              <Tooltip label={t('Project files')}>
                <Button size="xs"
                  variant="ghost"
                  className="motion-icon-button om-sa-code-sidebar-toggle"
                  data-active={sidebarOpen || undefined}
                  aria-label={t('Project files')}
                  onClick={() => setSidebarOpen(v => !v)}
                  icon={<RiSideBarLine size={14} />}
                />
              </Tooltip>
              {selectedFile && (
                <span className="om-sa-code-active-path" title={selectedFile}>
                  <RemixIcon name={activeMeta.icon} size={13} className="om-sa-code-file-icon" data-tone={activeMeta.tone} />
                  <span>{selectedFile}</span>
                </span>
              )}
              {selectOptions.length > 0 && (
                <div className="om-sa-code-file-select">
                  <Select
                    label={t('Project files')}
                    value={selectedFile || selectOptions[0].value}
                    options={selectOptions}
                    onCommit={onSelectFile}
                  />
                </div>
              )}
            </div>
            <div className="om-sa-code-header-right">
              {selectedFile && !loadingCode && !codeError && (
                <span className="om-sa-code-lang" data-tone={activeMeta.tone}>{activeMeta.lang}</span>
              )}
              {lineCount > 0 && !loadingCode && !codeError && (
                <span className="om-sa-code-meta">{t('{count} lines', { count: lineCount })}</span>
              )}
              <Tooltip label={t('Copy')}>
                <Button size="xs"
                  variant="ghost"
                  className="motion-icon-button om-sa-code-copy-btn"
                  data-copied={copiedCode || undefined}
                  aria-label={t('Copy')}
                  disabled={!fileContent || loadingCode}
                  onClick={() => void handleCopyCode()}
                  icon={(copiedCode ? <RiCheckLine size={14} /> : <RiFileCopyLine size={14} />)}
                />
              </Tooltip>
            </div>
          </div>

          <div className="om-sa-code-panel">
            {loadingCode ? (
              <div className="om-sa-viewer-loading">
                <Skeleton style={{ width: '60%', height: 18 }} />
                <Skeleton style={{ width: '100%', height: 180 }} />
              </div>
            ) : codeError ? (
              <div className="om-empty om-sa-viewer-empty" role="alert">
                <RiErrorWarningLine size={24} />
                <p>{codeError}</p>
              </div>
            ) : (
              <Suspense fallback={<div className="om-sa-viewer-loading"><Skeleton style={{ width: '100%', height: 180 }} /></div>}>
                <CodeViewer content={fileContent} />
              </Suspense>
            )}
          </div>
        </div>
      </div>
    );
  }

  const presetScale = preset.width && preset.height && stageSize && stageSize.width > 0 && stageSize.height > 0
    ? Math.min(stageSize.width / preset.width, stageSize.height / preset.height, 1)
    : 1;
  const isScaledPreset = Boolean(!fitTrialFrame && preset.width && preset.height && presetScale < 1);
  const frameStyle = !fitTrialFrame && preset.width && preset.height
    ? isScaledPreset
      ? {
          width: Math.max(1, Math.round(preset.width * presetScale)),
          height: Math.max(1, Math.round(preset.height * presetScale)),
          maxWidth: '100%',
          maxHeight: '100%',
          minHeight: 0,
        }
      : { width: preset.width, height: preset.height, maxWidth: '100%', maxHeight: '100%' }
    : undefined;
  const iframeElement = (
    <iframe
      ref={effectiveIframeRef}
      key={iframeKey}
      title={title}
      {...(sourceReady ? (srcDoc ? { srcDoc } : { src: previewUrl }) : {})}
      sandbox={sandbox}
      referrerPolicy="no-referrer"
      {...(allow ? { allow } : {})}
      onLoad={() => {
        if (!sourceReady) return;
        setLoadedFrameIdentity(frameIdentity);
        onIframeLoad?.();
      }}
    />
  );

  return (
    <div className="om-sa-iframe-stage" ref={stageRef} data-viewport={viewport} data-fit-trial-frame={fitTrialFrame || undefined}>
      <div
        className="om-sa-iframe-frame"
        ref={frameRef}
        style={frameStyle}
        data-scaled={isScaledPreset ? 'true' : undefined}
        data-viewport-width={isScaledPreset && preset.width ? preset.width : undefined}
        data-viewport-height={isScaledPreset && preset.height ? preset.height : undefined}
      >
        {!frameLoaded && !frameRevealTimedOut && (previewUrl || srcDoc || awaitingSource) && (
          <div
            className="om-sa-frame-skeleton"
            data-game-loading={loadingBrand || undefined}
            data-game-failed={startupState === 'failed' || undefined}
            role={loadingBrand ? 'status' : undefined}
            aria-label={loadingBrand ? t('Loading game…') : undefined}
            aria-hidden={loadingBrand ? undefined : true}
          >
            {startupState === 'failed' ? (
              <>
                <span>{t('This game could not be loaded.')}</span>
                <Button size="sm" variant="secondary" onClick={() => {
                  reportedFrameOutcomeRef.current = null;
                  setStartup(null);
                  setLoadedFrameIdentity(null);
                  if (onRetry) onRetry();
                  else if (effectiveIframeRef.current) effectiveIframeRef.current.src = previewUrl;
                }}>{t('Retry')}</Button>
              </>
            ) : loadingBrand && posterUrl ? (
              <div className="om-gf-poster-layer">
                <img className="om-gf-poster-img" src={posterUrl} alt="" decoding="async" />
                <div className="om-gf-poster-loading" role="status">
                  <span className="om-gf-poster-spinner" aria-hidden="true" />
                  <span>{`${title} · ${t('Loading…')}`}</span>
                </div>
              </div>
            ) : loadingBrand ? (
              <OpenDesignLoadingMark height={26} />
            ) : (
              <Skeleton style={{ width: '100%', height: '100%' }} />
            )}
          </div>
        )}
        <div
          className="om-sa-iframe-scale-box"
          style={isScaledPreset && preset.width && preset.height
            ? {
                width: preset.width,
                height: preset.height,
                transform: `scale(${presetScale})`,
                transformOrigin: 'top left',
              }
            : undefined}
        >
          {iframeElement}
        </div>
        {overlay}
      </div>
    </div>
  );
}

type PreviewConsoleFilter = 'all' | 'errors' | 'warnings';

const PREVIEW_CONSOLE_ENTRY_LIMIT = 80;
interface PreviewConsoleLog {
  entries: BrowserConsoleEntry[];
  errors: BrowserConsoleEntry[];
  errorCount: number;
}
const EMPTY_PREVIEW_CONSOLE: PreviewConsoleLog = { entries: [], errors: [], errorCount: 0 };

function isPreviewConsoleError(entry: BrowserConsoleEntry): boolean {
  return entry.level === 'error' || entry.level === 'network';
}

function PreviewConsoleDrawer({
  entries,
  errorEntries,
  errorCount,
  filter,
  onChangeFilter,
  onAttachErrors,
  onFixWithAgent,
  onClear,
  onClose,
}: {
  entries: BrowserConsoleEntry[];
  errorEntries: BrowserConsoleEntry[];
  errorCount: number;
  filter: PreviewConsoleFilter;
  onChangeFilter: (next: PreviewConsoleFilter) => void;
  onAttachErrors: () => void;
  onFixWithAgent?: () => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const visibleEntries = useMemo(() => {
    if (filter === 'errors') return errorEntries;
    if (filter === 'warnings') return entries.filter(e => e.level === 'warn');
    return entries;
  }, [entries, errorEntries, filter]);

  return (
    <div className="om-sa-console-drawer" role="region" aria-label={t('Console & errors')}>
      <div className="om-sa-console-head">
        <div className="om-sa-console-title">
          <RiTerminalBoxFill size={14} />
          <span>{t('Console')}</span>
          {errorCount > 0 && (
            <span className="om-sa-console-badge">{errorCount}</span>
          )}
          <div className="om-sa-console-filters" role="group" aria-label={t('Console & errors')}>
            {(['all', 'errors', 'warnings'] as PreviewConsoleFilter[]).map(tab => (
              <Button
                key={tab}
                variant="plain"
                type="button"
                className="om-sa-console-filter-btn"
                data-active={filter === tab || undefined}
                onClick={() => onChangeFilter(tab)}
              >
                {t(tab === 'all' ? 'All' : tab === 'errors' ? 'Errors' : 'Warnings')}
              </Button>
            ))}
          </div>
        </div>
        <div className="om-sa-console-actions">
          <Button
            variant="plain"
            type="button"
            className="om-sa-toolbar-btn"
            disabled={!entries.length}
            onClick={onAttachErrors}
          >
            <RiAddLine size={13} />
            <span>{t('Attach errors')}</span>
          </Button>
          {onFixWithAgent && <Button
            variant="plain"
            type="button"
            className="om-sa-toolbar-btn om-sa-console-fix-btn"
            disabled={!entries.length}
            onClick={onFixWithAgent}
          >
            <RiSparklingLine size={13} />
            <span>{t('Fix with Agent')}</span>
          </Button>}
          <Button
            variant="plain"
            type="button"
            className="om-sa-toolbar-btn"
            disabled={!entries.length}
            onClick={onClear}
          >
            <span>{t('Clear')}</span>
          </Button>
          <Button
            variant="plain"
            className="om-sa-annot-close-btn"
            aria-label={t('Close console')}
            onClick={onClose}
          >
            <RiCloseLine size={14} />
          </Button>
        </div>
      </div>
      <div className="om-sa-console-list">
        {visibleEntries.length === 0 ? (
          <div className="om-sa-console-empty">{t('No console messages or failed requests yet.')}</div>
        ) : (
          visibleEntries.map(entry => (
            <div key={entry.id} className="om-sa-console-row" data-level={entry.level}>
              <span className="om-sa-console-level">
                {isPreviewConsoleError(entry) && (
                  <RiAlertLine size={12} />
                )}
                {entry.level}
              </span>
              <span className="om-sa-console-text">{entry.text}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function generatePreviewBridgeToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return `omb_${hex}`;
  }
  return `omb_${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
}

function useIframePreviewBridge({
  artifactId,
  reloadKey = 0,
  accountEpoch = 0,
  enabled,
  pickEnabled,
  rawPreviewPath,
  chatId,
  pageTitle,
  onConsoleEntry,
  captureRef,
}: {
  artifactId?: string;
  reloadKey?: number;
  accountEpoch?: number;
  enabled: boolean;
  pickEnabled: boolean;
  rawPreviewPath: string;
  chatId: string | null;
  pageTitle: string;
  onConsoleEntry: (entry: BrowserConsoleEntry) => void;
  captureRef?: RefObject<(() => Promise<string | null>) | null>;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  // Rotate the bridge token whenever the active artifact or reload generation changes so late
  // postMessages from an unloading iframe cannot leak into another artifact's state or console.
  const bridgeToken = useMemo(() => generatePreviewBridgeToken(), [artifactId, reloadKey, accountEpoch]);
  const bridgeTokenRef = useRef(bridgeToken);
  bridgeTokenRef.current = bridgeToken;
  const [pickedElement, setPickedElement] = useState<BrowserPickedElement | null>(null);
  const onConsoleEntryRef = useRef(onConsoleEntry);
  onConsoleEntryRef.current = onConsoleEntry;
  const captureResolversRef = useRef<Map<string, (dataUrl: string | null) => void>>(new Map());
  const consoleSeqRef = useRef(0);

  const expectedOrigin = useMemo(() => {
    if (!rawPreviewPath || !isIsolatedGameFrame(rawPreviewPath)) return null;
    try {
      return new URL(rawPreviewPath, window.location.href).origin;
    } catch {
      return null;
    }
  }, [rawPreviewPath]);
  const postTargetOrigin = expectedOrigin ?? '*';

  const matchesEvent = useCallback((event: MessageEvent): boolean => {
    const iframeWindow = iframeRef.current?.contentWindow;
    if (!iframeWindow || event.source !== iframeWindow) return false;
    if (expectedOrigin) {
      return event.origin === expectedOrigin;
    }
    // Non-isolated sandboxes omit `allow-same-origin` and post from an opaque `'null'` origin
    // (while same-origin unsandboxed frames use `window.location.origin` and synthetic DOM events default to `''`).
    return event.origin === 'null' || event.origin === window.location.origin || event.origin === '';
  }, [expectedOrigin]);

  const bridgedPreviewUrl = useMemo(() => {
    if (!rawPreviewPath) return '';
    const sep = rawPreviewPath.includes('?') ? '&' : '?';
    return `${rawPreviewPath}${sep}omBridge=${encodeURIComponent(bridgeToken)}`;
  }, [rawPreviewPath, bridgeToken]);

  const syncPickMode = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const msg = { type: 'om:preview-mode', token: bridgeTokenRef.current, pick: enabled && pickEnabled };
    try {
      win.postMessage(msg, postTargetOrigin);
    } catch { /* ignore detached frame */ }
  }, [enabled, pickEnabled, postTargetOrigin]);

  useEffect(() => {
    syncPickMode();
  }, [syncPickMode, bridgeToken]);

  useEffect(() => {
    setPickedElement(null);
    for (const resolve of captureResolversRef.current.values()) {
      resolve(null);
    }
    captureResolversRef.current.clear();
  }, [bridgeToken]);

  useEffect(() => {
    if (!pickEnabled) setPickedElement(null);
  }, [pickEnabled, rawPreviewPath]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!matchesEvent(event)) return;
      const msg = event.data;
      if (!msg || typeof msg !== 'object' || msg.token !== bridgeTokenRef.current) return;

      if ((msg.type === 'om:preview-pick' || msg.type === 'om:design-pick') && msg.element) {
        const raw = msg.element as Record<string, unknown>;
        const r = msg.rect as { x?: number; y?: number; width?: number; height?: number } | undefined;
        const vp = msg.viewport as { width?: number; height?: number } | undefined;
        const tagName = String(raw.tagName || raw.tag || 'div').toLowerCase();
        const rectObj = (raw.rect as { x?: number; y?: number; width?: number; height?: number } | undefined) ?? r;
        const vpObj = (raw.viewport as { width?: number; height?: number } | undefined) ?? vp;
        const selector = String(raw.selector || tagName);
        const rawText = typeof raw.text === 'string' ? raw.text : undefined;
        const classes = Array.isArray(raw.classes) ? raw.classes.map(String) : undefined;
        const rawPageUrl = typeof raw.pageUrl === 'string' && raw.pageUrl ? raw.pageUrl : rawPreviewPath;
        setPickedElement(sanitizeGamePickedElement({
          tagName,
          selector,
          ...(typeof raw.id === 'string' && raw.id ? { id: raw.id } : typeof raw.elementId === 'string' && raw.elementId ? { id: raw.elementId } : {}),
          ...(classes?.length ? { classes } : {}),
          label: String(raw.label || rawText?.slice(0, 48) || selector),
          ...(rawText ? { text: rawText } : {}),
          htmlPreview: String(raw.htmlPreview || raw.html || raw.htmlHint || ''),
          styles: (raw.styles && typeof raw.styles === 'object' ? raw.styles : {}) as Record<string, string>,
          rect: {
            x: Math.round(rectObj?.x ?? 0),
            y: Math.round(rectObj?.y ?? 0),
            width: Math.round(rectObj?.width ?? 40),
            height: Math.round(rectObj?.height ?? 24),
          },
          viewport: {
            width: Math.max(1, Math.round(vpObj?.width ?? frameRef.current?.clientWidth ?? 1280)),
            height: Math.max(1, Math.round(vpObj?.height ?? frameRef.current?.clientHeight ?? 800)),
          },
          pageUrl: rawPageUrl,
          pageTitle: typeof raw.pageTitle === 'string' && raw.pageTitle ? raw.pageTitle : pageTitle,
          ...(typeof raw.componentName === 'string' && raw.componentName ? { componentName: raw.componentName } : {}),
          ...(typeof raw.sourceFile === 'string' && raw.sourceFile ? { sourceFile: raw.sourceFile } : {}),
          ...(typeof raw.sourceLine === 'number' ? { sourceLine: raw.sourceLine } : {}),
          ...(typeof raw.sourceColumn === 'number' ? { sourceColumn: raw.sourceColumn } : {}),
        }));
        return;
      }

      if (msg.type === 'om:preview-console' && typeof msg.text === 'string') {
        const level = msg.level === 'warn' ? 'warn' : msg.level === 'log' ? 'log' : 'error';
        const cleanUrl = typeof msg.url === 'string' && msg.url ? sanitizeGamePreviewPageUrl(msg.url) : undefined;
        onConsoleEntryRef.current({
          id: `pv-${++consoleSeqRef.current}-${Date.now()}`,
          level,
          text: sanitizePreviewBridgeText(msg.text, isolatedPreviewOrigin()).slice(0, 600),
          ...(cleanUrl ? { url: cleanUrl } : {}),
          ...(typeof msg.line === 'number' ? { line: msg.line } : {}),
          timestamp: typeof msg.timestamp === 'number' ? msg.timestamp : Date.now(),
        });
        return;
      }

      if (msg.type === 'om:preview-capture-result') {
        const requestId = String(msg.requestId || '');
        const resolver = captureResolversRef.current.get(requestId);
        if (resolver) {
          captureResolversRef.current.delete(requestId);
          resolver(typeof msg.dataUrl === 'string' && msg.dataUrl.startsWith('data:image/png;base64,') ? msg.dataUrl : null);
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [matchesEvent, rawPreviewPath, pageTitle]);

  const captureCanvasOrSnapshot = useCallback(async (signal?: AbortSignal): Promise<string | null> => {
    const win = iframeRef.current?.contentWindow;
    if (win) {
      const requestId = `cap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const captureTimeoutMs = expectedOrigin ? 2500 : 450;
      const canvasUrl = await new Promise<string | null>(resolve => {
        const timer = setTimeout(() => {
          captureResolversRef.current.delete(requestId);
          resolve(null);
        }, captureTimeoutMs);
        captureResolversRef.current.set(requestId, dataUrl => {
          clearTimeout(timer);
          resolve(dataUrl);
        });
        try {
          win.postMessage({ type: 'om:preview-capture', token: bridgeTokenRef.current, requestId }, postTargetOrigin);
        } catch {
          clearTimeout(timer);
          captureResolversRef.current.delete(requestId);
          resolve(null);
        }
      });
      if (canvasUrl) return canvasUrl;
    }

    if (chatId && rawPreviewPath && !signal?.aborted) {
      // Strip isolated origin, signed preview token path segments, and query params so server-side
      // snapshot endpoints receive a canonical relative `/motion-api/games/:id/play/...` path.
      const sanitizedPath = sanitizeGamePreviewPageUrl(rawPreviewPath);
      const cleanPath = (() => {
        try {
          return new URL(sanitizedPath, window.location.href).pathname;
        } catch {
          return sanitizedPath.split('?')[0];
        }
      })();
      const logicalWidth = Number(frameRef.current?.dataset.viewportWidth) || frameRef.current?.clientWidth || 1280;
      const logicalHeight = Number(frameRef.current?.dataset.viewportHeight) || frameRef.current?.clientHeight || 800;
      const w = Math.max(240, Math.round(logicalWidth));
      const h = Math.max(240, Math.round(logicalHeight));
      try {
        const shot = await captureSuperAgentPreviewSnapshot(chatId, cleanPath, w, h, signal);
        return shot.dataUrl || null;
      } catch {
        return null;
      }
    }
    return null;
  }, [chatId, rawPreviewPath, expectedOrigin, postTargetOrigin]);

  useEffect(() => {
    if (!captureRef) return;
    if (enabled) {
      captureRef.current = captureCanvasOrSnapshot;
      return () => {
        if (captureRef.current === captureCanvasOrSnapshot) captureRef.current = null;
      };
    }
    return undefined;
  }, [enabled, captureRef, captureCanvasOrSnapshot]);

  const getContentBounds = useCallback((): AnnotationContentBounds | null => {
    const el = frameRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const logicalWidth = Number(el.dataset.viewportWidth) || Math.round(rect.width);
    const logicalHeight = Number(el.dataset.viewportHeight) || Math.round(rect.height);
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      vpWidth: pickedElement?.viewport.width || logicalWidth,
      vpHeight: pickedElement?.viewport.height || logicalHeight,
    };
  }, [pickedElement?.viewport.width, pickedElement?.viewport.height]);

  return {
    frameRef,
    iframeRef,
    bridgeToken,
    expectedOrigin,
    postTargetOrigin,
    matchesEvent,
    bridgedPreviewUrl,
    pickedElement,
    syncPickMode,
    getContentBounds,
    captureCanvasOrSnapshot,
  };
}

export interface GameFeedPaneBridge {
  currentGame: GameCard | null;
  nextGame?: GameCard | null;
  nextGames?: readonly GameCard[];
  previousGame?: GameCard | null;
  canGoPrevious?: boolean;
  totalPoolCount: number;
  libraryCount?: number;
  transitionDirection: FeedTransitionDirection;
  cycledNotice: boolean;
  onNextGame: () => void;
  onPreviousGame: () => void;
  onSurpriseMe: () => void;
  onGameUpdated?: (game: GameCard) => void;
  leaderboardOrigin?: LeaderboardOrigin | null;
}

function matchCurrentFeedGame(artifact: SuperAgentArtifact, game?: GameCard | null) {
  if (!game || (game.id !== artifact.projectId && artifact.id !== `game:${game.id}` && !artifact.id.startsWith(`game:${game.id}@`))) return null;
  const publication = gameTrialPublication(artifact.url);
  return !publication || game.templatePublicationId === publication ? game : null;
}

type GameArtifactMeta = {
  game?: GameCard;
  trailerUrl: string | null;
  source: GameCard['source'] | null;
  multiplayer: boolean;
  orientation?: GameCard['orientation'];
  shareStats?: GameCard['shareStats'];
  status?: GameCard['status'];
  createdAt?: string;
  updatedAt?: string;
  coverUrl?: string;
};

function getGamePreviewBuildState(
  artifact: SuperAgentArtifact | null,
  game: GameCard | null,
  chatId: string | null,
  chatRunning?: boolean,
) {
  const hasPlayablePreview = Boolean(
    artifact?.buildPhase === 'playable_preview'
    || artifact?.buildPhase === 'ready'
    || artifact?.playableRevision,
  );
  const activeArtifactBuild = Boolean(
    artifact?.projectId
    && artifact.buildPhase === 'building'
    && !hasPlayablePreview
    && (chatId ? chatRunning === true : false),
  );
  const unfinishedLocalGame = Boolean(artifact?.projectId && game?.source === 'mine' && !isPlayableGameCopy(game) && !isPlayableRemixDraft(game));
  const unfinishedBuild = !hasPlayablePreview && (
    (unfinishedLocalGame && (game?.status === 'building' || (game?.status === 'draft' && activeArtifactBuild)))
    || (!game && activeArtifactBuild)
  );
  const isBuilding = unfinishedBuild && (chatId ? chatRunning === true : true);
  // Keep the stopped card when the turn ended without producing a playable preview.
  const stalledBuild = unfinishedLocalGame && game?.status === 'building' && !hasPlayablePreview && !isBuilding && artifact?.buildPhase === 'building';
  const isDraftOrFailed = (!isBuilding && unfinishedLocalGame && (game?.status === 'draft' || game?.status === 'failed')) || stalledBuild;
  return { hasPlayablePreview, isBuilding, stalledBuild, isDraftOrFailed };
}

function GameProjectArtifactView({
  artifact,
  deliveryCard,
  bundledMatch,
  communityMatch,
  isTrial,
  chatId,
  chatRunning,
  mode,
  viewport,
  reloadKey,
  requestedCodeFile,
  annotateActive,
  annotTool,
  onToolChange,
  screenshotAction,
  showAnnotationCloseButton,
  onConsoleEntry,
  captureRef,
  onSubmitAnnotation,
  onCloseAnnotate,
  onNotify,
  gameMeta,
  previewBuild,
  onGameMeta,
  onBuildUpdateState,
  onBackgroundLoadingChange,
  gameFeed,
  trialActionRail,
  canRemixFeed,
  feedViewportOverride,
  onReloadPreview,
  onFeedRemix,
  onFeedShare,
  feedShareControl,
  onFeedOpenExternal,
  onFeedOpenInGameStudio,
  onFeedSignIn,
  audioMuted = false,
  audioVolume = 1,
  onChangeAudioPref,
  buildStartedAt = null,
  onPlayWhileBuilding,
}: {
  artifact: SuperAgentArtifact;
  deliveryCard?: GameCard;
  bundledMatch?: GameCard;
  communityMatch?: GameCard;
  isTrial: boolean;
  chatId: string | null;
  chatRunning?: boolean;
  mode: 'preview' | 'code' | 'trailer';
  viewport: DesignViewportId;
  feedViewportOverride?: 'desktop' | 'tablet' | 'mobile';
  reloadKey: number;
  requestedCodeFile?: { path: string; seq: number } | null;
  annotateActive: boolean;
  annotTool: AnnotationOverlayTool;
  onToolChange: (tool: AnnotationOverlayTool) => void;
  screenshotAction?: ReactNode;
  showAnnotationCloseButton: boolean;
  onConsoleEntry: (entry: BrowserConsoleEntry) => void;
  captureRef: RefObject<(() => Promise<string | null>) | null>;
  onSubmitAnnotation: (payload: BrowserAnnotationSubmitPayload, sendImmediately: boolean) => Promise<void>;
  onCloseAnnotate: () => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  gameMeta: GameCard | null;
  previewBuild: ReturnType<typeof getGamePreviewBuildState>;
  onGameMeta?: (meta: GameArtifactMeta) => void;
  onBuildUpdateState?: (state: { hasPendingUpdate: boolean; isOptimizing: boolean }) => void;
  onBackgroundLoadingChange?: (loading: boolean) => void;
  gameFeed?: GameFeedPaneBridge;
  trialActionRail?: { game: GameCard; feed: GameFeedPaneBridge };
  canRemixFeed?: boolean;
  onReloadPreview: () => void;
  onFeedRemix?: () => void;
  onFeedShare?: () => void;
  feedShareControl?: ReactNode;
  onFeedOpenExternal?: () => void;
  onFeedOpenInGameStudio?: () => void;
  onFeedSignIn?: () => void;
  audioMuted?: boolean;
  audioVolume?: number;
  onChangeAudioPref?: (next: GameAudioPref) => void;
  buildStartedAt?: number | null;
  /** 'play' leaves for a community game; 'follow' only keeps the build tracked for the ready notice. */
  onPlayWhileBuilding?: (artifact: SuperAgentArtifact, intent?: 'play' | 'follow') => void;
}) {
  const { t } = useI18n();
  // Touchpoint 09 outcome: the build-wait strip unmounts when the build finishes, often while the visitor is at checkout.
  const buildWaitCloudWeb = useBuildWaitCloudWebMode();
  // Cloud Web follows the hosted checkout through markExternalCheckoutPending in the strip instead.
  const markBuildWaitCheckoutReturn = useCheckoutReturnRefresh('creative_studio', 'header_pricing', { studioId: 'game', modality: 'all' }, { enabled: !buildWaitCloudWeb });
  const { account: feedAccount } = useAccountSummary({
    eager: isTrial && Boolean(gameFeed) && getMotionSignedIn() === undefined,
  });
  const feedSignedIn = feedAccount
    ? feedAccount.state === 'signed-in'
    : Boolean(getMotionSignedIn());
  const projectId = artifact.projectId || '';
  const trialPublication = gameTrialPublication(artifact.url);
  const presentedKey = artifact.presentedAt ?? '';
  const revisionKey = `${artifact.revision ?? ''}:${presentedKey}:${reloadKey}`;
  const deliveredRevision = readyShelfRevision(deliveryCard);
  const targetPlayableRevision = deliveredRevision || artifact.playableRevision || artifact.revision || '';

  const [mountedState, setMountedState] = useState(() => ({
    artifactId: artifact.id,
    revision: targetPlayableRevision,
    shelfRevision: deliveredRevision,
    reloadKey,
  }));
  const hasInteractedRef = useRef(false);
  const lastAutoRefreshKeyRef = useRef('');
  const programmaticFocusAtRef = useRef(0);
  const iframeInteractionCleanupRef = useRef<(() => void) | null>(null);
  const markUserInteracted = useCallback(() => {
    hasInteractedRef.current = true;
  }, []);

  useEffect(() => {
    const next = { artifactId: artifact.id, revision: targetPlayableRevision, shelfRevision: deliveredRevision, reloadKey };
    if (mountedState.artifactId !== artifact.id || mountedState.reloadKey !== reloadKey) {
      hasInteractedRef.current = false;
      lastAutoRefreshKeyRef.current = '';
      setMountedState(next);
      return;
    }
    if (targetPlayableRevision && targetPlayableRevision !== mountedState.revision && !hasInteractedRef.current) {
      const refreshKey = `${artifact.id}:${mountedState.revision}->${targetPlayableRevision}`;
      if ((mountedState.revision || deliveredRevision) && lastAutoRefreshKeyRef.current !== refreshKey) {
        lastAutoRefreshKeyRef.current = refreshKey;
        reportGamePreviewRefresh('preview_auto_refresh', deliveryCard ?? gameMeta, projectId);
      }
      setMountedState(next);
    }
  }, [artifact.id, reloadKey, targetPlayableRevision, deliveredRevision, mountedState, deliveryCard, gameMeta, projectId]);

  // A draft becoming ready should request its delivered files on the first playable render.
  const useMountedRevision = mountedState.artifactId === artifact.id && mountedState.reloadKey === reloadKey
    && (!deliveredRevision || hasInteractedRef.current);
  const effectiveRevision = useMountedRevision ? mountedState.revision : targetPlayableRevision;
  const mountedShelfRevision = useMountedRevision ? mountedState.shelfRevision : deliveredRevision;

  const [bundledBlobUrl, setBundledBlobUrl] = useState<string | null>(null);
  const [handoffText, setHandoffText] = useState<string | null>(() => (projectId ? storedInstruction(projectId) : null));
  const [copiedHandoff, setCopiedHandoff] = useState(false);
  const metaIdentity = `${projectId}:${trialPublication ?? ''}`;
  const lastMetaProjectIdRef = useRef(metaIdentity);

  useEffect(() => {
    const instantMeta = deliveryCard ?? matchCurrentFeedGame(artifact, trialPublication ? gameMeta : gameFeed?.currentGame) ?? bundledMatch ?? communityMatch ?? null;
    const switchedProject = lastMetaProjectIdRef.current !== metaIdentity;
    lastMetaProjectIdRef.current = metaIdentity;
    if (switchedProject) {
      setBundledBlobUrl(null);
      setCopiedHandoff(false);
      setHandoffText(projectId ? storedInstruction(projectId) : null);
    }
    if (!projectId) {
      onGameMeta?.({
        game: communityMatch,
        trailerUrl: null,
        source: communityMatch ? 'community' : null,
        multiplayer: communityMatch?.multiplayer === true,
        orientation: communityMatch?.orientation,
      });
      return;
    }
    if (instantMeta) {
      const trailerUrl = instantMeta.trailer?.status === 'ready' && instantMeta.trailer.videoUrl
        ? gameResourceUrl(instantMeta.trailer.videoUrl.replace(/^\/api\//, '/motion-api/'))
        : null;
      onGameMeta?.({
        game: instantMeta,
        trailerUrl,
        source: instantMeta.source ?? (bundledMatch ? 'template' : 'mine'),
        multiplayer: instantMeta.multiplayer === true,
        orientation: instantMeta.orientation,
        shareStats: instantMeta.shareStats,
        status: instantMeta.status,
        createdAt: instantMeta.createdAt,
        updatedAt: instantMeta.updatedAt,
        coverUrl: resolvePublishCoverUrl(instantMeta),
      });
      if (deliveryCard) return;
      if (trialPublication && instantMeta.templatePublicationId === trialPublication && hasPlayDetails(instantMeta)) return;
    }
    let cancelled = false;
    let revoked: string | null = null;
    void lookupGameForPlay(projectId, trialPublication)
      .then(found => {
        if (cancelled) return;
        const trailerUrl = found?.trailer?.status === 'ready' && found.trailer.videoUrl
          ? gameResourceUrl(found.trailer.videoUrl.replace(/^\/api\//, '/motion-api/'))
          : null;
        onGameMeta?.({
          game: found ?? instantMeta ?? undefined,
          trailerUrl,
          source: found?.source ?? (bundledMatch ? 'template' : 'mine'),
          multiplayer: (found ?? bundledMatch)?.multiplayer === true,
          orientation: (found ?? bundledMatch)?.orientation,
          shareStats: found?.shareStats,
          status: found?.status,
          createdAt: found?.createdAt,
          updatedAt: found?.updatedAt,
          coverUrl: resolvePublishCoverUrl(found),
        });
      })
      .catch(() => {
        if (cancelled) return;
        onGameMeta?.({
          game: instantMeta ?? undefined,
          trailerUrl: null,
          source: bundledMatch ? 'template' : 'mine',
          multiplayer: bundledMatch?.multiplayer === true,
          orientation: bundledMatch?.orientation,
        });
        // Keep single-file templates on the isolated cloud preview origin when configured instead
        // of downgrading to a same-origin blob: URL (which would bypass PREVIEW_PUBLIC_ORIGIN and omBridge).
        if (bundledMatch && !trialPublication && !isolatedPreviewOrigin()) {
          void playableUrl(bundledMatch).then(next => {
            if (cancelled) {
              if (next.startsWith('blob:')) URL.revokeObjectURL(next);
              return;
            }
            if (next.startsWith('blob:')) revoked = next;
            setBundledBlobUrl(next);
          }).catch(() => {});
        }
      });
    return () => {
      cancelled = true;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [artifact.id, projectId, trialPublication, revisionKey, bundledMatch, communityMatch, deliveryCard]);

  const { hasPlayablePreview, isBuilding, stalledBuild, isDraftOrFailed } = previewBuild;
  const isMultiplayer = gameMeta?.multiplayer === true || isMultiplayerGameArtifact(artifact);
  const hasPendingUpdate = Boolean(
    projectId
    && !isDraftOrFailed
    && !isBuilding
    && targetPlayableRevision
    && effectiveRevision
    && targetPlayableRevision !== effectiveRevision,
  );
  const isOptimizing = Boolean(
    projectId
    && chatRunning
    && !isDraftOrFailed
    && !isBuilding
    && (
      artifact.buildPhase === 'playable_preview'
      || (gameMeta?.source === 'mine' && gameMeta.status === 'building' && hasPlayablePreview)
    ),
  );

  useEffect(() => {
    onBuildUpdateState?.({ hasPendingUpdate, isOptimizing });
  }, [hasPendingUpdate, isOptimizing, onBuildUpdateState]);

  useEffect(() => () => {
    iframeInteractionCleanupRef.current?.();
    iframeInteractionCleanupRef.current = null;
    onBuildUpdateState?.({ hasPendingUpdate: false, isOptimizing: false });
  }, [onBuildUpdateState]);

  const prevChatRunningRef = useRef(Boolean(chatRunning));
  useEffect(() => {
    const wasRunning = prevChatRunningRef.current;
    prevChatRunningRef.current = Boolean(chatRunning);
    if (wasRunning && !chatRunning && hasPendingUpdate) {
      onNotify?.(t('Final version is ready — refresh when you’re ready to switch.'), 'info');
    }
  }, [chatRunning, hasPendingUpdate, onNotify, t]);

  useEffect(() => {
    if (!projectId || !isDraftOrFailed || isMultiplayer) return;
    let cancelled = false;
    void gameApi.handoff(projectId)
      .then(res => {
        if (cancelled) return;
        setHandoffText(res.agentInstruction);
        rememberInstruction(projectId, res.agentInstruction);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [projectId, isDraftOrFailed, isMultiplayer]);

  const trailerUrl = gameMeta?.trailer?.status === 'ready' && gameMeta.trailer.videoUrl
    ? gameResourceUrl(gameMeta.trailer.videoUrl.replace(/^\/api\//, '/motion-api/'))
    : null;

  const isExternalGame = !projectId && Boolean(artifact.url && /^https?:\/\//i.test(artifact.url));
  const nonEmbeddableExternal = Boolean(communityMatch?.external && !communityMatch.external.embeddable);

  const cloudPreview = useCloudDisklessMode() || Boolean(isolatedPreviewOrigin());
  const selectedRevision = resolveGameCloudTarget(artifact)?.revision;
  const previewRevision = selectedRevision ?? mountedShelfRevision;
  const previewPublication = trialPublication ?? (gameMeta?.id === projectId ? gameMeta.templatePublicationId : undefined);
  const defaultPreviewUrl = useMemo(() => {
    if (bundledBlobUrl) return bundledBlobUrl;
    if (projectId) {
      const pinned = previewRevision ? '&revision=' + encodeURIComponent(previewRevision) : '';
      const presentedParam = artifact.presentedAt ? `&p=${artifact.presentedAt}` : '';
      return `${gameTrialPath(projectId, previewPublication)}${previewPublication ? '&' : '?'}${cloudPreview ? 'updatedAt' : 'rev'}=${encodeURIComponent(effectiveRevision || String(reloadKey))}${presentedParam}${pinned}&r=${reloadKey}&gameStartup=1&omViewportGuard=1&audioBridge=1`;
    }
    return artifact.url || '';
  }, [bundledBlobUrl, cloudPreview, projectId, previewPublication, artifact.url, effectiveRevision, previewRevision, artifact.presentedAt, reloadKey]);
  const accountEpoch = usePrivateCacheEpoch();
  const privatePreviewEpoch = isTrial ? 0 : accountEpoch;
  const cloudGuest = useIsKnownCloudGuest();
  const privatePreviewBlocked = cloudPreview && !isTrial && cloudGuest;
  const [previewGrantRetry, setPreviewGrantRetry] = useState(0);
  const [storedIsolatedPreview, setIsolatedPreview] = useState<{ original: string; url: string; epoch: number; error?: string }>();
  const isolatedPreview = storedIsolatedPreview?.epoch === privatePreviewEpoch ? storedIsolatedPreview : undefined;
  const resolveIsolatedPreview = Boolean(
    projectId
    && !bundledBlobUrl
    && !isDraftOrFailed
    && !isBuilding
    && !isMultiplayer
    && (isTrial || cloudPreview || Boolean(previewRevision))
    && !trialActionRail,
  );
  const lastResolvedReloadKeyRef = useRef(reloadKey);
  useEffect(() => {
    const forceRefresh = reloadKey !== lastResolvedReloadKeyRef.current;
    lastResolvedReloadKeyRef.current = reloadKey;
    if (!resolveIsolatedPreview || privatePreviewBlocked) return;
    let live = true;
    const useCloudParams = cloudPreview || Boolean(previewRevision);
    void resolveGameFrameUrl(
      projectId,
      defaultPreviewUrl,
      useCloudParams
        ? {
            // Artifact timestamps invalidate the cache. Shelf pins select the actual playable files.
            ...(effectiveRevision && !previewPublication ? { cacheVersion: effectiveRevision } : {}),
            ...(previewRevision ? { revision: previewRevision } : {}),
            kind: previewPublication ? 'template' : (isTrial ? 'template' : 'project'),
            ...(previewPublication ? { templatePublicationId: previewPublication } : {}),
            ...(forceRefresh ? { forceRefresh: true } : {}),
          }
        : undefined,
    ).then(url => {
      if (live) setIsolatedPreview({ original: defaultPreviewUrl, url, epoch: privatePreviewEpoch });
    }).catch((error: Error) => {
      if (!live) return;
      if (isTrial && error.name === 'AbortError' && accountEpoch !== getPrivateCacheEpoch()) {
        // Preserve an already-loaded public trial, but retry a pending grant that
        // was retired by account hydration or sign-in.
        setPreviewGrantRetry(value => value + 1);
        return;
      }
      setIsolatedPreview({ original: defaultPreviewUrl, url: '', epoch: privatePreviewEpoch, error: error.message });
    });
    return () => { live = false; };
  }, [
    projectId,
    defaultPreviewUrl,
    resolveIsolatedPreview,
    effectiveRevision,
    previewRevision,
    previewPublication,
    cloudPreview,
    isTrial,
    reloadKey,
    privatePreviewEpoch,
    privatePreviewBlocked,
    previewGrantRetry,
  ]);
  const awaitingTrialPreview = privatePreviewBlocked || resolveIsolatedPreview && isolatedPreview?.original !== defaultPreviewUrl;
  const previewUrl = isolatedPreview?.original === defaultPreviewUrl ? isolatedPreview.url : defaultPreviewUrl;

  const effectiveMode: 'preview' | 'code' = !isTrial && projectId && mode === 'code' ? 'code' : 'preview';
  const canUsePreviewBridge = !isTrial && Boolean(projectId) && !bundledBlobUrl;
  const canUseTuningBridge = Boolean(projectId) && !isExternalGame && !bundledBlobUrl;
  const handleBridgeConsoleEntry = useCallback((entry: BrowserConsoleEntry) => {
    if (canUsePreviewBridge) onConsoleEntry(entry);
  }, [canUsePreviewBridge, onConsoleEntry]);
  const bridge = useIframePreviewBridge({
    artifactId: artifact.id,
    reloadKey,
    accountEpoch: privatePreviewEpoch,
    enabled: !awaitingTrialPreview && canUsePreviewBridge && !isDraftOrFailed && !isBuilding && mode === 'preview' && Boolean(previewUrl),
    pickEnabled: canUsePreviewBridge && annotateActive && mode === 'preview' && annotTool === 'select',
    rawPreviewPath: awaitingTrialPreview ? '' : previewUrl,
    chatId,
    pageTitle: artifact.title,
    onConsoleEntry: handleBridgeConsoleEntry,
    captureRef,
  });

  const code = useInspectableCodeFiles({
    enabled: effectiveMode === 'code',
    sourceKey: projectId,
    defaultPath: 'index.html',
    revisionKey: revisionKey + (selectedRevision ?? ''),
    requestedFile: requestedCodeFile,
    loadErrorFallback: t('Could not load game files'),
    loadFiles: async () => {
      const query = selectedRevision ? '?revision=' + encodeURIComponent(selectedRevision) : '';
      const res = await gameFetch(apiUrl(`games/${encodeURIComponent(projectId)}/files`) + query);
      if (!res.ok) throw new Error(t('Could not load game files'));
      const data = (await res.json()) as { files?: Array<{ path: string; bytes?: number }> };
      const allFiles = data.files ?? [];
      const codeFiles = allFiles.map(item => item.path).filter(isInspectableGameFile);
      const preferred =
        ['index.html', 'game.js', 'main.js', 'logic.js'].find(candidate => codeFiles.includes(candidate))
        ?? codeFiles[0]
        ?? '';
      return { preferred, files: codeFiles, totalFiles: allFiles.length };
    },
    readFile: async filePath => {
      const encoded = filePath.split('/').map(encodeURIComponent).join('/');
      const pinned = selectedRevision ? '&revision=' + encodeURIComponent(selectedRevision) : '';
      const res = await gameFetch(`/motion-api/games/${encodeURIComponent(projectId)}/play/${encoded}?r=${reloadKey}${pinned}`);
      if (!res.ok) throw new Error(t('Could not read file'));
      return res.text();
    },
  });

  const pendingFrameFocusRef = useRef(true);
  const focusGameFrame = useCallback(() => {
    if (effectiveMode !== 'preview' || annotateActive) return;
    requestAnimationFrame(() => {
      if (typeof document !== 'undefined') {
        const activeEl = document.activeElement;
        if (
          activeEl instanceof HTMLElement
          && (
            activeEl.tagName === 'INPUT'
            || activeEl.tagName === 'TEXTAREA'
            || activeEl.tagName === 'SELECT'
            || activeEl.isContentEditable
            || Boolean(activeEl.closest('[contenteditable="true"]'))
          )
        ) {
          return;
        }
      }
      const frame = bridge.iframeRef.current;
      if (!frame) return;
      programmaticFocusAtRef.current = Date.now();
      frame.focus({ preventScroll: true });
      try {
        frame.contentWindow?.focus();
      } catch {
        // Cross-origin frame focus may throw in strict sandboxes; element focus still succeeds.
      }
    });
  }, [effectiveMode, annotateActive, bridge.iframeRef]);

  const syncAudioState = useCallback(() => {
    const win = bridge.iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(
        { type: 'om:preview-audio', token: bridge.bridgeToken, muted: audioMuted, volume: audioVolume },
        bridge.postTargetOrigin,
      );
    } catch { /* ignore detached frame */ }
  }, [audioMuted, audioVolume, bridge.bridgeToken, bridge.iframeRef, bridge.postTargetOrigin]);

  useEffect(() => {
    if (effectiveMode !== 'preview' || isExternalGame) return;
    syncAudioState();
  }, [effectiveMode, isExternalGame, syncAudioState]);

  useEffect(() => {
    if (effectiveMode !== 'preview' || isExternalGame) return;
    const onMessage = (event: MessageEvent) => {
      if (!bridge.matchesEvent(event)) return;
      const data = event.data as { type?: unknown; token?: unknown } | null;
      if (data?.type !== 'om:audio-guard-ready') return;
      if (canUsePreviewBridge && typeof data.token === 'string' && data.token !== bridge.bridgeToken) return;
      syncAudioState();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [effectiveMode, isExternalGame, canUsePreviewBridge, bridge.bridgeToken, bridge.matchesEvent, syncAudioState]);

  const resolvedFeedGame = trialActionRail?.game
    ?? matchCurrentFeedGame(artifact, gameFeed?.currentGame) ?? gameMeta;
  const frameKey = `${projectId || artifact.id}:${effectiveRevision}:${previewPublication ?? ''}:${reloadKey}`;
  const resolvedWorkId = sanitizeV2EntityId(projectId || resolvedFeedGame?.id || communityMatch?.id || bundledMatch?.id);
  const knownGameSource = deliveryCard?.source ?? gameMeta?.source;
  const isOwnerPreview = !isTrial && (
    knownGameSource
      ? knownGameSource === 'mine'
      : Boolean(projectId && !communityMatch && !bundledMatch)
  );
  const loadScene: 'studio_preview' | 'gallery' = isOwnerPreview ? 'studio_preview' : 'gallery';
  const shouldTrackPreviewLoad = (
    mode === 'preview'
    && !trialActionRail
    && !isBuilding
    && !isDraftOrFailed
    && !nonEmbeddableExternal
    && !privatePreviewBlocked
    && Boolean(resolvedWorkId)
  );
  const hasIsolatedPreviewError = Boolean(
    shouldTrackPreviewLoad
    && isolatedPreview?.original === defaultPreviewUrl
    && isolatedPreview.error,
  );
  const v2LoadMetaRef = useRef<{
    workId: string | undefined;
    loadScene: 'studio_preview' | 'gallery';
    isOwnerView: boolean;
  }>({
    workId: resolvedWorkId,
    loadScene,
    isOwnerView: isOwnerPreview,
  });
  v2LoadMetaRef.current = {
    workId: resolvedWorkId,
    loadScene,
    isOwnerView: isOwnerPreview,
  };
  const v2LoadStateRef = useRef<{
    frameKey: string;
    loadId: string;
    startedAt: number;
    settled: boolean;
    workId: string | undefined;
    loadScene: 'studio_preview' | 'gallery';
    isOwnerView: boolean;
  } | null>(null);
  if (
    v2LoadStateRef.current
    && v2LoadStateRef.current.frameKey === frameKey
    && !v2LoadStateRef.current.settled
  ) {
    if (resolvedWorkId) v2LoadStateRef.current.workId = resolvedWorkId;
    v2LoadStateRef.current.loadScene = loadScene;
    v2LoadStateRef.current.isOwnerView = isOwnerPreview;
  }
  const settleV2PreviewLoad = useCallback(
    (
      expectedFrameKey: string,
      outcome: 'success' | 'failure' | 'cancelled',
      failure?: { code: 'network_error' | 'timeout' | 'runtime_error'; category: 'upstream' | 'infra' | 'product' },
    ) => {
      const state = v2LoadStateRef.current;
      if (!state || state.settled || state.frameKey !== expectedFrameKey || !state.workId) return;
      state.settled = true;
      trackV2WorkLoadFinished(
        {
          load_id: state.loadId,
          work_id: state.workId,
          load_scene: state.loadScene,
          is_owner_view: state.isOwnerView,
          outcome,
          ...(outcome === 'failure' && failure
            ? { failure_code: failure.code, failure_category: failure.category }
            : {}),
          duration_ms: Math.max(0, Date.now() - state.startedAt),
        },
        { studio: 'game', workType: 'game', traceId: state.loadId },
      );
    },
    [],
  );
  // Key strictly on [shouldTrackPreviewLoad, frameKey] so async gameMeta hydration
  // never tears down an active attempt or emits a spurious cancelled event mid-load.
  useEffect(() => {
    if (!shouldTrackPreviewLoad) {
      v2LoadStateRef.current = null;
      return;
    }
    const meta = v2LoadMetaRef.current;
    const state = {
      frameKey,
      loadId: generateRandomUuid(),
      startedAt: Date.now(),
      settled: false,
      workId: meta.workId,
      loadScene: meta.loadScene,
      isOwnerView: meta.isOwnerView,
    };
    v2LoadStateRef.current = state;
    return () => {
      if (!state.settled) {
        state.settled = true;
        if (state.workId) {
          trackV2WorkLoadFinished(
            {
              load_id: state.loadId,
              work_id: state.workId,
              load_scene: state.loadScene,
              is_owner_view: state.isOwnerView,
              outcome: 'cancelled',
              duration_ms: Math.max(0, Date.now() - state.startedAt),
            },
            { studio: 'game', workType: 'game', traceId: state.loadId },
          );
        }
      }
      if (v2LoadStateRef.current === state) {
        v2LoadStateRef.current = null;
      }
    };
  }, [shouldTrackPreviewLoad, frameKey]);
  useEffect(() => {
    if (!hasIsolatedPreviewError) return;
    settleV2PreviewLoad(frameKey, 'failure', { code: 'network_error', category: 'upstream' });
  }, [hasIsolatedPreviewError, frameKey, settleV2PreviewLoad]);
  const detailReportedIdRef = useRef<string | null>(null);
  const playReportedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!resolvedFeedGame) return;
    if (detailReportedIdRef.current === resolvedFeedGame.id) return;
    detailReportedIdRef.current = resolvedFeedGame.id;
    reportGameDetailShown(resolvedFeedGame);
  }, [resolvedFeedGame]);

  const handleReportedPlayOutcome = useCallback((targetGame: GameCard, outcome: 'success' | 'failure', attemptKey?: string) => {
    const key = attemptKey ?? `${targetGame.id}:${reloadKey}`;
    if (playReportedKeyRef.current === key) return;
    playReportedKeyRef.current = key;
    reportGameAction('play', outcome, targetGame);
  }, [reloadKey]);

  useEffect(() => {
    if (effectiveMode !== 'preview' || isBuilding) return;
    const onWindowBlur = () => {
      if (
        bridge.iframeRef.current
        && document.activeElement === bridge.iframeRef.current
        && Date.now() - programmaticFocusAtRef.current > 400
      ) {
        markUserInteracted();
      }
    };
    const onBridgeMessage = (event: MessageEvent) => {
      if (!bridge.matchesEvent(event)) return;
      const data = event.data as { type?: unknown; token?: unknown } | null;
      if (data && data.type === 'om:preview-user-interacted') {
        if (canUsePreviewBridge && typeof data.token === 'string' && data.token !== bridge.bridgeToken) return;
        markUserInteracted();
      }
    };
    const stageEl = bridge.frameRef.current;
    stageEl?.addEventListener('pointerdown', markUserInteracted, { capture: true, passive: true });
    stageEl?.addEventListener('touchstart', markUserInteracted, { capture: true, passive: true });
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('message', onBridgeMessage);
    return () => {
      stageEl?.removeEventListener('pointerdown', markUserInteracted, true);
      stageEl?.removeEventListener('touchstart', markUserInteracted, true);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('message', onBridgeMessage);
    };
  }, [effectiveMode, isBuilding, artifact.id, canUsePreviewBridge, bridge.bridgeToken, bridge.matchesEvent, bridge.iframeRef, bridge.frameRef, markUserInteracted]);

  useEffect(() => {
    if (effectiveMode === 'preview' && !annotateActive) {
      pendingFrameFocusRef.current = true;
      focusGameFrame();
    }
  }, [artifact.id, reloadKey, effectiveMode, annotateActive, focusGameFrame]);

  if (trialActionRail) {
    const { game, feed } = trialActionRail;
    return (
      <GameFeedStage
        game={game}
        nextGame={feed.nextGame}
        nextGames={feed.nextGames}
        previousGame={feed.previousGame}
        canGoPrevious={feed.canGoPrevious ?? Boolean(feed.previousGame)}
        libraryCount={feed.libraryCount}
        transitionDirection={feed.transitionDirection}
        cycledNotice={feed.cycledNotice}
        iframeRef={bridge.iframeRef}
        bridgeToken={canUseTuningBridge ? bridge.bridgeToken : undefined}
        onActiveFrameLoad={() => {
          if (!canUseTuningBridge) return;
          try {
            bridge.iframeRef.current?.contentWindow?.postMessage(
              { type: 'om:tuning-probe', token: bridge.bridgeToken },
              bridge.postTargetOrigin,
            );
          } catch { /* ignore detached frame */ }
        }}
        canRemix={Boolean(canRemixFeed) && !isExternalEmbedRemixBlocked(game.id)}
        reloadKey={reloadKey}
        useWarmFramePool
        loadScene="random_trial"
        viewportOverride={feedViewportOverride}
        audioPref={{ muted: audioMuted, volume: audioVolume }}
        onChangeAudioPref={onChangeAudioPref}
        onBackgroundLoadingChange={onBackgroundLoadingChange}
        onActivePlayOutcome={handleReportedPlayOutcome}
        onPrevious={feed.onPreviousGame}
        onNext={feed.onNextGame}
        onSurpriseMe={feed.onSurpriseMe}
        onReplay={onReloadPreview}
        onRemix={onFeedRemix ? (area => {
          reportGameClick(
            area === 'game_news' ? 'game_news' : 'game_detail',
            'remix_game',
            game,
            gameFeed?.leaderboardOrigin
              ? { leaderboard_id: gameFeed.leaderboardOrigin.id, leaderboard_data: gameFeed.leaderboardOrigin.data }
              : {},
          );
          onFeedRemix();
        }) : undefined}
        onShare={onFeedShare}
        shareControl={feedShareControl}
        onOpenExternal={onFeedOpenExternal}
        onOpenInGameStudio={onFeedOpenInGameStudio}
        isSignedIn={feedSignedIn}
        onSignIn={onFeedSignIn}
        onGameUpdated={feed.onGameUpdated}
      />
    );
  }

  if (mode === 'trailer' && trailerUrl) {
    return (
      <div className="om-sa-media-stage" data-kind="video">
        <ManagedMediaElement kind="video" src={trailerUrl} />
      </div>
    );
  }

  if (nonEmbeddableExternal && communityMatch?.external) {
    const cover = coverUrl(communityMatch);
    return (
      <div className="om-sa-game-external">
        {cover && <img src={cover} alt="" />}
        <div className="om-sa-game-external-card">
          <strong>{t('This game only runs on the creator’s site.')}</strong>
          <Button size="sm"
            variant="ghost"
            className="om-button h-auto"
            data-primary
            onClick={() => {
              handleReportedPlayOutcome(communityMatch, 'success');
              window.open(communityMatch.external!.url, '_blank', 'noopener,noreferrer');
            }}
          >
            <RiExternalLinkLine size={15} />
            <span>{t('Open original')}</span>
          </Button>
        </div>
      </div>
    );
  }

  if ((isBuilding || isDraftOrFailed) && isMultiplayer && mode === 'preview') {
    return (
      <div className="om-sa-game-draft-stage">
        <strong>{t('Game generation only supports single-player games.')}</strong>
      </div>
    );
  }

  if (isBuilding && mode === 'preview') {
    return (
      <GameBuildWaitStage
        startedAt={buildStartedAt}
        followKey={{ chatId, artifactId: artifact.id }}
        onCheckout={markBuildWaitCheckoutReturn}
        onPlayWhileWaiting={onPlayWhileBuilding ? () => {
          reportGameClick('game_build_wait', 'play_while_waiting', gameMeta);
          onPlayWhileBuilding(artifact, 'play');
        } : undefined}
        // Both entries need a chat to follow; a standalone preview offers neither.
        onEnableNotifications={onPlayWhileBuilding ? () => {
          reportGameClick('game_build_wait', 'enable_notifications', gameMeta);
          onPlayWhileBuilding(artifact, 'follow');
        } : undefined}
      />
    );
  }

  if (isDraftOrFailed && mode === 'preview') {
    const stopped = gameMeta?.status === 'failed' || stalledBuild;
    const copyInstruction = async () => {
      if (!handoffText) return;
      try {
        await navigator.clipboard.writeText(handoffText);
        setCopiedHandoff(true);
        onNotify?.(t('Instruction copied'), 'info');
      } catch {
        onNotify?.(t('Could not copy to clipboard'), 'error');
      }
    };
    return (
      <div className="om-sa-game-draft-stage" data-tone={gameMeta?.status}>
        {stopped ? <RiErrorWarningLine size={24} /> : <RiRobotLine size={24} />}
        <strong>{stopped ? t('The Agent stopped before finishing this game.') : t('Waiting for your Agent')}</strong>
        <p className="om-muted">{t('Send a prompt in Super Agent or copy the MCP instruction into Codex or Claude Code.')}</p>
        <div className="om-sa-game-draft-actions">
          <Button size="sm"
            variant="ghost"
            className="om-button h-auto"
            disabled={!handoffText}
            onClick={() => void copyInstruction()}
          >
            {copiedHandoff ? <RiCheckLine size={14} /> : <RiFileCopyLine size={14} />}
            <span>{copiedHandoff ? t('Instruction copied') : t('Copy instruction')}</span>
          </Button>
        </div>
      </div>
    );
  }

  if (isolatedPreview?.original === defaultPreviewUrl && isolatedPreview.error && effectiveMode === 'preview') {
    return (
      <div className="om-sa-iframe-stage" data-viewport={viewport}>
        <div className="om-sa-iframe-frame">
          <div className="om-sa-frame-skeleton" data-game-loading="true" data-game-failed="true" role="alert">
            <span className="om-gp-error">{t('Could not load game files')} · {isolatedPreview.error}</span>
            <Button size="sm" variant="secondary" onClick={onReloadPreview}>{t('Retry')}</Button>
          </div>
        </div>
      </div>
    );
  }

  const posterUrl = resolvedFeedGame
    ? (coverUrl(resolvedFeedGame) ?? genreCovers[resolvedFeedGame.genre] ?? null)
    : null;

  return (
    <ProjectPreviewCodeView
      frameKey={frameKey}
      title={artifact.title}
      previewUrl={awaitingTrialPreview ? '' : canUseTuningBridge ? (bridge.bridgedPreviewUrl || previewUrl) : previewUrl}
      sandbox={
        isExternalGame
          ? 'allow-scripts allow-same-origin allow-pointer-lock allow-popups'
          : `allow-scripts allow-forms allow-pointer-lock allow-popups allow-modals${isIsolatedGameFrame(previewUrl) ? ' allow-same-origin' : ''}`
      }
      allow="fullscreen; gamepad; autoplay; clipboard-write"
      mode={effectiveMode}
      viewport={viewport}
      fitTrialFrame={isTrial}
      files={code.files}
      totalFiles={code.totalFiles}
      selectedFile={code.selectedFile}
      onSelectFile={code.setSelectedFile}
      fileContent={code.fileContent}
      loadingCode={code.loadingCode}
      codeError={code.codeError}
      onNotify={onNotify}
      frameRef={bridge.frameRef}
      iframeRef={bridge.iframeRef}
      onIframeLoad={() => {
        iframeInteractionCleanupRef.current?.();
        iframeInteractionCleanupRef.current = null;
        try {
          const doc = bridge.iframeRef.current?.contentDocument;
          if (doc) {
            doc.addEventListener('pointerdown', markUserInteracted, { passive: true });
            doc.addEventListener('keydown', markUserInteracted, { passive: true });
            doc.addEventListener('touchstart', markUserInteracted, { passive: true });
            iframeInteractionCleanupRef.current = () => {
              try {
                doc.removeEventListener('pointerdown', markUserInteracted);
                doc.removeEventListener('keydown', markUserInteracted);
                doc.removeEventListener('touchstart', markUserInteracted);
              } catch {
                // fail-open: a detached document can no longer send interaction events.
              }
            };
          }
        } catch {
          // fail-open: cross-origin frames still have stage pointer and blur tracking.
        }
        if (resolvedFeedGame) handleReportedPlayOutcome(resolvedFeedGame, 'success');
        if (canUsePreviewBridge) bridge.syncPickMode();
        if (!isExternalGame) {
          syncAudioState();
          try {
            bridge.iframeRef.current?.contentWindow?.postMessage(
              { type: 'om:tuning-probe', token: bridge.bridgeToken },
              bridge.postTargetOrigin,
            );
          } catch { /* ignore detached frame */ }
        }
        if (pendingFrameFocusRef.current) {
          pendingFrameFocusRef.current = false;
          focusGameFrame();
        }
      }}
      onFrameReady={() => settleV2PreviewLoad(frameKey, 'success')}
      onFrameFailed={reason => settleV2PreviewLoad(
        frameKey,
        'failure',
        reason === 'timeout'
          ? { code: 'timeout', category: 'infra' }
          : { code: 'runtime_error', category: 'product' },
      )}
      loadingBrand
      posterUrl={posterUrl}
      awaitingSource={awaitingTrialPreview}
      revealTimeoutMs={isExternalGame ? EXTERNAL_IFRAME_REVEAL_TIMEOUT_MS : undefined}
      onRevealTimeout={isExternalGame ? () => {
        if (pendingFrameFocusRef.current) {
          pendingFrameFocusRef.current = false;
          focusGameFrame();
        }
        if (diagnosticsActive()) {
          let host = 'external';
          try {
            host = new URL(previewUrl).host || host;
          } catch {
            // Keep generic host fallback when the URL is malformed.
          }
          recordBrowserDiagnostic(
            'activity_iframe_slow',
            `game=${artifact.id.replace(/^game:/, '')} host=${host} revealAfterMs=${EXTERNAL_IFRAME_REVEAL_TIMEOUT_MS}`,
            '',
            `iframe-slow:${frameKey}`,
          );
        }
      } : undefined}
      onBackgroundLoadingChange={onBackgroundLoadingChange}
      onRetry={onReloadPreview}
      overlay={annotateActive && Boolean(projectId) && effectiveMode === 'preview' ? (
        <BrowserAnnotationOverlay
          mode="game-iframe"
          pageUrl={sanitizeGamePreviewPageUrl(previewUrl)}
          pageTitle={artifact.title}
          artifactId={artifact.id}
          artifactKind={artifact.kind}
          projectId={projectId || undefined}
          revision={effectiveRevision || artifact.revision || undefined}
          canSelectElement
          externalPickedElement={bridge.pickedElement}
          onToolChange={onToolChange}
          getContentBounds={bridge.getContentBounds}
          captureBaseScreenshot={bridge.captureCanvasOrSnapshot}
          screenshotAction={screenshotAction}
          showCloseButton={showAnnotationCloseButton}
          onSubmitAnnotation={onSubmitAnnotation}
          onClose={onCloseAnnotate}
        />
      ) : null}
    />
  );
}

function BrandKitArtifactView({
  artifact,
  reloadKey,
}: {
  artifact: SuperAgentArtifact;
  reloadKey: number;
}) {
  const { t } = useI18n();
  const kitId = artifact.kitId || '';
  const isCatalog = kitId.startsWith('catalog:');
  const catalogId = isCatalog ? kitId.slice('catalog:'.length) : '';
  const [savedKit, setSavedKit] = useState<BrandKit | null>(null);
  const [catalogEntry, setCatalogEntry] = useState<BrandCatalogEntry | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (!kitId) {
      setLoading(false);
      setError(t('Brand Kit identity is missing'));
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    const load = async () => {
      if (isCatalog) {
        const res = await gameFetch('/motion-api/brand-kits/catalog');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { entries: BrandCatalogEntry[] };
        const found = data.entries.find(item => item.id === catalogId) ?? null;
        if (!found) throw new Error(t('Brand Kit could not be found'));
        if (!cancelled) {
          setCatalogEntry(found);
          setSavedKit(null);
        }
      } else {
        const res = await gameFetch(`/motion-api/brand-kits/${encodeURIComponent(kitId)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { kit: BrandKit };
        if (!cancelled) {
          setSavedKit(data.kit);
          setCatalogEntry(null);
        }
      }
    };
    void load()
      .catch(err => {
        if (!cancelled) setError(err instanceof Error ? err.message : t('Could not load Brand Kit'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [kitId, isCatalog, catalogId, reloadKey, retryCount, t]);

  if (loading) {
    return (
      <div className="om-sa-viewer-loading">
        <Skeleton style={{ width: '48%', height: 24 }} />
        <Skeleton style={{ width: '100%', height: 220 }} />
      </div>
    );
  }
  if (error) {
    return (
      <div className="om-empty om-sa-viewer-empty" role="alert">
        <RiErrorWarningLine size={24} />
        <p>{error}</p>
        <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => setRetryCount(v => v + 1)}>
          {t('Retry')}
        </Button>
      </div>
    );
  }

  const title = savedKit ? savedKit.nameOverride || savedKit.name : catalogEntry?.name || artifact.title;
  const subtitle = savedKit
    ? savedKit.websiteUrl || savedKit.url
    : catalogEntry?.description || catalogEntry?.category;
  const sample = savedKit?.sample ?? catalogEntry?.sample;
  const swatches = (sample?.colors?.length ? sample.colors : catalogEntry?.colors ?? []).slice(0, 10);
  const style = sample?.style;

  return (
    <div className="om-sa-brand-view">
      <div className="om-sa-brand-head">
        <div>
          <h3>{title}</h3>
          {subtitle && <p className="om-muted">{subtitle}</p>}
        </div>
        {catalogEntry && (
          <span className="om-badge">{catalogEntry.category}</span>
        )}
      </div>

      {isCatalog ? (
        <div className="om-sa-brand-showcase">
          <iframe
            title={`${title} showcase`}
            src={brandCatalogFile(catalogId, 'showcase')}
            sandbox="allow-scripts"
          />
        </div>
      ) : savedKit?.preview ? (
        <div className="om-sa-brand-showcase">
          <ManagedMediaElement kind="video" src={gameResourceUrl(`/motion-api/brand-kits/${encodeURIComponent(savedKit.id)}/files/preview.mp4`)} />
        </div>
      ) : savedKit?.poster ? (
        <div className="om-sa-brand-showcase">
          <img src={gameResourceUrl(`/motion-api/brand-kits/${encodeURIComponent(savedKit.id)}/files/poster.png`)} alt={title} />
        </div>
      ) : null}

      {swatches.length > 0 && (
        <section className="om-sa-brand-section">
          <span className="om-eyebrow">{t('Palette')}</span>
          <div className="om-sa-brand-swatches">
            {swatches.map((hex, idx) => (
              <div key={`${hex}-${idx}`} className="om-sa-brand-swatch">
                <span className="om-sa-brand-swatch-chip" style={{ background: hex }} aria-hidden="true" />
                <code>{hex}</code>
              </div>
            ))}
          </div>
        </section>
      )}

      {style && (
        <section className="om-sa-brand-section">
          <span className="om-eyebrow">{t('Typography & surface tokens')}</span>
          <div className="om-sa-brand-tokens">
            <div><small>{t('Heading font')}</small><strong>{style.headingFont}</strong></div>
            <div><small>{t('Body font')}</small><strong>{style.bodyFont}</strong></div>
            <div><small>{t('Radius')}</small><strong>{style.radius}</strong></div>
          </div>
        </section>
      )}
    </div>
  );
}

function resolveRelativeDocPath(baseFilePath: string, targetPath: string): string {
  const normalizedTarget = targetPath.trim().replace(/\\/g, '/');
  if (!normalizedTarget) return normalizedTarget;
  if (normalizedTarget.startsWith('/') || /^[A-Za-z]:\//.test(normalizedTarget)) {
    return normalizedTarget;
  }
  const normalizedBase = baseFilePath.trim().replace(/\\/g, '/');
  const baseIsAbsolute = normalizedBase.startsWith('/');
  const baseParts = normalizedBase.split('/').filter(Boolean);
  baseParts.pop();
  const stack = [...baseParts];
  for (const seg of normalizedTarget.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') {
        stack.pop();
      } else if (!baseIsAbsolute) {
        stack.push('..');
      }
    } else {
      stack.push(seg);
    }
  }
  return (baseIsAbsolute ? '/' : '') + stack.join('/');
}

function WorkspaceFileArtifactView({
  artifact,
  chatId,
  workingDir,
  tvProjectId,
  tvWorkspaceId,
  reloadKey,
  onNotify,
  onOpenWebUrl,
  onOpenFilePath,
}: {
  artifact: SuperAgentArtifact;
  chatId: string | null;
  workingDir?: string;
  tvProjectId?: string;
  tvWorkspaceId?: string;
  reloadKey: number;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenWebUrl?: (url: string) => void;
  onOpenFilePath?: (filePath: string, label?: string, rootKey?: string) => void;
}) {
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const [data, setData] = useState<Awaited<ReturnType<typeof readSuperAgentFileContent>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [copied, setCopied] = useState(false);
  const [mdViewMode, setMdViewMode] = useState<'preview' | 'code'>('preview');

  const uploadId = artifact.rootKey === 'upload'
    ? (artifact.projectId || (artifact.id.startsWith('file:') ? artifact.id.slice('file:'.length) : artifact.id))
    : undefined;
  const relPath = artifact.filePath || artifact.title;

  useEffect(() => {
    setMdViewMode('preview');
  }, [relPath, artifact.rootKey]);

  const isDirectDownloadArtifact = Boolean(artifact.downloadUrl && !artifact.rootKey);

  useEffect(() => {
    let cancelled = false;
    if (isDirectDownloadArtifact) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    setCopied(false);

    readSuperAgentFileContent({
      chatId,
      workingDir: chatId ? undefined : workingDir,
      rootKey: artifact.rootKey,
      path: relPath,
      uploadId,
    })
      .then(result => {
        if (!cancelled) {
          setData(result);
        }
      })
      .catch(err => {
        if (!cancelled) {
          setData(null);
          setError(err instanceof Error ? err.message : tRef.current('Could not load file'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [chatId, workingDir, artifact.rootKey, relPath, uploadId, reloadKey, retryCount, isDirectDownloadArtifact]);

  const meta = useMemo(() => codeFileMeta(data?.path || relPath), [data?.path, relPath]);
  const isMarkdown = /\.(?:md|markdown|mdx)$/i.test(data?.path || relPath) || data?.mimeType === 'text/markdown';
  const lineCount = useMemo(() => (data?.content ? data.content.split('\n').length : 0), [data?.content]);
  const sizeLabel = formatAttachmentBytes(data?.sizeBytes ?? artifact.sizeBytes);
  // Uploaded chat images (e.g. pasted PNGs) should use the direct ImageArtifactView instead of
  // the game sprite/atlas inspector, matching SuperAgentWorkspace's upload exclusion.
  const isUploadedRasterImage = artifact.rootKey === 'upload'
    && Boolean(data?.mimeType?.startsWith('image/') && data.mimeType !== 'image/svg+xml');
  const previewKind = isUploadedRasterImage
    ? null
    : data && (data.previewKind === undefined ? detectGameAssetPreview(data.path, data.content) : data.previewKind);
  // Older conversations store these links with the previous API prefix (OPEND-5964).
  const previewPath = data?.previewUrl ? apiRelativePath(data.previewUrl) : null;
  const isFileContentPreview = Boolean(previewPath?.startsWith('/super-agent/file-content?'));
  const previewUrl = previewPath && (isFileContentPreview || previewPath.startsWith('/super-agent/uploads/'))
    ? gameResourceUrl(data!.previewUrl!) : undefined;
  const documentRootKey = previewUrl && isFileContentPreview
    ? new URL(previewUrl, location.origin).searchParams.get('rootKey') ?? artifact.rootKey : undefined;
  const documentRootId = previewUrl?.startsWith(`${SUPER_AGENT_API}/file-content?`)
    ? new URL(previewUrl, location.origin).searchParams.get('rootId') ?? undefined : undefined;
  const resolveFileUrl = useCallback((path: string) => {
    if (!previewUrl || !isFileContentPreview) return null;
    if (!path || /[:?#%\\\x00-\x1f]/.test(path) || path.split('/').some(part => !part || part === '..' || part === '.')) return null;
    const params = new URLSearchParams(previewUrl.slice(previewUrl.indexOf('?') + 1));
    params.set('path', path);
    return `${SUPER_AGENT_API}/file-content?${params}`;
  }, [previewUrl, isFileContentPreview]);
  const downloadHref = previewKind
    ? previewUrl
    : (normalizeMediaUrl(artifact.downloadUrl || previewUrl || artifact.url) ?? undefined);
  // Save under the file's own name: the title may be the path a chat link showed, which the browser flattens to
  // `assets_name.png` (OPEND-6755).
  const downloadName = (data?.path || relPath).split(/[\\/]/).filter(Boolean).pop() || artifact.title;

  const handleCopyText = async (value: string, markCopied = false) => {
    try {
      await navigator.clipboard.writeText(value);
      if (markCopied) {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      }
      onNotify?.(t('Copied to clipboard'), 'info');
    } catch {
      onNotify?.(t('Could not copy to clipboard'), 'error');
    }
  };

  return (
    <div className="om-sa-workspace-file-view">
      <div className="om-sa-code-header">
        <div className="om-sa-code-header-left">
          <span className="om-sa-code-active-path" title={data?.path || relPath}>
            <RemixIcon name={meta.icon} size={14} className="om-sa-code-file-icon" data-tone={meta.tone} />
            <span>{data?.path || relPath}</span>
          </span>
        </div>
        <div className="om-sa-code-header-right">
          {isMarkdown && !loading && !error && !data?.binary && data?.content !== undefined && (
            <div className="om-sa-md-mode-switch" role="group" aria-label={t('Preview')}>
              <Button
                variant="plain"
                type="button"
                className="om-sa-md-mode-btn"
                aria-pressed={mdViewMode === 'preview'}
                data-active={mdViewMode === 'preview' || undefined}
                onClick={() => setMdViewMode('preview')}
              >
                <span>{t('Preview')}</span>
              </Button>
              <Button
                variant="plain"
                type="button"
                className="om-sa-md-mode-btn"
                aria-pressed={mdViewMode === 'code'}
                data-active={mdViewMode === 'code' || undefined}
                onClick={() => setMdViewMode('code')}
              >
                <span>{t('Code')}</span>
              </Button>
            </div>
          )}
          {!loading && !error && (
            <span className="om-sa-code-lang" data-tone={meta.tone}>
              {data?.binary ? (data.mimeType.split('/').pop()?.toUpperCase() || meta.lang) : meta.lang}
            </span>
          )}
          {lineCount > 0 && !loading && !error && (
            <span className="om-sa-code-meta">{t('{count} lines', { count: lineCount })}</span>
          )}
          {sizeLabel && (
            <span className="om-sa-code-meta">{sizeLabel}</span>
          )}
          {data?.content !== undefined && !loading && !error && (
            <Tooltip label={t('Copy')}>
              <Button size="xs"
                variant="ghost"
                className="motion-icon-button om-sa-code-copy-btn"
                data-copied={copied || undefined}
                aria-label={t('Copy')}
                onClick={() => void handleCopyText(data.content!, true)}
                icon={(copied ? <RiCheckLine size={14} /> : <RiFileCopyLine size={14} />)}
              />
            </Tooltip>
          )}
          {downloadHref && (
            <Tooltip label={t('Download')}>
              <a
                className="motion-icon-button"
                href={downloadHref}
                download={downloadName}
                aria-label={t('Download')}
                onClick={trackSuperAgentWorkspaceFileDownload}
              >
                <RiDownload2Line size={14} />
              </a>
            </Tooltip>
          )}
        </div>
      </div>

      <div className="om-sa-workspace-file-body">
        {loading ? (
          <div className="om-sa-viewer-loading">
            <Skeleton style={{ width: '56%', height: 18 }} />
            <Skeleton style={{ width: '100%', height: 220 }} />
          </div>
        ) : error ? (
          <div className="om-empty om-sa-viewer-empty" role="alert">
            <RiErrorWarningLine size={24} />
            <p>{error}</p>
            <div className="om-sa-viewer-error-actions">
              <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => setRetryCount(v => v + 1)}>
                {t('Retry')}
              </Button>
              <Button
                variant="plain"
                type="button"
                className="om-sa-viewer-copy-path"
                onClick={() => void handleCopyText(relPath)}
              >
                <RiFileCopyLine size={13} />
                <span>{t('Copy path')}</span>
              </Button>
            </div>
          </div>
        ) : isUploadedRasterImage && previewUrl ? (
          <ImageArtifactView key={reloadKey} url={previewUrl} title={artifact.title} />
        ) : previewKind === 'glb' && previewUrl ? (
          <ModelAssetPreview src={previewUrl} title={artifact.title} animation={artifact.animation} />
        ) : (previewKind === 'audio' || previewKind === 'video') && previewUrl ? (
          <div className="om-sa-media-stage motion-asset-stage" data-kind={previewKind}><ManagedMediaElement kind={previewKind} src={previewUrl} /></div>
        ) : previewKind && data && previewUrl ? (
          <GameAssetPreview path={data.path} url={previewUrl} previewKind={previewKind} title={artifact.title} resolveFileUrl={resolveFileUrl} />
        ) : data?.mimeType?.startsWith('image/') && data.mimeType !== 'image/svg+xml' && previewUrl ? (
          <div className="om-sa-workspace-file-image motion-asset-stage">
            <img src={previewUrl} alt={artifact.title} />
          </div>
        ) : isMarkdown && !data?.binary && data?.content !== undefined && mdViewMode === 'preview' ? (
          <div className="om-sa-markdown-doc">
            <PreviewLinkContext.Provider value={{
              chatId,
              rootId: documentRootId,
              rootKey: documentRootKey,
              ...(tvProjectId ? { tvProjectId } : {}),
              ...(tvWorkspaceId ? { tvWorkspaceId } : {}),
              resolvePath: path => resolveRelativeDocPath(data.path, path),
              onNotify,
            }}>
            <SimpleMarkdown
              content={data.content}
              onCopyCode={textToCopy => void handleCopyText(textToCopy)}
              onOpenWebUrl={onOpenWebUrl}
              onOpenFilePath={onOpenFilePath ? (target, label) => {
                const path = resolveRelativeDocPath(data.path, target);
                onOpenFilePath(path, label, /^(?:\/|[a-z]:[\\/])/i.test(path) ? undefined : documentRootKey);
              } : undefined}
            />
            </PreviewLinkContext.Provider>
          </div>
        ) : !data?.binary && data?.content !== undefined ? (
          <div className="om-sa-code-panel">
            <Suspense fallback={<div className="om-sa-viewer-loading"><Skeleton style={{ width: '100%', height: 180 }} /></div>}>
              <CodeViewer content={data.content} />
            </Suspense>
          </div>
        ) : (
          <div className="om-empty om-sa-workspace-file-binary">
            <RemixIcon name={fileAttachmentIcon(relPath, data?.mimeType || artifact.mimeType)} size={28} />
            <strong>{artifact.title}</strong>
            <p className="om-muted">
              {[data?.mimeType || artifact.mimeType, sizeLabel].filter(Boolean).join(' · ')}
            </p>
            {downloadHref && (
              <a className="om-button" href={downloadHref} download={downloadName} onClick={trackSuperAgentWorkspaceFileDownload}>
                {t('Download')}
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function mapCloudGameSearchToResources(
  projects: readonly GameSearchProjectItem[],
  templates: readonly GameSearchTemplateItem[],
  locale: string,
  t: (key: string) => string,
): SuperAgentResourceAttachment[] {
  const pickLocalizedTitle = (item: GameSearchTemplateItem) => {
    const exact = item.i18n?.[locale]?.title;
    if (exact) return exact;
    const base = locale.split('-')[0]?.toLowerCase();
    if (base && item.i18n) {
      const fallback = Object.entries(item.i18n).find(
        ([key, entry]) => key.toLowerCase().startsWith(`${base}-`) && entry?.title,
      );
      if (fallback?.[1]?.title) return fallback[1].title;
    }
    return item.title;
  };
  const items: SuperAgentResourceAttachment[] = [];
  const seen = new Set<string>();
  for (const project of projects) {
    if (seen.has(project.id)) continue;
    seen.add(project.id);
    items.push({
      id: project.id,
      kind: 'game-project',
      title: project.title || project.id,
      subtitle: `${t(genreLabels[project.genre] ?? genreLabels.casual)} · ${t('My games')}`,
      previewUrl: gameTrialPath(project.id),
      tags: [project.genre, ...(project.style ? [project.style] : []), project.status, 'mine'],
    });
  }
  for (const tpl of templates) {
    if (seen.has(tpl.id)) continue;
    seen.add(tpl.id);
    const isCommunity = tpl.source === 'community';
    const genreLabel = t(genreLabels[tpl.genre] ?? genreLabels.casual);
    const subtitle = isCommunity
      ? (tpl.external?.author
          ? `${genreLabel} · ${tpl.external.author}`
          : `${genreLabel} · ${t('Community')}`)
      : `${genreLabel} · ${t('Game templates')}`;
    items.push({
      id: tpl.id,
      kind: 'game-project',
      title: pickLocalizedTitle(tpl),
      subtitle,
      previewUrl: isCommunity
        ? tpl.external?.url
        : gameTrialPath(tpl.id, tpl.templatePublicationId),
      tags: [
        tpl.genre,
        ...(tpl.style ? [tpl.style] : []),
        ...(tpl.tags ?? []),
        tpl.source,
        ...(tpl.external?.author ? [tpl.external.author] : []),
      ],
    });
  }
  return items;
}

export function ArtifactBrowserPane({
  active = true,
  openedGame,
  studioMode = 'default',
  chatId,
  previewBrowserSessionId,
  localPreviewArtifactIds,
  chatRunning,
  workingDir,
  artifacts,
  openTabIds,
  activeTabId,
  collapseMotionProjectListOnOpen,
  retainMotionEditor,
  expanded,
  workspaceItems,
  onSelectTab: requestSelectTab,
  onMotionExportPlaybackState,
  onCloseTab: requestCloseTab,
  onNewTab: requestNewTab,
  onOpenWebUrl,
  onOpenFilePath,
  onOpenArtifact,
  onModelCatalogAction,
  onAskAgent,
  onFocusComposer,
  onOpenResource,
  onToggleExpand,
  onClosePane: requestClosePane,
  onAttachArtifact,
  onUseGameInAgent,
  onSendGamePrompt,
  pendingDeployArtifactId,
  onConsumeDeployRequest,
  pendingCodeFile,
  onConsumePendingCodeFile,
  pendingTvFocus,
  onConsumePendingTvFocus,
  onOpenAccountSettings,
  onOpenActionCardSettings,
  onAttachBrowserAnnotation,
  onActiveDesignProjectAccessChange,
  onNotify,
  onOpenInDesignStudio,
  onOpenInMotionStudio,
  onOpenInGameStudio,
  onOpenInAssets,
  onOpenInBrandKit,
  gameFeed,
  buildStartedAt = null,
  onPlayWhileBuilding,
}: {
  active?: boolean;
  /** The card used to open the game selected by the standalone cloud Game Studio route. */
  openedGame?: GameCard;
  studioMode?: 'default' | 'game';
  chatId: string | null;
  previewBrowserSessionId?: string;
  localPreviewArtifactIds?: ReadonlySet<string>;
  chatRunning?: boolean;
  workingDir?: string;
  artifacts: SuperAgentArtifact[];
  openTabIds: string[];
  activeTabId: string;
  collapseMotionProjectListOnOpen?: boolean;
  retainMotionEditor?: boolean;
  expanded: boolean;
  workspaceItems: SuperAgentResourceAttachment[];
  onSelectTab: (tabId: string) => void;
  onMotionExportPlaybackState?: (artifactId: string, failed: boolean) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
  onOpenWebUrl: (url: string) => void;
  onOpenFilePath?: (filePath: string, label?: string, rootKey?: string) => void;
  onOpenArtifact: (artifactId: string) => void;
  onModelCatalogAction?: (action: { query?: string } | { id: string }) => Promise<SuperAgentArtifact | void>;
  onAskAgent?: (conversationId: string, prompt: string) => void;
  onFocusComposer?: (prompt?: string) => void;
  onOpenResource: (item: SuperAgentResourceAttachment) => void;
  onToggleExpand: () => void;
  onClosePane: () => void;
  onAttachArtifact: (artifact: SuperAgentArtifact) => void;
  onSendGamePrompt?: (artifact: SuperAgentArtifact, prompt: string) => Promise<boolean>;
  onUseGameInAgent?: (artifact: SuperAgentArtifact, templatePublicationId?: string, overrides?: GameRemixOverrides, firstPrompt?: string, previewGame?: GameCard) => void | Promise<GameCard | null | void>;
  pendingDeployArtifactId?: string | null;
  onConsumeDeployRequest?: () => void;
  pendingCodeFile?: { artifactId: string; filePath: string; seq: number } | null;
  onConsumePendingCodeFile?: () => void;
  pendingTvFocus?: PendingTvCanvasFocus | null;
  onConsumePendingTvFocus?: (nonce: number) => void;
  onOpenAccountSettings?: () => void;
  /** Opens the settings a Super Agent account card points at (account or Model providers). */
  onOpenActionCardSettings?: (card: SuperAgentActionCard, target: 'account' | 'api_key') => void;
  onAttachBrowserAnnotation?: (
    attachment: SuperAgentResourceAttachment,
    sendImmediately?: boolean,
    sourceChatId?: string | null,
  ) => void;
  onActiveDesignProjectAccessChange?: (access: ActiveDesignProjectAccess | null) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenInDesignStudio: (projectId: string) => void;
  onOpenInMotionStudio: (projectId: string) => void;
  onOpenInGameStudio?: (projectId: string) => void;
  onOpenInAssets: (assetId: string, versionId?: string) => void;
  onOpenInBrandKit: (kitId?: string) => void;
  gameFeed?: GameFeedPaneBridge;
  /** When the running build started, for the elapsed time on the building stage. */
  buildStartedAt?: number | null;
  /** 'play' leaves for a community game; 'follow' only keeps the build tracked for the ready notice. */
  onPlayWhileBuilding?: (artifact: SuperAgentArtifact, intent?: 'play' | 'follow') => void;
}) {
  const { t, locale } = useI18n();
  const cloud = useCloudDisklessMode();
  const opendesignCloudFeature = useCloudFeatureEnabled('opendesignCloud');
  const opendesignCloudEnabled = cloud && opendesignCloudFeature;
  const sharePlayStatsEnabled = useCloudFeatureEnabled('sharePlayStats');
  const fallbackPreviewSessionIdRef = useRef(
    `preview-${Math.random().toString(36).slice(2, 8)}`,
  );
  const effectivePreviewBrowserSessionId = previewBrowserSessionId || fallbackPreviewSessionIdRef.current;
  const [viewMode, setViewMode] = useState<'preview' | 'code' | 'trailer'>('preview');
  const [gameMetaEntry, setGameMetaEntry] = useState<(GameArtifactMeta & { artifactId: string; requestedPublication?: string }) | null>(null);
  const [gameVisibilityOverride, setGameVisibilityOverride] = useState<{ gameId: string; visibility: 'private' | 'team' } | null>(null);
  const [gameVisibilityBusy, setGameVisibilityBusy] = useState(false);
  const [shareStatusEntry, setShareStatusEntry] = useState<{
    artifactId: string;
    status: WebPublishStatusResponse | null;
  } | null>(null);
  const [localShareAutoOpenArtifactId, setLocalShareAutoOpenArtifactId] = useState<string | null>(null);
  const [sharePanelOpenArtifactId, setSharePanelOpenArtifactId] = useState<string | null>(null);
  const [gameBuildUpdateEntry, setGameBuildUpdateEntry] = useState<{
    artifactId: string;
    hasPendingUpdate: boolean;
    isOptimizing: boolean;
  } | null>(null);
  const [gameFrameBackgroundLoading, setGameFrameBackgroundLoading] = useState(false);
  const [viewport, setViewport] = useState<DesignViewportId>('desktop');
  const [manualViewport, setManualViewport] = useState<{
    artifactId: string;
    preset: DesignViewportId;
  } | null>(null);
  const [gameAudioPref, setGameAudioPref] = useState<GameAudioPref>(() => readGameAudioPref());
  const gameAudioMuted = gameAudioPref.muted;
  const gameAudioVolume = gameAudioPref.volume;
  const lastNonZeroVolumeRef = useRef(gameAudioPref.volume > 0.05 ? gameAudioPref.volume : 0.7);
  const applyGameAudioPref = useCallback((next: GameAudioPref) => {
    const normalized: GameAudioPref = {
      muted: Boolean(next.muted) || next.volume <= 0.001,
      volume: clampVolume(next.volume),
    };
    if (normalized.volume > 0.05) {
      lastNonZeroVolumeRef.current = normalized.volume;
    }
    setGameAudioPref(normalized);
    writeGameAudioPref(normalized);
  }, []);
  const userChoseViewportForArtifactRef = useRef<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [webStateEntry, setWebStateEntry] = useState<{ artifactId: string; state: WebPageState } | null>(null);
  const [addressDraft, setAddressDraft] = useState('');
  const [addressEditing, setAddressEditing] = useState(false);
  const [newTabQuery, setNewTabQuery] = useState('');
  const [newTabDimension, setNewTabDimension] = useState<CatalogDimension>('3d');
  const [catalogSearch, setCatalogSearch] = useState<{ key: string; query: string; dimension: CatalogDimension } | null>(null);
  const [newTabFilter, setNewTabFilter] = useState<typeof NEW_TAB_SHORTCUTS[number]['id']>('all');
  const catalogGuest = useIsKnownCloudGuest();
  const inlineCatalog = newTabFilter === 'model-catalog' && !catalogGuest && onModelCatalogAction;
  const [pendingWebUrl, setPendingWebUrl] = useState<string | null>(null);
  const [annotateActive, setAnnotateActive] = useState(false);
  const [annotTool, setAnnotTool] = useState<AnnotationOverlayTool>('select');
  const mountedRef = useRef(true);
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;
  const annotationSessionRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    annotationSessionRef.current += 1;
    setAnnotateActive(false);
    setCapturingScreenshot(false);
  }, [chatId]);
  const [viewModeMenuOpen, setViewModeMenuOpen] = useState(false);
  const [deviceMenuOpen, setDeviceMenuOpen] = useState(false);
  const [webDevicePreset, setWebDevicePreset] = useState<WebDevicePresetId>('responsive');
  const [webDeviceRotated, setWebDeviceRotated] = useState(false);
  const [browserMenuOpen, setBrowserMenuOpen] = useState(false);
  const browserMenuTrigger = useRef<HTMLButtonElement>(null);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleFilter, setConsoleFilter] = useState<PreviewConsoleFilter>('all');
  const [consoleEntriesByArtifact, setConsoleEntriesByArtifact] = useState<Record<string, PreviewConsoleLog>>({});
  const [capturingScreenshot, setCapturingScreenshot] = useState(false);
  const [compactToolbar, setCompactToolbar] = useState(false);
  const [motionToolbarHost, setMotionToolbarHost] = useState<MotionToolbarHost | null>(null);
  const [designPanelHost, setDesignPanelHost] = useState<HTMLDivElement | null>(null);
  const [designToolsHost, setDesignToolsHost] = useState<HTMLDivElement | null>(null);
  const [compactDesignTools, setCompactDesignTools] = useState(false);
  const viewerRef = useRef<HTMLElement>(null);
  const viewerStageRef = useRef<HTMLDivElement>(null);
  const [webTabTitles, setWebTabTitles] = useState<Record<string, string>>({});
  const [requestedCodeFile, setRequestedCodeFile] = useState<{ artifactId: string; path: string; seq: number } | null>(null);
  const [motionSnapshot, setMotionSnapshot] = useState<MotionSelectionSnapshot | null>(null);
  const [capturingMotionFrame, setCapturingMotionFrame] = useState(false);
  const motionViewRef = useRef<MotionProjectArtifactHandle>(null);
  const webRef = useRef<WebBrowserHandle>(null);
  const tabStripRef = useRef<HTMLDivElement>(null);
  const previewCaptureRef = useRef<(() => Promise<string | null>) | null>(null);
  const addressInputRef = useRef<HTMLInputElement>(null);
  const newTabInputRef = useRef<HTMLInputElement>(null);

  const motionVersions = useMemo(() => computeMotionExportVersionMeta(artifacts), [artifacts]);
  const openTabs = useMemo(() => {
    const byId = new Map(artifacts.map(item => [item.id, item]));
    return openTabIds
      .map(id => byId.get(id))
      .filter((item): item is SuperAgentArtifact => Boolean(item));
  }, [artifacts, openTabIds]);

  const showNewTab = activeTabId === NEW_VIEWER_TAB_ID || !openTabs.length;
  const activeArtifact = showNewTab
    ? null
    : openTabs.find(item => item.id === activeTabId) ?? openTabs.at(-1) ?? null;
  const previewConsole = (activeArtifact && consoleEntriesByArtifact[activeArtifact.id]) || EMPTY_PREVIEW_CONSOLE;
  const consoleEntries = previewConsole.entries;
  const activeGameProjectId = activeArtifact?.kind === 'game-project' ? activeArtifact.projectId : undefined;
  const activeDesignProjectId = activeArtifact?.kind === 'design-project' ? activeArtifact.projectId : undefined;
  useEffect(() => {
    if (!activeDesignProjectId) {
      onActiveDesignProjectAccessChange?.(null);
    }
  }, [activeDesignProjectId, onActiveDesignProjectAccessChange]);
  const catalogKey = JSON.stringify([chatId, activeArtifact?.id, activeArtifact?.presentedAt, activeArtifact?.catalogQuery, activeArtifact?.catalogDimension]);
  const currentCatalog = catalogSearch?.key === catalogKey ? catalogSearch : {
    query: activeArtifact?.catalogQuery ?? '', dimension: activeArtifact?.catalogDimension ?? '3d',
  };
  const catalogAddress = activeArtifact?.kind === 'model-catalog' ? artifactCanonicalAddress({ ...activeArtifact, catalogQuery: currentCatalog.query, catalogDimension: currentCatalog.dimension }) : '';
  const returnCatalog = (activeArtifact?.kind === 'asset-3d' || (activeArtifact?.kind === 'workspace-file' && ['glb', 'model', 'image'].includes(detectGameAssetPreview(activeArtifact.filePath ?? '', '') ?? '')))
    ? openTabs.find(tab => tab.kind === 'model-catalog') : undefined;
  const requestedPublication = gameTrialPublication(activeArtifact?.url);
  const bundledMatch = activeGameProjectId && !requestedPublication ? bundledGames.find(game => game.id === activeGameProjectId) : undefined;
  const gameMeta = gameMetaEntry && gameMetaEntry.artifactId === activeArtifact?.id && gameMetaEntry.requestedPublication === requestedPublication ? gameMetaEntry : null;
  const gameBuildUpdate = gameBuildUpdateEntry && gameBuildUpdateEntry.artifactId === activeArtifact?.id
    ? gameBuildUpdateEntry
    : null;
  const activeGameArtifactId = activeArtifact?.id ?? null;
  const handleGameBuildUpdateState = useCallback(
    (state: { hasPendingUpdate: boolean; isOptimizing: boolean }) => {
      if (!activeGameArtifactId) return;
      setGameBuildUpdateEntry(prev => {
        if (
          prev
          && prev.artifactId === activeGameArtifactId
          && prev.hasPendingUpdate === state.hasPendingUpdate
          && prev.isOptimizing === state.isOptimizing
        ) {
          return prev;
        }
        return { artifactId: activeGameArtifactId, ...state };
      });
    },
    [activeGameArtifactId],
  );
  const { account: workspaceAccount } = useAccountSummary({ eager: false, enabled: false });
  const isTeamWorkspace = workspaceAccount?.activeWorkspace?.workspaceType === 'team';
  const isTeamWorkspaceAdmin =
    isTeamWorkspace &&
    (workspaceAccount?.activeWorkspace?.role === 'owner' || workspaceAccount?.activeWorkspace?.role === 'admin');
  const matchingFeedGame = activeArtifact ? matchCurrentFeedGame(activeArtifact, gameFeed?.currentGame) : null;
  const gameSource = matchingFeedGame?.source ?? gameMeta?.source;
  const isGameTrial = isTrialGameArtifact(activeArtifact, gameSource);
  // Game publish wizard: only local workspace game projects can be packaged/published to platforms.
  const gameCloudTarget = resolveGameCloudTarget(activeArtifact);
  const openedOwnedGame = cloud && !chatId && studioMode === 'game' && !isGameTrial
    && openedGame?.source === 'mine' && openedGame.id === activeGameProjectId && !openedGame.multiplayer
    && !gameCloudTarget?.revision ? openedGame : undefined;
  const activeGameIsOwner = gameMeta?.game?.isOwner ?? openedOwnedGame?.isOwner ?? openedGame?.isOwner;
  // Team permission alignment (OPEND-8965): regular team members cannot cloud-share or publish
  // another member's workspace game; project owners and team workspace owners/admins can.
  const canManageGameShare =
    activeArtifact?.kind !== 'game-project'
    || isGameTrial
    || isTeamWorkspaceAdmin
    || (isTeamWorkspace ? activeGameIsOwner === true : activeGameIsOwner !== false);
  const publishGameId = canManageGameShare ? resolvePublishableGameId(activeArtifact, gameSource) : undefined;
  const publishSession = useGamePublishSession(publishGameId ? activeArtifact?.id : null);
  const publishPanelOpen = Boolean(publishGameId && publishSession?.open);
  const deliveryCard = useGamePreviewDelivery(openedOwnedGame, active && viewMode === 'preview' && !publishPanelOpen);
  const tuningSession = useGameTuningSession(activeGameProjectId);

  const isTvCanvas = isTvStudioArtifact(activeArtifact);
  const isRemoteWeb = activeArtifact?.kind === 'web' && !isTvCanvas;
  const webState = isRemoteWeb && webStateEntry?.artifactId === activeArtifact.id ? webStateEntry.state : null;
  const handleWebState = useCallback((state: WebPageState) => {
    if (!activeArtifact?.id) return;
    setWebStateEntry({ artifactId: activeArtifact.id, state });
  }, [activeArtifact?.id]);

  useEffect(() => {
    if (catalogAddress) setAddressDraft(catalogAddress);
  }, [catalogAddress]);

  const prevArtifactIdRef = useRef<string | undefined>(activeArtifact?.id);

  useLayoutEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const measure = () => {
      const width = viewer.getBoundingClientRect().width;
      if (width > 0) {
        setCompactToolbar(width <= COMPACT_VIEWER_TOOLBAR_WIDTH);
        setCompactDesignTools(width < 760);
      }
    };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(viewer);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const artifactChanged = prevArtifactIdRef.current !== activeArtifact?.id;
    prevArtifactIdRef.current = activeArtifact?.id;
    if (artifactChanged) {
      userChoseViewportForArtifactRef.current = null;
      setWebStateEntry(prev => (prev && prev.artifactId === activeArtifact?.id ? prev : null));
      setAddressEditing(false);
      setPendingWebUrl(null);
      setAnnotateActive(false);
      setAnnotTool('select');
      setViewModeMenuOpen(false);
      setDeviceMenuOpen(false);
      setBrowserMenuOpen(false);
      setConsoleFilter('all');
      setGameFrameBackgroundLoading(false);
      setMotionSnapshot(null);
      setLocalShareAutoOpenArtifactId(null);
    }
    if (!activeArtifact) {
      setAddressDraft('');
      setConsoleOpen(false);
      return;
    }
    if (!['web', 'design-project', 'game-project'].includes(activeArtifact.kind)) {
      setConsoleOpen(false);
    }
    if (activeArtifact.kind !== 'model-catalog') setAddressDraft(artifactAddressDisplay(activeArtifact));
    const keepingCodeTarget = Boolean(pendingCodeFile && pendingCodeFile.artifactId === activeArtifact.id);
    if (activeArtifact.kind === 'design-project') {
      setViewMode(keepingCodeTarget ? 'code' : 'preview');
      if (activeArtifact.scenario === 'mobile-app') setViewport('mobile');
      else setViewport('desktop');
    } else if (activeArtifact.kind === 'game-project') {
      setViewMode(keepingCodeTarget && !isGameTrial ? 'code' : 'preview');
      const feedPortrait =
        gameFeed?.currentGame?.id && gameFeed.currentGame.id === activeArtifact.projectId
          ? gameFeed.currentGame.orientation === 'portrait'
          : false;
      const isPortraitGame = activeArtifact.scenario === 'portrait' || bundledMatch?.orientation === 'portrait' || feedPortrait;
      setViewport(isPortraitGame ? 'mobile' : 'desktop');
    }
  }, [activeArtifact?.id]);

  // Apply portrait viewport once catalog metadata resolves for game artifacts that omitted scenario.
  useEffect(() => {
    if (activeArtifact?.kind !== 'game-project') return;
    if (activeArtifact.scenario || bundledMatch?.orientation) return;
    if (!gameMeta?.orientation) return;
    if (userChoseViewportForArtifactRef.current === activeArtifact.id) return;
    setViewport(gameMeta.orientation === 'portrait' ? 'mobile' : 'desktop');
  }, [activeArtifact?.id, activeArtifact?.kind, activeArtifact?.scenario, bundledMatch?.orientation, gameMeta?.orientation]);

  useEffect(() => {
    if (!pendingCodeFile || !activeArtifact || pendingCodeFile.artifactId !== activeArtifact.id) return;
    if (
      activeArtifact.kind !== 'design-project'
      && activeArtifact.kind !== 'game-project'
      && activeArtifact.kind !== 'motion-project'
    ) {
      return;
    }
    if (isGameTrial) {
      onConsumePendingCodeFile?.();
      return;
    }
    if (activeArtifact.kind === 'game-project') {
      gamePublishActions.close(activeArtifact.id);
    }
    if (activeArtifact.kind !== 'motion-project') {
      setViewMode('code');
    }
    setRequestedCodeFile({
      artifactId: activeArtifact.id,
      path: pendingCodeFile.filePath,
      seq: pendingCodeFile.seq,
    });
    onConsumePendingCodeFile?.();
  }, [pendingCodeFile, activeArtifact, isGameTrial, onConsumePendingCodeFile]);

  useEffect(() => {
    if (!active) {
      setDeviceMenuOpen(false);
      setBrowserMenuOpen(false);
      setAddressEditing(false);
    }
  }, [active]);

  useEffect(() => {
    if (!deviceMenuOpen && !browserMenuOpen && !viewModeMenuOpen) return;
    const onWindowBlur = () => {
      setDeviceMenuOpen(false);
      setBrowserMenuOpen(false);
      setViewModeMenuOpen(false);
    };
    window.addEventListener('blur', onWindowBlur);
    return () => window.removeEventListener('blur', onWindowBlur);
  }, [deviceMenuOpen, browserMenuOpen, viewModeMenuOpen]);

  useEffect(() => {
    // Motion places the trigger in the editor iframe, but the popup listens in the parent.
    const trigger = browserMenuTrigger.current;
    if (!browserMenuOpen || !motionToolbarHost || !trigger || trigger.ownerDocument === document) return;
    const editor = trigger.ownerDocument;
    const editorWindow = editor.defaultView;
    const onEditorPress = (event: PointerEvent) => {
      if (!event.composedPath().includes(trigger)) setBrowserMenuOpen(false);
    };
    const onEditorBlur = () => {
      // Nested previews receive their own pointer events. Leave parent menu clicks alone.
      if (editor.activeElement?.tagName === 'IFRAME') setBrowserMenuOpen(false);
    };
    editor.addEventListener('pointerdown', onEditorPress, true);
    editorWindow?.addEventListener('blur', onEditorBlur);
    return () => {
      editor.removeEventListener('pointerdown', onEditorPress, true);
      editorWindow?.removeEventListener('blur', onEditorBlur);
    };
  }, [browserMenuOpen, motionToolbarHost]);

  useEffect(() => {
    if (viewMode !== 'preview') {
      setAnnotateActive(false);
      setDeviceMenuOpen(false);
    }
  }, [viewMode]);

  useEffect(() => {
    if (activeArtifact?.kind !== 'web') return;
    const nextTitle = webState?.title?.trim();
    if (!nextTitle) return;
    setWebTabTitles(prev => (prev[activeArtifact.id] === nextTitle ? prev : { ...prev, [activeArtifact.id]: nextTitle }));
  }, [activeArtifact?.kind, activeArtifact?.id, webState?.title]);

  useEffect(() => {
    const validIds = new Set(artifacts.map(item => item.id));
    setWebTabTitles(prev => {
      const keys = Object.keys(prev);
      if (!keys.some(id => !validIds.has(id))) return prev;
      const next: Record<string, string> = {};
      for (const key of keys) {
        if (validIds.has(key)) next[key] = prev[key];
      }
      return next;
    });
    setConsoleEntriesByArtifact(prev => {
      const keys = Object.keys(prev);
      if (!keys.some(id => !validIds.has(id))) return prev;
      const next: Record<string, PreviewConsoleLog> = {};
      for (const key of keys) {
        if (validIds.has(key)) next[key] = prev[key];
      }
      return next;
    });
  }, [artifacts]);

  useEffect(() => {
    const activeEl = tabStripRef.current?.querySelector<HTMLElement>('.om-sa-viewer-tab[data-active]');
    activeEl?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeArtifact?.id, showNewTab, openTabs.length]);

  const fixedViewport = useMemo(() => {
    if (webDevicePreset === 'responsive') return null;
    const preset = WEB_DEVICE_PRESETS.find(item => item.id === webDevicePreset);
    if (!preset?.width || !preset?.height) return null;
    return webDeviceRotated
      ? { width: preset.height, height: preset.width }
      : { width: preset.width, height: preset.height };
  }, [webDevicePreset, webDeviceRotated]);

  useEffect(() => {
    if (activeArtifact?.kind !== 'web') return;
    const touch = webDevicePreset === 'mobile' || webDevicePreset === 'tablet';
    void webRef.current?.command('set-touch', touch).catch(() => {});
  }, [activeArtifact?.kind, activeArtifact?.id, webDevicePreset]);

  // A template has no code view; if its source resolves while Code is open, return to Preview.
  useEffect(() => {
    if (isGameTrial && viewMode !== 'preview') setViewMode('preview');
  }, [isGameTrial, viewMode]);
  const isStaticDesignTemplatePreview = Boolean(activeArtifact?.kind === 'design-project' && !activeArtifact.projectId && activeArtifact.url);
  const supportsAnnotate = Boolean(activeArtifact && (
    isRemoteWeb || (activeArtifact.kind === 'design-project' && Boolean(activeArtifact.projectId) && viewMode === 'preview')
    || (Boolean(activeGameProjectId) && !isGameTrial && viewMode === 'preview')
  ));
  // Templates keep the viewport presets so players can try phone and tablet sizes.
  const showViewportMenu = supportsAnnotate || isStaticDesignTemplatePreview || (isGameTrial && viewMode === 'preview');
  const canCaptureScreenshot = supportsAnnotate && Boolean(onAttachBrowserAnnotation);
  const isMultiplayerGame = Boolean(activeArtifact?.kind === 'game-project' && (
    bundledMatch?.multiplayer || gameMeta?.multiplayer || isMultiplayerGameArtifact(activeArtifact)
  ));
  const activeGameId = activeArtifact?.kind === 'game-project'
    ? (activeArtifact.projectId || (activeArtifact.id.startsWith('game:') ? activeArtifact.id.slice('game:'.length).split('@')[0] : activeArtifact.id))
    : '';
  const isPlayOnlyExternalGame = Boolean(activeGameId && isExternalEmbedRemixBlocked(activeGameId));
  const trialPin = requestedPublication
    ?? (gameFeed?.currentGame?.id === activeGameProjectId ? gameFeed?.currentGame?.templatePublicationId : undefined)
    ?? gameMeta?.game?.templatePublicationId;

  const webColorScheme: BrowserColorScheme = webState?.colorScheme ?? 'auto';
  const webZoom = webState?.zoom ?? 1;
  const isGameConsole = activeArtifact?.kind === 'game-project';
  const consoleErrorEntries = isGameConsole ? previewConsole.errors : consoleEntries.filter(isPreviewConsoleError);
  const previewErrorCount = isGameConsole ? previewConsole.errorCount : (webState?.errorCount ?? consoleErrorEntries.length);

  const activeArtifactIdForConsole = activeArtifact?.id;
  const pushActivePreviewConsoleEntry = useCallback((entry: BrowserConsoleEntry) => {
    if (!activeArtifactIdForConsole) return;
    setConsoleEntriesByArtifact(previous => {
      const log = previous[activeArtifactIdForConsole] ?? EMPTY_PREVIEW_CONSOLE;
      const isGameError = isGameConsole && isPreviewConsoleError(entry);
      return {
        ...previous,
        [activeArtifactIdForConsole]: {
          entries: [...log.entries.slice(1 - PREVIEW_CONSOLE_ENTRY_LIMIT), entry],
          errors: isGameError ? [...log.errors.slice(1 - PREVIEW_CONSOLE_ENTRY_LIMIT), entry] : log.errors,
          errorCount: log.errorCount + (isGameError ? 1 : 0),
        },
      };
    });
  }, [activeArtifactIdForConsole, isGameConsole]);

  const getWebContentBounds = useCallback((): AnnotationContentBounds | null => {
    const img = webRef.current?.getRenderedImage();
    if (!img) return null;
    const bounds = img.getBoundingClientRect();
    const vp = webRef.current?.getViewport() ?? { width: img.naturalWidth || bounds.width, height: img.naturalHeight || bounds.height };
    if (bounds.width <= 0 || bounds.height <= 0 || vp.width <= 0 || vp.height <= 0) return null;
    const scale = Math.min(bounds.width / vp.width, bounds.height / vp.height);
    return {
      left: bounds.left,
      top: bounds.top,
      width: Math.max(1, vp.width * scale),
      height: Math.max(1, vp.height * scale),
      vpWidth: vp.width,
      vpHeight: vp.height,
    };
  }, []);

  const captureWebBaseScreenshot = useCallback(async (signal?: AbortSignal): Promise<string | null> => {
    if (activeArtifact?.kind !== 'web' || !webRef.current) return null;
    try {
      const shot = await webRef.current.screenshot(undefined, signal);
      return shot.dataUrl;
    } catch {
      return null;
    }
  }, [activeArtifact?.kind]);

  const handleSubmitBrowserAnnotation = useCallback(async (
    payload: BrowserAnnotationSubmitPayload,
    sendImmediately: boolean,
  ) => {
    if (!onAttachBrowserAnnotation) return;
    const sourceChatId = chatId;
    const session = annotationSessionRef.current;
    const isStale = () => !mountedRef.current || annotationSessionRef.current !== session || chatIdRef.current !== sourceChatId;
    const uploaded = await tryUploadSuperAgentAnnotationScreenshot(
      sourceChatId,
      payload.captureScreenshot,
      effectivePreviewBrowserSessionId,
    );
    if (isStale()) return;
    const screenshotUrl = uploaded?.screenshotUrl;
    const screenshotPath = uploaded?.screenshotPath;
    if (!screenshotUrl) {
      // Some games cannot be captured (the cloud has no browser to take the picture): say what is sent instead.
      onNotify?.(t('The screenshot could not be taken, so only your selection and note are sent.'), 'info');
    }
    const safePageUrl = sanitizeGamePreviewPageUrl(payload.pageUrl);
    const safePageTitle = payload.pageTitle ? sanitizeGamePreviewText(payload.pageTitle) : undefined;
    const safeComment = payload.comment ? sanitizeGamePreviewText(payload.comment) : undefined;
    const safeElement = payload.element
      ? sanitizeGamePickedElement(payload.element)
      : undefined;
    const resolvedArtifactId = payload.artifactId || activeArtifact?.id;
    const resolvedArtifactKind = payload.artifactKind || activeArtifact?.kind;
    const resolvedProjectId = payload.projectId || activeArtifact?.projectId;
    const resolvedRevision = payload.revision || activeArtifact?.playableRevision || activeArtifact?.revision;
    const labelPart = safeComment
      ? safeComment.slice(0, 48)
      : safeElement
        ? (safeElement.componentName || safeElement.selector)
        : payload.region
          ? `${payload.region.width}×${payload.region.height}`
          : t('Draw annotation');
    const attachment: SuperAgentResourceAttachment = {
      id: `annot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      kind: 'browser-annotation',
      title: labelPart,
      subtitle: safeElement?.selector || safePageTitle || safePageUrl,
      ...(screenshotUrl ? { previewUrl: screenshotUrl } : {}),
      annotation: {
        mode: payload.mode,
        pageUrl: safePageUrl,
        ...(safePageTitle ? { pageTitle: safePageTitle } : {}),
        ...(safeComment ? { comment: safeComment } : {}),
        ...(safeElement ? { element: safeElement } : {}),
        ...(payload.region ? { region: payload.region } : {}),
        ...(payload.viewport ? { viewport: payload.viewport } : {}),
        ...(typeof payload.strokeCount === 'number' ? { strokeCount: payload.strokeCount } : {}),
        ...(payload.strokeBounds ? { strokeBounds: payload.strokeBounds } : {}),
        ...(screenshotUrl ? { screenshotUrl } : {}),
        ...(screenshotPath ? { screenshotPath } : {}),
        ...(resolvedArtifactId ? { artifactId: resolvedArtifactId } : {}),
        ...(resolvedArtifactKind ? { artifactKind: resolvedArtifactKind } : {}),
        ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
        ...(resolvedRevision ? { revision: resolvedRevision } : {}),
      },
    };
    onAttachBrowserAnnotation(attachment, sendImmediately, sourceChatId);
    setAnnotateActive(false);
  }, [
    onAttachBrowserAnnotation,
    onNotify,
    chatId,
    effectivePreviewBrowserSessionId,
    activeArtifact?.id,
    activeArtifact?.kind,
    activeArtifact?.projectId,
    activeArtifact?.playableRevision,
    activeArtifact?.revision,
    t,
  ]);

  const handleCaptureScreenshot = async () => {
    if (!activeArtifact || capturingScreenshot || !onAttachBrowserAnnotation) return;
    const sourceChatId = chatId;
    const session = annotationSessionRef.current;
    const isStale = () => !mountedRef.current || annotationSessionRef.current !== session || chatIdRef.current !== sourceChatId;
    setCapturingScreenshot(true);
    try {
      let dataUrl: string | null = null;
      let pageUrl = webState?.url || activeArtifact.url || artifactCanonicalAddress(activeArtifact);
      let pageTitle = webState?.title || activeArtifact.title;
      let vp = { width: 1280, height: 800 };

      if (activeArtifact.kind === 'web' && webRef.current) {
        const shot = await webRef.current.screenshot();
        dataUrl = shot.dataUrl;
        pageUrl = shot.pageUrl;
        pageTitle = shot.pageTitle || pageTitle;
        vp = { width: shot.width, height: shot.height };
      } else if (previewCaptureRef.current) {
        dataUrl = await previewCaptureRef.current();
      }
      if (isStale()) return;
      if (!dataUrl) {
        throw new Error(t('Could not capture screenshot'));
      }

      const uploadDataUrl = await compressAnnotationPngDataUrl(dataUrl);
      if (isStale()) return;
      const uploaded = await uploadSuperAgentAnnotationImage(sourceChatId, uploadDataUrl, effectivePreviewBrowserSessionId);
      if (isStale()) return;
      const screenshotUrl = uploaded.screenshotUrl;
      const screenshotPath = uploaded.screenshotPath;
      const safePageUrl = sanitizeGamePreviewPageUrl(pageUrl);
      const safePageTitle = pageTitle ? sanitizeGamePreviewText(pageTitle) : undefined;
      const resolvedProjectId = activeArtifact.projectId
        || (activeArtifact.kind === 'game-project' && activeArtifact.id.startsWith('game:')
          ? activeArtifact.id.slice('game:'.length).split('@')[0]
          : undefined);
      const artifactIdRevision = activeArtifact.id.includes('@')
        ? activeArtifact.id.slice(activeArtifact.id.indexOf('@') + 1)
        : undefined;
      const resolvedRevision = activeArtifact.playableRevision || activeArtifact.revision || artifactIdRevision;
      onAttachBrowserAnnotation({
        id: `shot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        kind: 'browser-annotation',
        title: safePageTitle || t('Page screenshot'),
        subtitle: safePageUrl,
        ...(screenshotUrl ? { previewUrl: screenshotUrl } : {}),
        annotation: {
          mode: 'screenshot',
          pageUrl: safePageUrl,
          ...(safePageTitle ? { pageTitle: safePageTitle } : {}),
          viewport: vp,
          ...(screenshotUrl ? { screenshotUrl } : {}),
          ...(screenshotPath ? { screenshotPath } : {}),
          artifactId: activeArtifact.id,
          artifactKind: activeArtifact.kind,
          ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
          ...(resolvedRevision ? { revision: resolvedRevision } : {}),
        },
      }, false, sourceChatId);
    } catch (err) {
      if (!isStale()) {
        onNotify?.(err instanceof Error ? err.message : t('Could not capture screenshot'), 'error');
      }
    } finally {
      if (!isStale()) {
        setCapturingScreenshot(false);
      }
    }
  };

  const handleAttachConsoleErrors = (sendImmediately = false) => {
    if (!onAttachBrowserAnnotation || !activeArtifact) return;
    const errs = consoleErrorEntries;
    const sourceList = errs.length > 0 ? errs : consoleEntries;
    if (!sourceList.length) return;
    const lines = sourceList.slice(-15).map(e => {
      const cleanText = sanitizePreviewBridgeText(e.text, isolatedPreviewOrigin());
      const cleanUrl = e.url ? sanitizeGamePreviewPageUrl(e.url) : '';
      return `[${e.level}] ${cleanText}${cleanUrl ? ` (${cleanUrl}${typeof e.line === 'number' ? `:${e.line}` : ''})` : ''}`;
    });
    const safePageUrl = sanitizeGamePreviewPageUrl(
      webState?.url || activeArtifact.url || artifactCanonicalAddress(activeArtifact),
    );
    const resolvedRevision = activeArtifact.playableRevision || activeArtifact.revision;
    const attachmentTitle = errs.length > 0
      ? t('{count} console errors', { count: errs.length })
      : `${t('Console')} (${sourceList.length})`;
    onAttachBrowserAnnotation({
      id: `console-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      kind: 'browser-annotation',
      title: attachmentTitle,
      subtitle: safePageUrl,
      annotation: {
        mode: 'console',
        pageUrl: safePageUrl,
        pageTitle: sanitizeGamePreviewText(webState?.title || activeArtifact.title),
        ...(sendImmediately ? { comment: t('Fix these runtime console/network errors from the preview.') } : {}),
        consoleErrors: lines,
        artifactId: activeArtifact.id,
        artifactKind: activeArtifact.kind,
        ...(activeArtifact.projectId ? { projectId: activeArtifact.projectId } : {}),
        ...(resolvedRevision ? { revision: resolvedRevision } : {}),
      },
    }, sendImmediately, chatId);
  };

  const handleClearConsole = () => {
    if (activeArtifact?.kind === 'web') void webRef.current?.clearConsole();
    else if (activeArtifact) {
      setConsoleEntriesByArtifact(prev => ({ ...prev, [activeArtifact.id]: EMPTY_PREVIEW_CONSOLE }));
    }
  };

  const handleBrowserCommand = async (
    action: Parameters<WebBrowserHandle['command']>[0],
    value?: unknown,
    toastMessage?: string,
  ) => {
    if (!webRef.current) return;
    try {
      await webRef.current.command(action, value);
      if (toastMessage) onNotify?.(toastMessage, 'info');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : t('Browser command failed'), 'error');
    }
  };

  useEffect(() => {
    if (!pendingWebUrl) return;
    if (!showNewTab && activeArtifact?.kind === 'web') {
      setPendingWebUrl(null);
      return;
    }
    const timer = setTimeout(() => setPendingWebUrl(null), 10_000);
    return () => clearTimeout(timer);
  }, [pendingWebUrl, showNewTab, activeArtifact?.kind, activeArtifact?.id]);

  const navigateWeb = (targetUrl: string) => {
    setAddressDraft(targetUrl);
    if (!showNewTab && activeArtifact?.kind === 'web' && sameBrowserUrl(activeArtifact.url, targetUrl)) {
      if (webState?.url && !sameBrowserUrl(webState.url, targetUrl) && webRef.current) {
        void webRef.current.command('navigate', targetUrl).catch(() => {
          setPendingWebUrl(targetUrl);
          onOpenWebUrl(targetUrl);
        });
        return;
      }
    }
    setPendingWebUrl(targetUrl);
    onOpenWebUrl(targetUrl);
  };

  const resetAddressDraft = useCallback(() => {
    if (!activeArtifact) {
      setAddressDraft('');
      return;
    }
    setAddressDraft(
      catalogAddress
      || (activeArtifact.kind === 'web' && webState?.url
        ? webState.url
        : artifactAddressDisplay(activeArtifact)),
    );
  }, [activeArtifact, catalogAddress, webState?.url]);

  const webLoading = Boolean(pendingWebUrl) || Boolean(activeArtifact?.kind === 'web' && webState?.loading);
  const viewerProgressLoading = webLoading
    || Boolean(!showNewTab && activeArtifact?.kind === 'game-project' && gameFrameBackgroundLoading);

  useEffect(() => {
    if (activeArtifact?.kind === 'web' && webState?.url && !addressEditing) {
      setAddressDraft(webState.url);
    }
  }, [activeArtifact?.kind, webState?.url, addressEditing]);

  const handleBack = () => { if (isRemoteWeb) void webRef.current?.command('back'); };
  const handleForward = () => { if (isRemoteWeb) void webRef.current?.command('forward'); };
  const handleReload = () => {
    if (isRemoteWeb) void webRef.current?.command('reload');
    else { handleClearConsole(); setReloadKey(v => v + 1); }
  };

  const normalizedNewTabQuery = newTabQuery.trim();
  const shouldSearchCloudGames =
    cloud && showNewTab && (newTabFilter === 'all' || newTabFilter === 'web-apps');
  const [cloudGameSearch, setCloudGameSearch] = useState<{
    query: string;
    projects: GameSearchProjectItem[];
    templates: GameSearchTemplateItem[];
    failed: boolean;
  } | null>(null);
  const [gameSwitcherSearchQuery, setGameSwitcherSearchQuery] = useState('');
  const [cloudAddressGameSearch, setCloudAddressGameSearch] = useState<{
    query: string;
    projects: GameSearchProjectItem[];
    templates: GameSearchTemplateItem[];
  } | null>(null);
  const [cloudGameSearchAttempt, setCloudGameSearchAttempt] = useState(0);

  useEffect(() => {
    if (!cloud) return;
    const onAccountChanged = () => {
      setCloudGameSearch(null);
      setCloudAddressGameSearch(null);
      setCloudGameSearchAttempt(value => value + 1);
    };
    return subscribeAccountChanged(onAccountChanged);
  }, [cloud]);

  useEffect(() => {
    if (!shouldSearchCloudGames) return;
    let activeRequest = true;
    const controller = new AbortController();
    const delayMs = normalizedNewTabQuery ? 180 : 0;
    const run = async () => {
      try {
        const data = await gameApi.search(normalizedNewTabQuery, {
          scope: 'all',
          limit: 12,
          signal: controller.signal,
        });
        if (!activeRequest || controller.signal.aborted) return;
        setCloudGameSearch({
          query: normalizedNewTabQuery,
          projects: Array.isArray(data.projects) ? data.projects : [],
          templates: Array.isArray(data.templates) ? data.templates : [],
          failed: false,
        });
      } catch {
        if (!activeRequest || controller.signal.aborted) return;
        setCloudGameSearch({
          query: normalizedNewTabQuery,
          projects: [],
          templates: [],
          failed: true,
        });
      }
    };
    const timer = delayMs > 0 ? window.setTimeout(() => void run(), delayMs) : null;
    if (delayMs === 0) void run();
    return () => {
      activeRequest = false;
      if (timer !== null) window.clearTimeout(timer);
      controller.abort();
    };
  }, [shouldSearchCloudGames, normalizedNewTabQuery, cloudGameSearchAttempt]);

  const trimmedAddressQuery = addressDraft.trim();
  const inGameStudioMode = studioMode === 'game';
  const nonGameAddressQuery =
    !inGameStudioMode
    && addressEditing
    && trimmedAddressQuery
    && !(activeArtifact && activeArtifact.kind !== 'web' && trimmedAddressQuery === (catalogAddress || artifactAddressDisplay(activeArtifact)))
    && !INTERNAL_ARTIFACT_ADDRESS.test(trimmedAddressQuery)
    && !normalizeBrowserAddress(trimmedAddressQuery)
      ? trimmedAddressQuery
      : '';
  const activeAddressGameQuery = cloud
    ? (inGameStudioMode ? gameSwitcherSearchQuery : nonGameAddressQuery)
    : '';

  useEffect(() => {
    if (!activeAddressGameQuery) return;
    let activeRequest = true;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const data = await gameApi.search(activeAddressGameQuery, {
          scope: 'all',
          limit: 6,
          signal: controller.signal,
        });
        if (!activeRequest || controller.signal.aborted) return;
        setCloudAddressGameSearch({
          query: activeAddressGameQuery,
          projects: Array.isArray(data.projects) ? data.projects : [],
          templates: Array.isArray(data.templates) ? data.templates : [],
        });
      } catch {
        if (!activeRequest || controller.signal.aborted) return;
        setCloudAddressGameSearch({
          query: activeAddressGameQuery,
          projects: [],
          templates: [],
        });
      }
    }, 180);
    return () => {
      activeRequest = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeAddressGameQuery, cloudGameSearchAttempt]);

  const currentCloudGameSearch =
    shouldSearchCloudGames && cloudGameSearch?.query === normalizedNewTabQuery
      ? cloudGameSearch
      : null;

  const cloudQuickOpenGames = useMemo<SuperAgentResourceAttachment[]>(() => {
    if (!currentCloudGameSearch || currentCloudGameSearch.failed) return [];
    return mapCloudGameSearchToResources(
      currentCloudGameSearch.projects,
      currentCloudGameSearch.templates,
      locale,
      t,
    );
  }, [currentCloudGameSearch, locale, t]);

  const cloudAddressGameSuggestions = useMemo<SuperAgentResourceAttachment[]>(() => {
    if (!activeAddressGameQuery || cloudAddressGameSearch?.query !== activeAddressGameQuery) return [];
    return mapCloudGameSearchToResources(
      cloudAddressGameSearch.projects,
      cloudAddressGameSearch.templates,
      locale,
      t,
    );
  }, [activeAddressGameQuery, cloudAddressGameSearch, locale, t]);

  const quickOpenItems = useMemo(
    () =>
      workspaceItems
        .filter(item => ['design-project', 'motion-project', 'game-project', 'tv-project', 'asset', 'brand-kit'].includes(item.kind)),
    [workspaceItems],
  );
  const displaySubtitle = (item: SuperAgentArtifact | SuperAgentResourceAttachment) =>
    isPlayableAdArtifact(item) ? t('Ad-revenue game') : item.subtitle;
  const fallbackArtifactSubtitle = (item: SuperAgentArtifact) => {
    switch (item.kind) {
      case 'design-project':
        return item.entry || t('Design Studio');
      case 'motion-project':
        return t('Motion Studio');
      case 'game-project':
        return t('Game Studio');
      case 'brand-kit':
        return t('Brand Kit');
      case 'web':
        return item.url || artifactCanonicalAddress(item);
      default:
        return item.filePath || artifactCanonicalAddress(item);
    }
  };
  const searchableSubtitle = (item: SuperAgentArtifact | SuperAgentResourceAttachment) =>
    `${item.subtitle ?? ''} ${displaySubtitle(item) ?? ''}`;

  const matchesArtifactTab = (item: SuperAgentArtifact) => {
    if (newTabFilter === 'web-apps' && item.kind !== 'design-project' && item.kind !== 'game-project') return false;
    if (newTabFilter === 'motion' && item.kind !== 'motion-project' && item.kind !== 'motion-export') return false;
    if (newTabFilter === 'media' && !isMediaArtifact(item.kind)) return false;
    if (newTabFilter === 'brand-kit' && item.kind !== 'brand-kit') return false;
    if (newTabFilter === 'browser' && item.kind !== 'web') return false;
    return true;
  };

  const matchesResourceTab = (item: SuperAgentResourceAttachment) => {
    if (newTabFilter === 'web-apps' && item.kind !== 'design-project' && item.kind !== 'game-project') return false;
    if (newTabFilter === 'motion' && item.kind !== 'motion-project') return false;
    if (newTabFilter === 'media' && item.kind !== 'asset') return false;
    if (newTabFilter === 'brand-kit' && item.kind !== 'brand-kit') return false;
    if (newTabFilter === 'browser') return false;
    return true;
  };

  const filteredArtifacts = useMemo(
    () =>
      rankSearchResults(artifacts.filter(matchesArtifactTab), normalizedNewTabQuery, item => ({
        id: item.id,
        title: item.title,
        subtitle: searchableSubtitle(item),
        aliases: [item.url ?? '', item.kind],
      })).map(r => r.item),
    [artifacts, newTabFilter, normalizedNewTabQuery, t],
  );

  const filteredQuickOpen = useMemo(() => {
    const localRanked = rankSearchResults(quickOpenItems.filter(matchesResourceTab), normalizedNewTabQuery, item => ({
      id: item.id,
      title: item.title,
      subtitle: searchableSubtitle(item),
      tags: item.tags,
      aliases: [item.kind, item.scenario ?? '', item.modality ?? ''],
    })).map(r => r.item);

    if (!cloudQuickOpenGames.length) {
      return localRanked.slice(0, 12);
    }

    const cloudGameIds = new Set(cloudQuickOpenGames.map(item => item.id));
    const cloudProjects = cloudQuickOpenGames.filter(item => item.tags?.includes('mine'));
    const cloudTemplates = cloudQuickOpenGames.filter(item => !item.tags?.includes('mine'));
    const workspacePrimary: SuperAgentResourceAttachment[] = [
      ...cloudProjects,
      ...localRanked.filter(item => item.kind !== 'game-project' || !cloudGameIds.has(item.id)),
    ];

    // Reserve balanced capacity so templates/community games never evict owned projects or
    // non-game workspace resources (`design-project`, `motion-project`, `asset`, `brand-kit`).
    const maxTotal = 12;
    if (!workspacePrimary.length) {
      return cloudTemplates.slice(0, maxTotal);
    }
    if (!cloudTemplates.length) {
      return workspacePrimary.slice(0, maxTotal);
    }
    const primaryCap = Math.min(workspacePrimary.length, Math.max(6, maxTotal - cloudTemplates.length));
    const templateCap = Math.min(cloudTemplates.length, maxTotal - primaryCap);
    return [
      ...workspacePrimary.slice(0, primaryCap),
      ...cloudTemplates.slice(0, templateCap),
    ];
  }, [cloudQuickOpenGames, quickOpenItems, newTabFilter, normalizedNewTabQuery, t]);

  const activeExternalGameId = activeArtifact?.kind === 'game-project' && !activeArtifact.projectId && activeArtifact.id.startsWith('game:ext-')
    ? activeArtifact.id.slice('game:'.length)
    : null;
  const externalPlayableGames = useExternalPlayableGames(Boolean(activeExternalGameId));
  const communityMatch = activeArtifact?.kind === 'game-project' && !activeArtifact.projectId
    ? communityGames.find(game => `game:${game.id}` === activeArtifact.id)
      ?? (activeExternalGameId
        ? externalPlayableGames.find(game => game.id === activeExternalGameId) ?? getExternalPlayableGameById(activeExternalGameId)
        : undefined)
    : undefined;
  const sourceCredit = communityMatch?.external;
  const gameSnapshot = deliveryCard ?? gameMeta?.game ?? bundledMatch ?? communityMatch ?? matchingFeedGame;
  const previewBuild = getGamePreviewBuildState(activeArtifact, gameSnapshot, chatId, chatRunning);
  const trialFeedGame = requestedPublication ? gameSnapshot : matchingFeedGame ?? gameSnapshot;
  const toolbarGameAction = isGameTrial && !isMultiplayerGame && !trialFeedGame?.multiplayer && !isPlayOnlyExternalGame && onUseGameInAgent
    ? (artifact: SuperAgentArtifact, overrides?: GameRemixOverrides, firstPrompt?: string) => {
      if (overrides || firstPrompt) return onUseGameInAgent(artifact, trialPin, overrides, firstPrompt);
      if (trialFeedGame) return onUseGameInAgent(artifact, trialPin, undefined, undefined, trialFeedGame);
      return trialPin ? onUseGameInAgent(artifact, trialPin) : onUseGameInAgent(artifact);
    }
    : undefined;
  const trialActionRail = activeArtifact && activeArtifact.kind === 'game-project' && isGameTrial && gameFeed && trialFeedGame
    && (activeGameProjectId || activeArtifact.url)
    && (!sourceCredit || sourceCredit.embeddable)
    && !previewBuild.isBuilding && !previewBuild.isDraftOrFailed
    ? { game: trialFeedGame, feed: gameFeed }
    : undefined;
  const hasTrialActionRail = Boolean(trialActionRail);
  const toolbarSurpriseAction = !chatRunning && !previewBuild.isBuilding && !hasTrialActionRail
    && (!activeArtifact || activeArtifact.kind === 'game-project')
    ? gameFeed?.onSurpriseMe
    : undefined;
  const externalHref = activeArtifact
    ? activeArtifact.kind === 'design-project'
      // Cloud serves project pages on isolated preview origin; static template previews open directly.
      ? activeArtifact.projectId ? (cloud ? designEditorHref(activeArtifact.projectId) : designRoutes.raw(activeArtifact.projectId, activeArtifact.entry || 'index.html')) : activeArtifact.url
      : activeArtifact.kind === 'game-project'
        ? activeArtifact.projectId
          ? gameTrialPath(activeArtifact.projectId, isGameTrial ? trialPin : undefined)
          : activeArtifact.url
        : activeArtifact.kind === 'web'
          ? (webState?.url || activeArtifact.url)
          : undefined
    : undefined;
  const browserMenuExternalHref = hasTrialActionRail ? undefined : externalHref;
  const openInGameStudio = activeGameProjectId && onOpenInGameStudio
    ? () => onOpenInGameStudio(activeGameProjectId)
    : undefined;

  const primaryTvCandidate = useMemo(
    () => collectTvAssetProjectCandidates(openTabs, activeArtifact?.id)[0]
      ?? collectTvAssetProjectCandidates(artifacts, activeArtifact?.id)[0],
    [openTabs, artifacts, activeArtifact?.id],
  );
  const resolvedMediaUrl = activeArtifact && isMediaArtifact(activeArtifact.kind)
    ? resolveViewerMediaUrl(activeArtifact) ?? undefined
    : undefined;
  const motionExportPlayUrl = activeArtifact?.kind === 'motion-export'
    ? resolveMotionExportPlayUrl(activeArtifact, cloud)
    : undefined;
  const downloadHref = activeArtifact?.kind === 'motion-export'
    ? resolveMotionExportDownloadUrl(activeArtifact, cloud)
    : activeArtifact?.downloadUrl != null ? (normalizeMediaUrl(activeArtifact.downloadUrl) ?? undefined)
      : resolvedMediaUrl ? appendDownloadParam(resolvedMediaUrl) : undefined;

  // Keep the horizontal session tab bar visible when entering a game trial feed inside a chat
  // that already holds non-game artifacts so the user can always return to image/video/design tabs (OPEND-8471).
  const hasNonGameSessionTab = openTabs.some(
    tab =>
      tab.kind !== 'game-project'
      && tab.kind !== 'model-catalog'
      && !(tab.kind === 'web' && !isTvStudioArtifact(tab) && localPreviewArtifactIds?.has(tab.id)),
  );
  const isGameStudio = (!embeddedEditors || studioMode === 'game')
    && !(embeddedEditors && chatId && hasTrialActionRail && hasNonGameSessionTab);
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const onToggleExpandRef = useRef(onToggleExpand);
  onToggleExpandRef.current = onToggleExpand;
  const onOpenInDesignStudioRef = useRef(onOpenInDesignStudio);
  onOpenInDesignStudioRef.current = onOpenInDesignStudio;
  // Pane navigation does not go through the workspace router's save guard.
  // Cancel a pending navigation if its editor disappears or another action supersedes it.
  const motionNavigation = useRef(0);
  useLayoutEffect(() => () => { motionNavigation.current++; }, [active, activeTabId, activeArtifact?.projectId]);
  const leaveMotion = async (navigate: () => void) => {
    const sequence = ++motionNavigation.current;
    if (activeArtifact?.kind === 'motion-project' && motionToolbarHost?.beforeViewChange) {
      try {
        await motionToolbarHost.beforeViewChange();
      } catch (error) {
        if (motionNavigation.current === sequence) onNotify?.(error instanceof Error ? error.message : t('Could not save changes'), 'error');
        return;
      }
    }
    if (motionNavigation.current === sequence) navigate();
  };
  const onClosePane = () => void leaveMotion(requestClosePane);
  const onNewTab = () => void leaveMotion(requestNewTab);
  const onSelectTab = (id: string) => id === activeTabId ? requestSelectTab(id) : void leaveMotion(() => requestSelectTab(id));
  const onCloseTab = (id: string) => id !== activeTabId ? requestCloseTab(id) : void leaveMotion(() => requestCloseTab(id));
  const onClosePaneRef = useRef(onClosePane);
  onClosePaneRef.current = onClosePane;
  const onAttachBrowserAnnotationRef = useRef(onAttachBrowserAnnotation);
  onAttachBrowserAnnotationRef.current = onAttachBrowserAnnotation;
  const embeddedDesignChatIdRef = useRef(chatId);
  embeddedDesignChatIdRef.current = chatId;
  const handleEmbeddedDesignNavigate = useCallback(({ projectId: nextProjectId }: { projectId?: string | null }) => {
    if (nextProjectId) {
      onOpenInDesignStudioRef.current(nextProjectId);
    } else {
      onClosePaneRef.current();
    }
  }, []);
  const handleEmbeddedDesignAttach = useCallback((items: SuperAgentResourceAttachment[]) => {
    const attach = onAttachBrowserAnnotationRef.current;
    if (!attach) return false;
    const sourceChatId = embeddedDesignChatIdRef.current ?? undefined;
    for (const item of items) {
      attach(item, false, sourceChatId);
    }
    return true;
  }, []);
  const handleEmbeddedDesignScreenshot = useCallback(async (screenshot: CompanionScreenshotPayload) => {
    const attach = onAttachBrowserAnnotationRef.current;
    if (!attach) return false;
    const sourceChatId = embeddedDesignChatIdRef.current;
    let screenshotUrl = screenshot.dataUrl;
    let screenshotPath: string | undefined;
    try {
      const uploadDataUrl = await compressAnnotationPngDataUrl(screenshot.dataUrl);
      const uploaded = await uploadSuperAgentAnnotationImage(
        sourceChatId,
        uploadDataUrl,
        effectivePreviewBrowserSessionId,
      );
      if (uploaded.screenshotUrl) screenshotUrl = uploaded.screenshotUrl;
      screenshotPath = uploaded.screenshotPath;
    } catch {
      // Fall back to inline data URL preview if upload fails.
    }
    if (embeddedDesignChatIdRef.current !== sourceChatId) return false;
    attach({
      id: `design-shot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      kind: 'browser-annotation',
      title: screenshot.title || t('Page screenshot'),
      subtitle: screenshot.filePath,
      previewUrl: screenshotUrl,
      annotation: {
        mode: 'screenshot',
        pageUrl: `/projects/${encodeURIComponent(screenshot.projectId)}`,
        pageTitle: screenshot.title,
        filePath: screenshot.filePath,
        viewport: screenshot.viewport,
        screenshotUrl,
        ...(screenshotPath ? { screenshotPath } : {}),
        artifactId: activeArtifact?.id || `design:${screenshot.projectId}`,
        artifactKind: 'design-project',
        projectId: screenshot.projectId,
        revision: screenshot.revision,
      },
    }, false, sourceChatId ?? undefined);
    return true;
  }, [activeArtifact?.id, effectivePreviewBrowserSessionId, t]);
  // Respect the explicit desired fullscreen boolean instead of blindly toggling `expanded`,
  // preventing oscillation loops with FileViewer's companion fullscreen effect (OPEND-8435).
  const handleEmbeddedDesignFullscreen = useCallback((nextFullscreen: boolean) => {
    if (nextFullscreen !== expandedRef.current) {
      onToggleExpandRef.current();
    }
  }, []);
  const isOpenDesignCloudArtifact = opendesignCloudEnabled && activeArtifact?.kind === 'design-project' && Boolean(activeArtifact.projectId);
  const mergeDesignTools = !isGameStudio && !isOpenDesignCloudArtifact && !showNewTab && activeArtifact?.kind === 'design-project' && Boolean(activeArtifact.projectId);
  const workspaceChrome = useOptionalWorkspaceChrome();
  const sourceUpdateAnchor = workspaceChrome?.setSourceUpdateAnchor;
  const setMotionWorkspace = workspaceChrome?.setMotionWorkspace;
  const registerMotionGuard = workspaceChrome?.registerEditor;

  const linkOnly = !embeddedEditors && !isOpenDesignCloudArtifact && ['web', 'design-project', 'motion-project'].includes(activeArtifact?.kind ?? '');
  const hasModeSwitch = (embeddedEditors && !isOpenDesignCloudArtifact && activeArtifact?.kind === 'design-project') || Boolean(activeGameProjectId && !isGameTrial);
  const canCloudShare = !showNewTab && (
    (embeddedEditors && activeArtifact?.kind === 'motion-project' && Boolean(activeArtifact.projectId) && !chatRunning)
    || (!cloud && activeArtifact?.kind === 'design-project' && Boolean(activeArtifact.projectId))
    // A game still building its placeholder or stopped before finishing has nothing to share yet (OPEND-6782).
    // Regular team members cannot manage cloud share for another member's game (OPEND-8965).
    || (Boolean(gameCloudTarget) && canManageGameShare && (!cloud || Boolean(publishGameId)) && !previewBuild.stalledBuild && !previewBuild.isBuilding)
  );
  const activeDeviceIcon = activeArtifact?.kind === 'web'
    ? (webDevicePreset === 'mobile' ? 'smartphone-line' : webDevicePreset === 'tablet' ? 'tablet-line' : 'computer-line')
    : (viewport === 'mobile' ? 'smartphone-line' : viewport === 'tablet' ? 'tablet-line' : 'computer-line');
  const hasTrailerView = Boolean(!showNewTab && activeArtifact?.kind === 'game-project' && gameMeta?.trailerUrl);
  const viewModeOptions: Array<{ id: 'preview' | 'code' | 'trailer'; label: string; icon: string }> = [
    { id: 'preview', label: t('Preview'), icon: 'eye-line' },
    { id: 'code', label: t('Code'), icon: 'code-s-slash-line' },
    ...(hasTrailerView
      ? [{ id: 'trailer' as const, label: t('Trailer'), icon: 'film-line' }]
      : []),
  ];
  const activeViewModeOption = viewModeOptions.find(opt => opt.id === viewMode) ?? viewModeOptions[0];

  const submitAddress = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const currentAddress = catalogAddress
      || (activeArtifact
        ? (activeArtifact.kind === 'web' && webState?.url ? webState.url : artifactAddressDisplay(activeArtifact))
        : '');
    const normalized = normalizeBrowserAddress(trimmed);
    const displayedUrl = activeArtifact?.kind === 'web'
      ? (webState?.url || activeArtifact.url)
      : activeArtifact?.url;
    const sameAsCurrent = !showNewTab && Boolean(activeArtifact) && (
      trimmed === currentAddress
      || sameBrowserUrl(normalized, displayedUrl)
    );
    if (sameAsCurrent) {
      setAddressEditing(false);
      addressInputRef.current?.blur();
      handleReload();
      return;
    }
    if (INTERNAL_ARTIFACT_ADDRESS.test(trimmed)) {
      setAddressEditing(false);
      addressInputRef.current?.blur();
      return;
    }
    setAddressEditing(false);
    addressInputRef.current?.blur();
    if (publishPanelOpen && activeArtifact) gamePublishActions.close(activeArtifact.id);
    navigateWeb(normalized ?? searchWebUrl(trimmed));
  };

  const useGameAnnotationTools = isGameStudio && activeArtifact?.kind === 'game-project';
  const annotateLabel = t(useGameAnnotationTools ? 'Annotate' : 'Annotate elements, regions, and drawings');
  const annotateIcon = useGameAnnotationTools ? 'pen-nib-line' : 'focus-3-line';
  const toggleAnnotation = () => {
    if (!annotateActive) setAnnotTool('select');
    setAnnotateActive(!annotateActive);
  };
  const annotateButtonNode = supportsAnnotate ? (
    <Tooltip label={annotateLabel}>
      <Button size="xs"
        variant="ghost"
        className="motion-icon-button om-sa-annotate-btn"
        data-active={annotateActive || undefined}
        aria-label={annotateLabel}
        aria-pressed={annotateActive}
        onMouseDown={event => event.preventDefault()}
        onClick={toggleAnnotation}
        icon={<RemixIcon name={annotateIcon} size={15} />}
      />
    </Tooltip>
  ) : null;

  const viewportPopoverNode = showViewportMenu ? (
    <Popover
      open={deviceMenuOpen}
      onOpenChange={setDeviceMenuOpen}
      side="bottom"
      align="end"
      initialFocus={false}
      aria-label={t('Viewport presets')}
      tooltip={t('Viewport presets')}
      className="om-sa-device-menu-popover"
      trigger={
        <Button
          variant="plain"
          type="button"
          className="om-sa-device-trigger"
          data-active={deviceMenuOpen || undefined}
          aria-label={t('Viewport presets')}
          aria-expanded={deviceMenuOpen}
        >
          <RemixIcon name={activeDeviceIcon} size={15} />
          <RiArrowDownSLine size={13} className="om-sa-device-caret" />
        </Button>
      }
    >
      <div className="om-sa-device-menu" role="menu" aria-label={t('Viewport presets')}>
        {activeArtifact?.kind === 'web' ? (
          <>
            {WEB_DEVICE_PRESETS.map(preset => {
              const isActive = webDevicePreset === preset.id;
              const dims = preset.width && preset.height
                ? (isActive && webDeviceRotated ? `${preset.height} × ${preset.width}` : `${preset.width} × ${preset.height}`)
                : t('Auto');
              return (
                <Button
                  key={preset.id}
                  variant="plain"
                  type="button"
                  role="menuitemradio"
                  aria-checked={isActive}
                  className="om-sa-device-menu-item"
                  data-active={isActive || undefined}
                  onClick={() => {
                    setWebDevicePreset(preset.id);
                    if (preset.id === 'responsive') setWebDeviceRotated(false);
                    setDeviceMenuOpen(false);
                  }}
                >
                  <RemixIcon name={preset.icon} size={14} />
                  <span className="om-sa-device-menu-label">{t(preset.label)}</span>
                  <small className="om-sa-device-menu-dims">{dims}</small>
                  <span className="om-sa-device-menu-check" aria-hidden="true">
                    {isActive && <RiCheckLine size={14} />}
                  </span>
                </Button>
              );
            })}
            {fixedViewport && (
              <>
                <div className="om-sa-browser-menu-sep" role="separator" />
                <Button
                  variant="plain"
                  type="button"
                  role="menuitem"
                  className="om-sa-device-menu-item"
                  data-active={webDeviceRotated || undefined}
                  onClick={() => setWebDeviceRotated(v => !v)}
                >
                  <RiClockwiseLine size={14} />
                  <span className="om-sa-device-menu-label">{t('Rotate viewport')}</span>
                  <small className="om-sa-device-menu-dims">
                    {fixedViewport.width} × {fixedViewport.height}
                  </small>
                  <span className="om-sa-device-menu-check" aria-hidden="true" />
                </Button>
              </>
            )}
          </>
        ) : (
          designViewports.map(preset => {
            const isActive = viewport === preset.id;
            const dims = preset.width && preset.height
              ? `${preset.width} × ${preset.height}`
              : t('Auto');
            return (
              <Button
                key={preset.id}
                variant="plain"
                type="button"
                role="menuitemradio"
                aria-checked={isActive}
                className="om-sa-device-menu-item"
                data-active={isActive || undefined}
                onClick={() => {
                  userChoseViewportForArtifactRef.current = activeArtifact?.id ?? null;
                  setManualViewport(activeArtifact?.id ? { artifactId: activeArtifact.id, preset: preset.id } : null);
                  setViewport(preset.id);
                  setDeviceMenuOpen(false);
                }}
              >
                <RemixIcon name={preset.icon} size={14} />
                <span className="om-sa-device-menu-label">{t(preset.label)}</span>
                <small className="om-sa-device-menu-dims">{dims}</small>
                <span className="om-sa-device-menu-check" aria-hidden="true">
                  {isActive && <RiCheckLine size={14} />}
                </span>
              </Button>
            );
          })
        )}
      </div>
    </Popover>
  ) : null;

  const screenshotButtonNode = canCaptureScreenshot ? (
    <Tooltip label={t('Capture screenshot to chat')}>
      <Button size="sm"
        type="button"
        variant={useGameAnnotationTools ? 'plain' : 'ghost'}
        className={useGameAnnotationTools ? 'om-sa-annot-tool-btn' : 'motion-icon-button'}
        aria-label={t('Capture screenshot to chat')}
        disabled={capturingScreenshot}
        onClick={() => void handleCaptureScreenshot()}
      >
        {capturingScreenshot ? <RiLoader4Line size={15} /> : <RiCameraLine size={15} />}
        {useGameAnnotationTools && <span>{t('Screenshot')}</span>}
      </Button>
    </Tooltip>
  ) : null;

  const useGameRuntimeErrors = isGameStudio && Boolean(publishGameId);
  const consoleButtonNode = !useGameRuntimeErrors && supportsAnnotate && (previewErrorCount > 0 || consoleOpen) ? (
    <Tooltip label={t('Console & errors')}>
      <Button size="sm"
        variant="ghost"
        type="button"
        className="motion-icon-button om-sa-console-toggle-btn"
        data-active={consoleOpen || undefined}
        aria-label={t('Open console')}
        onClick={() => {
          setConsoleOpen(v => {
            const next = !v;
            if (next && activeGameProjectId) gameTuningActions.setDrawerOpen(activeGameProjectId, false);
            return next;
          });
        }}
      >
        <RiTerminalBoxFill size={15} />
        {previewErrorCount > 0 && (
          <span className="om-sa-console-toolbar-badge">{previewErrorCount > 99 ? '99+' : previewErrorCount}</span>
        )}
      </Button>
    </Tooltip>
  ) : null;

  // A template with prebuilt looks keeps one remix button: the panel's, which carries the chosen look and numbers.
  const trialCard = [gameMeta?.game, gameFeed?.currentGame, cloud ? undefined : bundledMatch].find(card =>
    card?.id === activeGameProjectId && (!trialPin || card?.templatePublicationId === trialPin));
  const remixPanelOwnsRemix = isGameTrial && Boolean(readRemixSpec(trialCard));
  const remixButtonNode = !hasTrialActionRail && toolbarGameAction && activeArtifact && !remixPanelOwnsRemix ? (
    <Tooltip label={t('Remix', undefined, 'game')}>
      <Button
        variant="plain"
        type="button"
        className="om-sa-toolbar-btn om-sa-game-use-btn"
        aria-label={t('Remix', undefined, 'game')}
        onClick={() => toolbarGameAction(activeArtifact)}
      >
        <RiSparklingLine size={14} />
        <span>{t('Remix', undefined, 'game')}</span>
      </Button>
    </Tooltip>
  ) : null;

  const liveSharePlays = activeArtifact?.kind === 'game-project'
    ? shareStatusEntry?.artifactId === activeArtifact.id && shareStatusEntry.status
      ? shareStatusEntry.status.active?.status === 'published'
        ? (normalizeWebPublishStats(shareStatusEntry.status.active.stats)?.plays ?? 0)
        : undefined
      : gameMeta?.source === 'mine' && gameMeta.shareStats?.status === 'published'
        ? gameSharePlayCounts(gameMeta.shareStats).plays
        : undefined
    : undefined;

  const handleConsumeShareAutoOpen = useCallback(() => {
    setLocalShareAutoOpenArtifactId(null);
    if (pendingDeployArtifactId && pendingDeployArtifactId === activeArtifact?.id) {
      onConsumeDeployRequest?.();
    }
  }, [activeArtifact?.id, onConsumeDeployRequest, pendingDeployArtifactId]);

  const showGamePendingUpdate = Boolean(
    !showNewTab
    && activeArtifact?.kind === 'game-project'
    && !isGameTrial
    && gameBuildUpdate?.hasPendingUpdate,
  );
  const showGameBackgroundOptimizing = Boolean(
    !showNewTab
    && activeArtifact?.kind === 'game-project'
    && !isGameTrial
    && !showGamePendingUpdate
    && (gameBuildUpdate?.isOptimizing || (chatRunning && activeArtifact.buildPhase === 'playable_preview')),
  );
  const gameBuildStatusNode = showGamePendingUpdate ? (
    <Tooltip label={t('New version ready · Refresh')}>
      <Button
        variant="plain"
        type="button"
        className="om-sa-game-update-pill"
        data-state="ready"
        data-compact={compactToolbar || undefined}
        aria-label={t('New version ready · Refresh')}
        onClick={() => {
          reportGamePreviewRefresh('preview_manual_refresh', deliveryCard ?? gameMeta?.game, activeGameProjectId);
          handleReload();
        }}
      >
        <span className="om-sa-game-update-dot" aria-hidden="true" />
        <RiRefreshLine size={13} />
        <span className="om-sa-game-update-label-full">{t('New version ready · Refresh')}</span>
        <span className="om-sa-game-update-label-short" aria-hidden="true">{t('Refresh')}</span>
      </Button>
    </Tooltip>
  ) : showGameBackgroundOptimizing ? (
    <Tooltip label={t('Optimizing in background…')}>
      <span
        className="om-sa-game-update-pill"
        data-state="optimizing"
        data-compact={compactToolbar || undefined}
        role="status"
        aria-live="polite"
        aria-label={t('Optimizing in background…')}
      >
        <RiLoader4Line size={13} className="om-sa-spin" />
        <span className="om-sa-game-update-label-full">{t('Optimizing in background…')}</span>
      </span>
    </Tooltip>
  ) : null;

  const sharePopoverCore = canCloudShare && activeArtifact && (activeArtifact.kind === 'game-project' || activeArtifact.kind === 'design-project' || activeArtifact.kind === 'motion-project') ? (
    <WebPublishPopover
      compact
      targetKind={activeArtifact.kind === 'game-project' ? 'game' : activeArtifact.kind === 'motion-project' ? 'motion' : 'design'}
      targetId={activeArtifact.kind === 'game-project' ? gameCloudTarget!.targetId : activeArtifact.projectId!}
      embedUrl={gameCloudTarget?.embedUrl}
      revision={gameCloudTarget?.revision}
      pinRevision={Boolean(gameCloudTarget?.revision)}
      filePath={activeArtifact.kind === 'game-project' ? gameCloudTarget?.filePath : activeArtifact.entry}
      title={activeArtifact.title}
      triggerLabel={activeArtifact.kind === 'motion-project' ? t('Publish project preview') : undefined}
      triggerClassName={hasTrialActionRail ? 'om-gf-action-btn' : 'om-sa-share-trigger'}
      triggerIcon={activeArtifact.kind === 'motion-project' || (isGameStudio && !hasTrialActionRail) ? null : undefined}
      showTriggerTitle={!isGameStudio}
      iconOnly={hasTrialActionRail}
      side={hasTrialActionRail ? 'left' : undefined}
      autoOpen={pendingDeployArtifactId === activeArtifact.id || localShareAutoOpenArtifactId === activeArtifact.id}
      onAutoOpenConsumed={handleConsumeShareAutoOpen}
      revisionKey={activeArtifact.revision ?? String(activeArtifact.updatedAt)}
      triggerPlaysCount={sharePlayStatsEnabled ? liveSharePlays : (liveSharePlays !== undefined ? 0 : undefined)}
      onStatusChange={next => setShareStatusEntry({ artifactId: activeArtifact.id, status: next })}
      onOpenChange={open => setSharePanelOpenArtifactId(prev => (open ? activeArtifact.id : prev === activeArtifact.id ? null : prev))}
      onOpenAccount={onOpenAccountSettings}
      onNotify={onNotify}
    />
  ) : null;
  // Right after the player's own game finishes building, the pointing hand suggests sharing it (once per game).
  const shareGuideEligible = Boolean(activeArtifact?.kind === 'game-project' && activeGameProjectId && sharePopoverCore) && shouldOfferShareGuide({
    gameId: activeGameProjectId,
    source: gameMeta?.source,
    status: gameMeta?.status,
    createdAt: gameMeta?.createdAt,
    updatedAt: gameMeta?.updatedAt,
    chatRunning: Boolean(chatRunning),
    alreadyShared: liveSharePlays !== undefined,
    shareAvailable: !isGameTrial && viewMode === 'preview' && !publishPanelOpen
      && pendingDeployArtifactId !== activeArtifact?.id && localShareAutoOpenArtifactId !== activeArtifact?.id
      && sharePanelOpenArtifactId !== activeArtifact?.id,
  });
  const activeGameVisibility =
    activeGameProjectId && gameVisibilityOverride?.gameId === activeGameProjectId
      ? gameVisibilityOverride.visibility
      : gameMeta?.game?.visibility;

  const gameCollabNode =
    !showNewTab &&
    activeArtifact?.kind === 'game-project' &&
    activeGameProjectId &&
    gameSource === 'mine' ? (
      <div className="om-motion-collab-group">
        <ProjectPresenceBar
          kind="game"
          projectId={activeGameProjectId}
          visibility={activeGameVisibility}
        />
        <ProjectVisibilityControl
          visibility={activeGameVisibility}
          isOwner={gameMeta?.game?.isOwner !== false}
          busy={gameVisibilityBusy}
          onChangeVisibility={async (next) => {
            if (gameVisibilityBusy) return;
            setGameVisibilityBusy(true);
            try {
              await gameApi.updateVisibility(activeGameProjectId, next);
              setGameVisibilityOverride({ gameId: activeGameProjectId, visibility: next });
              onNotify?.(next === 'team' ? t('Shared with team') : t('Set to private'), 'info');
            } catch (error) {
              onNotify?.(
                error instanceof Error ? error.message : t('Could not update visibility.'),
                'error',
              );
            } finally {
              setGameVisibilityBusy(false);
            }
          }}
        />
      </div>
    ) : null;

  const sharePopoverNode = !hasTrialActionRail && sharePopoverCore ? (
    <GameShareGuide gameId={activeArtifact?.kind === 'game-project' ? activeGameProjectId ?? null : null} eligible={shareGuideEligible}>
      {sharePopoverCore}
    </GameShareGuide>
  ) : null;

  const tuningAvailable = Boolean(
    !showNewTab
    && activeArtifact?.kind === 'game-project'
    && activeGameProjectId
    && viewMode === 'preview'
    && !communityMatch?.external
    && tuningSession?.state?.available,
  );
  const tuningDrawerOpen = Boolean(tuningAvailable && !publishPanelOpen && tuningSession?.drawerOpen);

  const tuningTriggerNode = tuningAvailable && activeGameProjectId ? (
    <Tooltip label={t('All tuning parameters')}>
      <Button
        variant="plain"
        type="button"
        className="om-sa-tune-trigger"
        data-active={tuningDrawerOpen || undefined}
        aria-label={t('All tuning parameters')}
        aria-pressed={tuningDrawerOpen}
        onClick={() => {
          if (publishPanelOpen && activeArtifact) gamePublishActions.close(activeArtifact.id);
          if (!tuningDrawerOpen) setConsoleOpen(false);
          gameTuningActions.toggleDrawer(activeGameProjectId);
        }}
      >
        {(tuningSession?.state?.dirtyCount ?? 0) > 0 && (
          <span className="om-sa-tune-dirty-dot" aria-hidden="true" />
        )}
        <RiEqualizerLine size={14} />
        {!compactToolbar && <span>{t('Tuning')}</span>}
      </Button>
    </Tooltip>
  ) : null;

  const publishTriggerNode = !showNewTab && activeArtifact?.kind === 'game-project' && publishGameId && !previewBuild.stalledBuild && !previewBuild.isBuilding ? (
    <Button
      variant="plain"
      type="button"
      className="om-sa-share-trigger om-sa-publish-trigger"
      data-active={publishPanelOpen || undefined}
      aria-label={t('Publish')}
      aria-pressed={publishPanelOpen}
      onClick={() => {
        const input = buildGamePublishOpenInput(activeArtifact, {
          chatId: localPreviewArtifactIds?.has(activeArtifact.id) ? null : chatId,
          coverPath: gameMeta?.game?.cover,
          catalogSource: gameMeta?.source,
          orientation: gameMeta?.orientation,
          includeLink: canCloudShare,
        });
        if (input) gamePublishActions.toggle(input);
      }}
    >
      {!isGameStudio && <RiUpload2Line size={14} />}
      <span>{t('Publish')}</span>
    </Button>
  ) : null;

  const handleSelectGameStudioView = (nextView: GameStudioTabId | 'trailer') => {
    if (nextView === 'cloud') return;
    if (publishPanelOpen && activeArtifact) gamePublishActions.close(activeArtifact.id);
    setViewMode(nextView);
  };

  const runtimeErrorLabel = useGameRuntimeErrors && previewErrorCount > 0
    ? t('{count} runtime errors', { count: previewErrorCount })
    : null;
  const runtimeErrorsNode = !showNewTab && runtimeErrorLabel ? (
    <Tooltip label={runtimeErrorLabel}>
      <Button
        variant="plain"
        type="button"
        className="om-sa-toolbar-btn om-sa-game-runtime-errors"
        aria-label={runtimeErrorLabel}
        aria-expanded={consoleOpen && consoleFilter === 'errors' && supportsAnnotate && !publishPanelOpen && !tuningDrawerOpen}
        onClick={() => {
          handleSelectGameStudioView('preview');
          if (activeGameProjectId) gameTuningActions.setDrawerOpen(activeGameProjectId, false);
          setConsoleFilter('errors');
          setConsoleOpen(true);
        }}
      >
        <RiErrorWarningLine size={15} />
        <span className="om-sa-game-runtime-errors-label">{runtimeErrorLabel}</span>
        <span className="om-sa-game-runtime-errors-count" aria-hidden="true">{previewErrorCount}</span>
      </Button>
    </Tooltip>
  ) : null;

  const showGameAudioControl = Boolean(
    active && isGameStudio && !showNewTab && !publishPanelOpen && viewMode === 'preview'
    && activeArtifact?.kind === 'game-project' && activeGameProjectId && !communityMatch?.external
    && !previewBuild.isBuilding && !previewBuild.isDraftOrFailed,
  );
  const toggleGameAudioMute = () => {
    if (gameAudioMuted || gameAudioVolume <= 0.001) {
      const restored = gameAudioVolume <= 0.001
        ? (lastNonZeroVolumeRef.current > 0.05 ? lastNonZeroVolumeRef.current : 0.7)
        : gameAudioVolume;
      applyGameAudioPref({ muted: false, volume: restored });
    } else {
      applyGameAudioPref({ muted: true, volume: gameAudioVolume });
    }
  };

  const isMotionProject = !linkOnly && !showNewTab && activeArtifact?.kind === 'motion-project' && Boolean(activeArtifact.projectId);
  const cloudMotion = cloud && isMotionProject;
  const expandLabel = cloudMotion
    ? t(expanded ? 'Exit fullscreen' : 'View in full screen')
    : t(expanded ? 'Exit fullscreen' : 'Expand viewer');
  const compactMotionTools = isMotionProject && motionToolbarHost && compactToolbar && !isGameStudio;
  useLayoutEffect(() => {
    if (!active || !isMotionProject || !setMotionWorkspace) return;
    return () => setMotionWorkspace(null);
  }, [active, isMotionProject, activeArtifact?.projectId, setMotionWorkspace]);
  // The workspace drawer navigates the outer window. Flush edits in the iframe before leaving it.
  const waitForMotionSaves = motionToolbarHost?.beforeViewChange;
  useEffect(() => {
    if (!active || !isMotionProject || !setMotionWorkspace || !registerMotionGuard || !waitForMotionSaves) return;
    registerMotionGuard({ waitForSaves: waitForMotionSaves, blocked: false, saveState: '', message: '' });
    return () => registerMotionGuard(null);
  }, [active, isMotionProject, setMotionWorkspace, registerMotionGuard, waitForMotionSaves]);
  const browserMenuPopoverNode = activeArtifact ? (
    <Popover
      open={browserMenuOpen}
      onOpenChange={setBrowserMenuOpen}
      side="bottom"
      align="end"
      initialFocus={false}
      aria-label={t('Browser options')}
      renderPanel={<MenuPanel data-menu-layout="custom" />}
      className="motion-positioned-menu om-sa-browser-menu-popover"
      trigger={
        <Button size="xs"
          variant="ghost"
          className="motion-icon-button"
          ref={browserMenuTrigger}
          data-active={browserMenuOpen || undefined}
          aria-label={t('Browser options')}
          icon={<RiMoreLine size={15} />}
        />
      }
    >
      <div className="om-sa-browser-menu" role="menu" aria-label={t('Browser options')}>
        {isGameStudio && hasTrailerView && (
          <Button
            variant="plain"
            type="button"
            role="menuitemradio"
            aria-checked={viewMode === 'trailer' && !publishPanelOpen}
            className="om-sa-browser-menu-item"
            onClick={() => {
              setBrowserMenuOpen(false);
              handleSelectGameStudioView('trailer');
            }}
          >
            <RiFilmLine size={14} />
            <span>{t('Trailer')}</span>
          </Button>
        )}
        {compactMotionTools && (
          <Button
            variant="plain"
            type="button"
            role="menuitem"
            className="om-sa-browser-menu-item"
            onClick={() => {
              setBrowserMenuOpen(false);
              handleReload();
            }}
          >
            <RiRefreshLine size={14} />
            <span>{t('Reload')}</span>
          </Button>
        )}
        {isRemoteWeb && (
          <Button
            variant="plain"
            type="button"
            role="menuitem"
            className="om-sa-browser-menu-item"
            onClick={() => {
              setBrowserMenuOpen(false);
              void handleBrowserCommand('hard-reload');
            }}
          >
            <RiRefreshLine size={14} />
            <span>{t('Hard reload')}</span>
          </Button>
        )}

        {isGameStudio && compactToolbar && supportsAnnotate && (
          <Button
            variant="plain"
            type="button"
            role="menuitem"
            className="om-sa-browser-menu-item"
            data-active={annotateActive || undefined}
            onClick={() => {
              setBrowserMenuOpen(false);
              toggleAnnotation();
            }}
          >
            <RemixIcon name={annotateIcon} size={14} />
            <span>{t(useGameAnnotationTools ? 'Annotate' : 'Annotate frame')}</span>
          </Button>
        )}

        {canCaptureScreenshot && compactToolbar && !useGameAnnotationTools && (
          <Button
            variant="plain"
            type="button"
            role="menuitem"
            className="om-sa-browser-menu-item"
            disabled={capturingScreenshot}
            onClick={() => {
              setBrowserMenuOpen(false);
              void handleCaptureScreenshot();
            }}
          >
            <RiCameraLine size={14} />
            <span>{t('Capture screenshot to chat')}</span>
          </Button>
        )}
        {supportsAnnotate && (
          <Button
            variant="plain"
            type="button"
            role="menuitem"
            className="om-sa-browser-menu-item"
            data-active={consoleOpen || undefined}
            onClick={() => {
              setBrowserMenuOpen(false);
              setConsoleOpen(v => !v);
            }}
          >
            <RiTerminalBoxFill size={14} />
            <span>{t('Console & errors')}</span>
            {(previewErrorCount > 0 || consoleEntries.length > 0) && (
              <small className="om-sa-browser-menu-count" data-error={previewErrorCount > 0 || undefined}>
                {previewErrorCount > 0 ? previewErrorCount : consoleEntries.length}
              </small>
            )}
          </Button>
        )}

        {browserMenuExternalHref && (
          <Button
            variant="plain"
            type="button"
            role="menuitem"
            className="om-sa-browser-menu-item"
            onClick={() => {
              setBrowserMenuOpen(false);
              window.open(browserMenuExternalHref, '_blank', 'noopener,noreferrer');
            }}
          >
            <RiExternalLinkLine size={14} />
            <span>{t('Open external')}</span>
          </Button>
        )}

        {sourceCredit && (
          <a
            href={sourceCredit.postUrl}
            target="_blank"
            rel="noopener noreferrer"
            role="menuitem"
            className="om-sa-browser-menu-item"
            onClick={() => setBrowserMenuOpen(false)}
          >
            <RiExternalLinkLine size={14} />
            <span>{t('Original author · {author}', { author: sourceCredit.author })}</span>
          </a>
        )}

        {downloadHref && (
          <a
            href={downloadHref}
            download
            role="menuitem"
            className="om-sa-browser-menu-item"
            onClick={event => {
              if (activeArtifact.kind === 'motion-export') {
                void handleMotionExportDownload(event, cloud, activeArtifact.title, () => onNotify?.(t('Download failed'), 'error'));
              }
              setBrowserMenuOpen(false);
            }}
          >
            <RiDownload2Line size={14} />
            <span>{t('Download')}</span>
          </a>
        )}

        {activeArtifact.kind !== 'web' && (
          <>
            {(supportsAnnotate || browserMenuExternalHref || sourceCredit || downloadHref)
              // Games only have "Open in Game Studio" below; skip the separator when it is absent.
              && (activeArtifact.kind !== 'game-project' || openInGameStudio) && (
              <div role="separator" />
            )}

            {/* Game templates already have a Remix action in the viewer. */}
            {(isMediaArtifact(activeArtifact.kind) || ['design-project', 'motion-project', 'brand-kit'].includes(activeArtifact.kind)) && (
              <Button
                variant="plain"
                type="button"
                role="menuitem"
                className="om-sa-browser-menu-item"
                onClick={() => {
                  setBrowserMenuOpen(false);
                  onAttachArtifact(activeArtifact);
                }}
              >
                <RiAddLine size={14} />
                <span>{t('Attach')}</span>
              </Button>
            )}

            {activeArtifact.kind === 'motion-project' && activeArtifact.projectId && (
              <Button
                variant="plain"
                type="button"
                role="menuitem"
                className="om-sa-browser-menu-item"
                disabled={capturingMotionFrame}
                onClick={() => {
                  setBrowserMenuOpen(false);
                  void (async () => {
                    setCapturingMotionFrame(true);
                    try {
                      await motionViewRef.current?.captureFrame();
                    } finally {
                      setCapturingMotionFrame(false);
                    }
                  })();
                }}
              >
                <RiCameraLine size={14} />
                <span>{t('Capture frame')}</span>
              </Button>
            )}

            {activeArtifact.kind === 'design-project' && activeArtifact.projectId && (
              <Button
                variant="plain"
                type="button"
                role="menuitem"
                className="om-sa-browser-menu-item"
                onClick={() => {
                  setBrowserMenuOpen(false);
                  onOpenInDesignStudio(activeArtifact.projectId!);
                }}
              >
                <RiLayoutLine size={14} />
                <span>{t('Open in Design Studio')}</span>
              </Button>
            )}

            {activeArtifact.kind === 'motion-project' && motionToolbarHost && (
              <>
                {motionToolbarHost.openHistory && (
                  <Button
                    variant="plain"
                    type="button"
                    role="menuitem"
                    aria-haspopup="dialog"
                    className="om-sa-browser-menu-item"
                    onClick={() => {
                      setBrowserMenuOpen(false);
                      if (browserMenuTrigger.current) motionToolbarHost.openHistory?.(browserMenuTrigger.current);
                    }}
                  >
                    <RemixIcon name="history-line" size={14} />
                    <span>{t('Version history')}</span>
                  </Button>
                )}
                <div role="separator" />
                <div className="motion-menu-label">{t('Panels and layout')}</div>
                {motionLayoutPresets.map(([preset, label]) => (
                  <Button
                    key={preset}
                    variant="plain"
                    type="button"
                    role="menuitemradio"
                    className="om-sa-browser-menu-item"
                    disabled={motionToolbarHost.layout.disabled}
                    aria-checked={motionToolbarHost.layout.selectedPreset === preset}
                    onClick={() => {
                      setBrowserMenuOpen(false);
                      motionToolbarHost.layout.selectPreset(preset);
                    }}
                  >
                    <span>{t(label)}</span>
                    {motionToolbarHost.layout.selectedPreset === preset && <RiCheckLine size={14} />}
                  </Button>
                ))}
                {!setMotionWorkspace && <div role="separator" />}
              </>
            )}

            {!setMotionWorkspace && activeArtifact.kind === 'motion-project' && activeArtifact.projectId && (
              <Button
                variant="plain"
                type="button"
                role="menuitem"
                className="om-sa-browser-menu-item"
                onClick={() => {
                  setBrowserMenuOpen(false);
                  onOpenInMotionStudio(activeArtifact.projectId!);
                }}
              >
                <RiMovieLine size={14} />
                <span>{t('Open in Motion Studio')}</span>
              </Button>
            )}

            {openInGameStudio && (
              <Button
                variant="plain"
                type="button"
                role="menuitem"
                className="om-sa-browser-menu-item"
                onClick={() => {
                  setBrowserMenuOpen(false);
                  openInGameStudio();
                }}
              >
                <RiGamepadLine size={14} />
                <span>{t('Open in Game Studio')}</span>
              </Button>
            )}

            {isMediaArtifact(activeArtifact.kind) && activeArtifact.assetId && (
              <Button
                variant="plain"
                type="button"
                role="menuitem"
                className="om-sa-browser-menu-item"
                onClick={() => {
                  setBrowserMenuOpen(false);
                  onOpenInAssets(activeArtifact.assetId!, activeArtifact.versionId);
                }}
              >
                <RiFolderOpenLine size={14} />
                <span>{t('Open in Assets')}</span>
              </Button>
            )}

            {activeArtifact.kind === 'brand-kit' && (
              <Button
                variant="plain"
                type="button"
                role="menuitem"
                className="om-sa-browser-menu-item"
                onClick={() => {
                  setBrowserMenuOpen(false);
                  onOpenInBrandKit(activeArtifact.kitId);
                }}
              >
                <RiPaletteLine size={14} />
                <span>{t('Open in Brand Kit')}</span>
              </Button>
            )}
          </>
        )}

        {isRemoteWeb && (
          <>
            <div role="separator" />

            <div className="om-sa-browser-menu-row">
              <span className="om-sa-browser-menu-label">{t('Appearance')}</span>
              <div className="om-sa-browser-menu-seg" role="group" aria-label={t('Appearance')}>
                {(['auto', 'light', 'dark'] as BrowserColorScheme[]).map(scheme => (
                  <Button
                    key={scheme}
                    variant="plain"
                    type="button"
                    className="om-sa-browser-seg-btn"
                    data-active={webColorScheme === scheme || undefined}
                    onClick={() => void handleBrowserCommand('set-color-scheme', scheme)}
                  >
                    {scheme === 'light' && <RiSunFill size={12} />}
                    {scheme === 'dark' && <RiMoonFill size={12} />}
                    <span>{t(scheme === 'auto' ? 'Auto' : scheme === 'light' ? 'Light' : 'Dark')}</span>
                  </Button>
                ))}
              </div>
            </div>

            <div className="om-sa-browser-menu-row">
              <span className="om-sa-browser-menu-label">{t('Zoom')}</span>
              <div className="om-sa-browser-menu-zoom">
                <Button
                  variant="plain"
                  className="om-sa-browser-zoom-btn"
                  aria-label={t('Zoom out')}
                  disabled={webZoom <= 0.5}
                  onClick={() => void handleBrowserCommand('set-zoom', Number(Math.max(0.5, webZoom - 0.1).toFixed(2)))}
                >
                  <RiZoomOutLine size={13} />
                </Button>
                <span className="om-sa-browser-zoom-val">{Math.round(webZoom * 100)}%</span>
                <Button
                  variant="plain"
                  className="om-sa-browser-zoom-btn"
                  aria-label={t('Zoom in')}
                  disabled={webZoom >= 2}
                  onClick={() => void handleBrowserCommand('set-zoom', Number(Math.min(2, webZoom + 0.1).toFixed(2)))}
                >
                  <RiZoomInLine size={13} />
                </Button>
                <Button
                  variant="plain"
                  className="om-sa-browser-zoom-btn"
                  aria-label={t('Reset zoom')}
                  disabled={webZoom === 1}
                  onClick={() => void handleBrowserCommand('set-zoom', 1)}
                >
                  <RiRefreshLine size={12} />
                </Button>
              </div>
            </div>

            <div role="separator" />

            <Button
              variant="plain"
              type="button"
              role="menuitem"
              className="om-sa-browser-menu-item"
              onClick={() => {
                setBrowserMenuOpen(false);
                void handleBrowserCommand('clear-cookies', undefined, t('Cleared cookies'));
              }}
            >
              <RiDeleteBinLine size={14} />
              <span>{t('Clear cookies')}</span>
            </Button>
            <Button
              variant="plain"
              type="button"
              role="menuitem"
              className="om-sa-browser-menu-item"
              onClick={() => {
                setBrowserMenuOpen(false);
                void handleBrowserCommand('clear-cache', undefined, t('Cleared cache'));
              }}
            >
              <RiDeleteBinLine size={14} />
              <span>{t('Clear cache')}</span>
            </Button>
          </>
        )}
      </div>
    </Popover>
  ) : null;

  const activeGameStudioView =
    publishPanelOpen
      ? 'publish'
      : viewMode === 'code' && hasModeSwitch
        ? 'code'
        : viewMode === 'trailer' && hasTrailerView
          ? 'trailer'
          : 'preview';
  const gameStudioTargetIcon = showNewTab || !activeArtifact
    ? 'global-line'
    : activeArtifact.kind === 'game-project'
      ? undefined
      : artifactTabIcon(activeArtifact.kind, activeArtifact.filePath || activeArtifact.title, activeArtifact.mimeType);
  const gameStudioTargetLabel = showNewTab || !activeArtifact
    ? t('New tab')
    : activeArtifact.kind === 'web'
      ? (webTabTitles[activeArtifact.id] || artifactAddressDisplay(activeArtifact))
      : activeArtifact.kind === 'game-project'
        ? activeArtifact.title
        : artifactAddressDisplay(activeArtifact);

  const viewerNavigation = (
    <div className="om-sa-nav-btns">
      {isMotionProject && activeArtifact?.projectId && setMotionWorkspace && (
        <Tooltip label={t('Projects')}>
          <IconButton
            variant="ghost"
            className="motion-icon-button"
            aria-label={t('Projects')}
            aria-haspopup="dialog"
            icon={<RemixIcon name="side-bar-line" size={16} />}
            onClick={() => {
              const container = viewerStageRef.current;
              if (container) setMotionWorkspace({ projectId: activeArtifact.projectId!, container });
            }}
          />
        </Tooltip>
      )}
      {returnCatalog && (
        <Tooltip label={t('Back to asset catalog')}>
          <Button size="xs"
            variant="ghost"
            className="motion-icon-button"
            aria-label={t('Back to asset catalog')}
            onClick={() => onSelectTab(returnCatalog.id)}
            icon={<RiArrowLeftLine size={15} />}
          />
        </Tooltip>
      )}
      {(isRemoteWeb || showNewTab) && (
        <>
          <Tooltip label={t('Back')}>
            <Button size="xs" variant="ghost" className="motion-icon-button" aria-label={t('Back')} disabled={!isRemoteWeb || !webState?.canGoBack} onClick={handleBack} icon={<RiArrowLeftLine size={15} />} />
          </Tooltip>
          <Tooltip label={t('Forward')}>
            <Button size="xs" variant="ghost" className="motion-icon-button" aria-label={t('Forward')} disabled={!isRemoteWeb || !webState?.canGoForward} onClick={handleForward} icon={<RiArrowRightLine size={15} />} />
          </Tooltip>
        </>
      )}
      {!compactMotionTools && <Tooltip label={t('Reload')}>
        <Button size="xs"
          variant="ghost"
          className="motion-icon-button"
          aria-label={t('Reload')}
          disabled={!activeArtifact}
          onClick={handleReload}
          icon={<RiRefreshLine size={15} />}
        />
      </Tooltip>}
    </div>
  );

  const motionErrorCount = motionSnapshot?.consoleErrors.length ?? 0;
  const motionToolsNode = isMotionProject && motionErrorCount > 0 ? (
    <div className="om-sa-tool-group">
      <Tooltip label={t('Console & errors')}>
        <Button
          variant="ghost"
          type="button"
          className="motion-icon-button om-sa-console-toggle-btn"
          aria-label={t('Console & errors')}
          onClick={() => motionViewRef.current?.attachConsoleErrors(false)}
        >
          <RemixIcon name="terminal-box-fill" size={15} />
          <span className="om-sa-console-toolbar-badge">
            {motionErrorCount > 99 ? '99+' : motionErrorCount}
          </span>
        </Button>
      </Tooltip>
    </div>
  ) : null;

  return (
    <aside
      ref={viewerRef}
      className="om-sa-viewer"
      data-studio-mode={studioMode}
      aria-label={t('Artifact Viewer')}
    >
      {isGameStudio ? (
        <GameStudioTopbar
          active={active}
          activeView={activeGameStudioView}
          activeArtifact={activeArtifact}
          openTabs={openTabs}
          showNewTab={showNewTab}
          expanded={expanded}
          hasCodeView={hasModeSwitch}
          targetIcon={gameStudioTargetIcon}
          targetDisplayLabel={gameStudioTargetLabel}
          addressDraft={addressDraft}
          onAddressDraftChange={setAddressDraft}
          onResetAddressDraft={resetAddressDraft}
          onSubmitAddress={submitAddress}
          normalizeAddress={normalizeBrowserAddress}
          quickOpenItems={quickOpenItems}
          remoteSuggestions={cloudAddressGameSuggestions}
          onSearchQueryChange={setGameSwitcherSearchQuery}
          webTabTitles={webTabTitles}
          canGoBack={Boolean(webState?.canGoBack)}
          canGoForward={Boolean(webState?.canGoForward)}
          onBack={handleBack}
          onForward={handleForward}
          onReload={handleReload}
          onSelectTab={id => {
            if (publishPanelOpen && activeArtifact) gamePublishActions.close(activeArtifact.id);
            setViewMode('preview');
            onSelectTab(id);
          }}
          onCloseTab={onCloseTab}
          onNewTab={() => {
            setPendingWebUrl(null);
            if (publishPanelOpen && activeArtifact) gamePublishActions.close(activeArtifact.id);
            setViewMode('preview');
            onNewTab();
          }}
          onOpenResource={item => {
            if (publishPanelOpen && activeArtifact) gamePublishActions.close(activeArtifact.id);
            setViewMode('preview');
            onOpenResource(item);
          }}
          onSelectStudioTab={handleSelectGameStudioView}
          onToggleExpand={onToggleExpand}
          onClosePane={onClosePane}
          viewerProgressLoading={viewerProgressLoading}
          compactToolbar={compactToolbar}
          audioNode={showGameAudioControl ? (
            <GamePreviewAudioControl
              key={activeArtifact?.id}
              muted={gameAudioMuted}
              volume={gameAudioVolume}
              onToggleMute={toggleGameAudioMute}
              onChangeVolume={volume => applyGameAudioPref({ muted: volume <= 0.001, volume })}
            />
          ) : null}
          viewportNode={linkOnly ? null : viewportPopoverNode}
          annotateNode={linkOnly ? null : annotateButtonNode}
          screenshotNode={linkOnly || useGameAnnotationTools ? null : screenshotButtonNode}
          consoleNode={linkOnly ? null : consoleButtonNode}
          extraToolsNode={gameCollabNode || tuningTriggerNode || motionToolsNode ? (
            <>
              {gameCollabNode}
              {tuningTriggerNode}
              {motionToolsNode}
            </>
          ) : null}
          gameBuildStatusNode={gameBuildStatusNode}
          browserMenuNode={linkOnly || hasTrialActionRail ? null : browserMenuPopoverNode}
          remixNode={remixButtonNode}
          shareNode={sharePopoverNode}
          runtimeErrorsNode={runtimeErrorsNode}
          publishNode={publishTriggerNode}
          tabIconFor={tab => artifactTabIcon(tab.kind, tab.filePath || tab.title, tab.mimeType)}
        />
      ) : (
        <>
          <div className="om-sa-viewer-tabs-bar">
            <div className="om-sa-viewer-tabs-group">
              <div ref={tabStripRef} className="om-sa-viewer-tabs" role="tablist" aria-label={t('Viewer tabs')}>
                {openTabs.map(tab => {
                  const isActive = !showNewTab && activeArtifact?.id === tab.id;
                  const isTvTab = isTvStudioArtifact(tab);
                  const version = motionVersions.get(tab.id);
                  const tabTitle = version && version.totalVersions > 1 ? `V${version.versionNumber} · ${tab.title}` : tab.kind === 'model-catalog'
                    ? t('Game asset catalog')
                    : isTvTab
                      ? tab.title
                      : tab.kind === 'web'
                        ? (webTabTitles[tab.id] || tab.title)
                        : [tab.title, tab.animation].filter(Boolean).join(' · ');
                  return (
                    <div key={tab.id} className="om-sa-viewer-tab" data-active={isActive || undefined}>
                      <Button
                        variant="plain"
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        title={tabTitle}
                        className="om-sa-viewer-tab-btn"
                        onClick={() => onSelectTab(tab.id)}
                      >
                        <RemixIcon name={isTvTab ? 'clapperboard-line' : artifactTabIcon(tab.kind, tab.filePath || tab.title, tab.mimeType)} size={13} />
                        <span>{tabTitle}</span>
                      </Button>
                      <Button
                        variant="plain"
                        className="om-sa-viewer-tab-close"
                        aria-label={t('Close tab')}
                        onClick={() => onCloseTab(tab.id)}
                      >
                        <RiCloseLine size={12} />
                      </Button>
                    </div>
                  );
                })}
                {showNewTab && (
                  <div className="om-sa-viewer-tab" data-active>
                    <Button
                      variant="plain"
                      type="button"
                      role="tab"
                      aria-selected
                      className="om-sa-viewer-tab-btn"
                      onClick={onNewTab}
                    >
                      <RiGlobalLine size={13} />
                      <span>{t('New tab')}</span>
                    </Button>
                    <Button
                      variant="plain"
                      className="om-sa-viewer-tab-close"
                      aria-label={t('Close tab')}
                      onClick={() => {
                        const fallback = openTabs.at(-1);
                        if (fallback) onSelectTab(fallback.id);
                        else onClosePane();
                      }}
                    >
                      <RiCloseLine size={12} />
                    </Button>
                  </div>
                )}
              </div>
              <Tooltip label={t('New tab')}>
                <Button
                  variant="plain"
                  className="om-sa-new-tab-btn"
                  aria-label={t('New tab')}
                  disabled={showNewTab}
                  onClick={event => {
                    event.currentTarget.blur();
                    setPendingWebUrl(null);
                    onNewTab();
                    requestAnimationFrame(() => newTabInputRef.current?.focus());
                  }}
                >
                  <RiAddLine size={15} />
                </Button>
              </Tooltip>
              {toolbarSurpriseAction && (
                <Tooltip label={t('Surprise me', undefined, 'game')}>
                  <Button
                    variant="plain"
                    className="om-sa-new-tab-btn om-sa-surprise-tab-btn"
                    data-browser-game-surprise
                    aria-label={t('Surprise me', undefined, 'game')}
                    onClick={toolbarSurpriseAction}
                  >
                    <RiGamepadLine size={15} />
                  </Button>
                </Tooltip>
              )}
            </div>

            <div className="om-sa-viewer-win-actions">
              <Tooltip label={expandLabel}>
                <Button size="xs"
                  variant="ghost"
                  className="motion-icon-button"
                  aria-label={expandLabel}
                  onClick={onToggleExpand}
                  icon={<RemixIcon name={expanded ? 'fullscreen-exit-line' : 'fullscreen-line'} size={15} />}
                />
              </Tooltip>
              {!expanded && (
                <Tooltip label={t('Close viewer')}>
                  <IconButton
                    variant="ghost"
                    className="motion-icon-button om-sa-close-viewer"
                    aria-label={t('Close viewer')}
                    onClick={onClosePane}
                    icon={<RiCloseLine size={16} />}
                  />
                </Tooltip>
              )}
              <SessionActions viewer />
            </div>
          </div>

          {isOpenDesignCloudArtifact || (isTvCanvas && !showNewTab) ? null : isMotionProject && motionToolbarHost ? (
            <>
              {createPortal(<>{viewerNavigation}{motionToolsNode}</>, motionToolbarHost.navigationSlot)}
              {createPortal(sharePopoverNode, motionToolbarHost.shareSlot)}
              {createPortal(browserMenuPopoverNode, motionToolbarHost.menuSlot)}
            </>
          ) : <div className="om-sa-viewer-toolbar" data-design-toolbar={mergeDesignTools || undefined}>
            {mergeDesignTools && <div ref={setDesignPanelHost} className="om-sa-design-panel-slot" />}
            {viewerNavigation}
            {motionToolsNode}
            {!isMotionProject && !mergeDesignTools && !isTvCanvas && (
              <div className="om-sa-address-wrap">
                <form
                  className="om-sa-address-form"
                  onSubmit={event => {
                    event.preventDefault();
                    submitAddress(addressDraft);
                  }}
                >
                  <RemixIcon name={activeArtifact ? artifactTabIcon(activeArtifact.kind) : 'search-line'} size={14} />
                  <Input
                    ref={addressInputRef}
                    className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
                    inputClassName="px-0"
                    value={addressDraft}
                    placeholder={t('Search web, artifacts, or enter a URL')}
                    aria-label={t('Artifact address bar')}
                    onFocus={event => {
                      setAddressEditing(true);
                      event.currentTarget.select();
                    }}
                    onBlur={() => setAddressEditing(false)}
                    onChange={event => setAddressDraft(event.target.value)}
                  />
                </form>

                {addressEditing
                  && addressDraft.trim()
                  && !(activeArtifact && activeArtifact.kind !== 'web' && addressDraft.trim() === (catalogAddress || artifactAddressDisplay(activeArtifact)))
                  && !INTERNAL_ARTIFACT_ADDRESS.test(addressDraft.trim())
                  && (() => {
                  const trimmed = addressDraft.trim();
                  const normalized = normalizeBrowserAddress(trimmed);
                  const q = trimmed.toLowerCase();
                  const localMatches = quickOpenItems.filter(item =>
                    `${item.title} ${searchableSubtitle(item)}`.toLowerCase().includes(q),
                  );
                  const matchedResources = (() => {
                    if (!cloudAddressGameSuggestions.length) return localMatches.slice(0, 3);
                    const merged: SuperAgentResourceAttachment[] = [];
                    const seen = new Set<string>();
                    const pushUnique = (item: SuperAgentResourceAttachment) => {
                      const key = `${item.kind}:${item.id}`;
                      if (seen.has(key)) return;
                      seen.add(key);
                      merged.push(item);
                    };
                    for (const item of cloudAddressGameSuggestions.filter(entry => entry.tags?.includes('mine'))) pushUnique(item);
                    for (const item of localMatches) pushUnique(item);
                    for (const item of cloudAddressGameSuggestions.filter(entry => !entry.tags?.includes('mine'))) pushUnique(item);
                    return merged.slice(0, 5);
                  })();
                  return (
                    <div className="om-sa-address-suggest" role="listbox" aria-label={t('Suggestions')}>
                      {normalized ? (
                        <Button
                          variant="plain"
                          type="button"
                          className="om-sa-suggest-row"
                          onMouseDown={e => e.preventDefault()}
                          onClick={() => {
                            setAddressEditing(false);
                            addressInputRef.current?.blur();
                            navigateWeb(normalized);
                          }}
                        >
                          <RiGlobalLine size={15} />
                          <span className="om-sa-suggest-query">{normalized}</span>
                          <small>{t('Open URL')}</small>
                        </Button>
                      ) : (
                        <Button
                          variant="plain"
                          type="button"
                          className="om-sa-suggest-row"
                          onMouseDown={e => e.preventDefault()}
                          onClick={() => {
                            setAddressEditing(false);
                            addressInputRef.current?.blur();
                            navigateWeb(searchWebUrl(trimmed));
                          }}
                        >
                          <RiSearchLine size={15} />
                          <span className="om-sa-suggest-query">{trimmed}</span>
                          <small>{t('Search the web')}</small>
                        </Button>
                      )}
                      {matchedResources.map(item => (
                        <Button
                          key={`suggest:${item.kind}:${item.id}`}
                          variant="plain"
                          type="button"
                          className="om-sa-suggest-row"
                          onMouseDown={e => e.preventDefault()}
                          onClick={() => {
                            setAddressEditing(false);
                            addressInputRef.current?.blur();
                            onOpenResource(item);
                          }}
                        >
                          <RemixIcon name={resourceIcon(item)} size={15} />
                          <span className="om-sa-suggest-query">{item.title}</span>
                          <small>{displaySubtitle(item) || item.kind}</small>
                        </Button>
                      ))}
                    </div>
                  );
                })()}
              </div>
            )}

            <div className="om-sa-context-actions">
              {hasModeSwitch && (
                <Popover
                  open={viewModeMenuOpen}
                  onOpenChange={setViewModeMenuOpen}
                  side="bottom"
                  align="end"
                  initialFocus={false}
                  aria-label={t('View mode')}
                  tooltip={`${t('View mode')}: ${activeViewModeOption.label}`}
                  className="om-sa-view-mode-popover"
                  trigger={
                    <Button
                      variant="plain"
                      type="button"
                      className="om-sa-device-trigger om-sa-view-mode-trigger"
                      data-active={viewModeMenuOpen || undefined}
                      data-constrained={viewMode !== 'preview' || undefined}
                      aria-label={`${t('View mode')}: ${activeViewModeOption.label}`}
                      aria-expanded={viewModeMenuOpen}
                    >
                      <RemixIcon name={activeViewModeOption.icon} size={15} />
                      <RiArrowDownSLine size={13} className="om-sa-device-caret" />
                    </Button>
                  }
                >
                  <div className="om-sa-device-menu" role="menu" aria-label={t('View mode')}>
                    {viewModeOptions.map(opt => {
                      const isActive = viewMode === opt.id;
                      return (
                        <Button
                          key={opt.id}
                          variant="plain"
                          type="button"
                          role="menuitemradio"
                          aria-checked={isActive}
                          className="om-sa-device-menu-item"
                          data-active={isActive || undefined}
                          onClick={() => {
                            setViewMode(opt.id);
                            setViewModeMenuOpen(false);
                          }}
                        >
                          <RemixIcon name={opt.icon} size={14} />
                          <span className="om-sa-device-menu-label">{opt.label}</span>
                          <span className="om-sa-device-menu-check" aria-hidden="true">
                            {isActive && <RiCheckLine size={14} />}
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                </Popover>
              )}

              {hasModeSwitch && supportsAnnotate && (
                <span className="om-sa-toolbar-divider" aria-hidden="true" />
              )}

              {showViewportMenu && (
                <div className="om-sa-tool-group">
                  {!mergeDesignTools && annotateButtonNode}
                  {viewportPopoverNode}
                  {!compactToolbar && screenshotButtonNode}
                  {consoleButtonNode}
                </div>
              )}

              {mergeDesignTools && <div ref={setDesignToolsHost} className="om-sa-design-tools-slot" />}

              {remixButtonNode && (
                <>
                  {(hasModeSwitch || showViewportMenu) && (
                    <span className="om-sa-toolbar-divider" aria-hidden="true" />
                  )}
                  {remixButtonNode}
                </>
              )}

              {gameBuildStatusNode}
              {gameCollabNode}
              {tuningTriggerNode}

              {sharePopoverNode && (hasModeSwitch || showViewportMenu || Boolean(remixButtonNode)) && (
                <span className="om-sa-toolbar-divider" aria-hidden="true" />
              )}

              {sharePopoverNode}
              {publishTriggerNode}
              {browserMenuPopoverNode}
            </div>
            {viewerProgressLoading && <div className="om-sa-viewer-progress" role="progressbar" aria-label={t('Loading…')} />}
          </div>}
        </>
      )}

      <div
        ref={isGameStudio && active ? sourceUpdateAnchor : viewerStageRef}
        className="om-sa-viewer-stage"
        data-console={consoleOpen && supportsAnnotate ? 'true' : undefined}
        data-publish-open={publishPanelOpen || undefined}
        data-publish-studio={isGameStudio && publishPanelOpen ? 'true' : undefined}
        data-tuning-open={tuningDrawerOpen || undefined}
      >
        <div className="om-sa-viewer-stage-body">
          {pendingWebUrl && (showNewTab || !activeArtifact) ? (
          <div className="om-sa-web-skeleton om-sa-web-skeleton-enter" role="status" aria-label={t('Loading…')}>
            <div className="om-sa-web-skeleton-head">
              <Skeleton style={{ width: 120, height: 18 }} />
              <Skeleton style={{ width: '42%', height: 28, borderRadius: 999 }} />
            </div>
            <Skeleton style={{ width: '100%', height: 180, borderRadius: 12 }} />
            <div className="om-sa-web-skeleton-grid">
              <Skeleton style={{ width: '100%', height: 96, borderRadius: 10 }} />
              <Skeleton style={{ width: '100%', height: 96, borderRadius: 10 }} />
            </div>
            <div className="om-sa-web-skeleton-lines">
              <Skeleton style={{ width: '68%', height: 14 }} />
              <Skeleton style={{ width: '88%', height: 14 }} />
              <Skeleton style={{ width: '54%', height: 14 }} />
            </div>
          </div>
        ) : showNewTab || !activeArtifact ? (
          <div className="om-sa-newtab">
            <div className="om-sa-newtab-hero">
              <form
                className="om-sa-newtab-search"
                onSubmit={event => {
                  event.preventDefault();
                  if (inlineCatalog) return;
                  const trimmed = newTabQuery.trim();
                  if (!trimmed) return;
                  const normalized = normalizeBrowserAddress(trimmed);
                  setNewTabQuery('');
                  navigateWeb(normalized ?? searchWebUrl(trimmed));
                }}
              >
                <RiSearchLine size={16} />
                <Input
                  ref={newTabInputRef}
                  className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
                  inputClassName="px-0"
                  value={newTabQuery}
                  onChange={event => setNewTabQuery(event.target.value)}
                  maxLength={inlineCatalog ? 200 : undefined}
                  placeholder={t(inlineCatalog ? 'Search assets' : 'Search web, artifacts, or enter a URL')}
                  aria-label={t(inlineCatalog ? 'Search assets' : 'Search web, artifacts, or enter a URL')}
                />
                {inlineCatalog && newTabQuery && <IconButton type="button" variant="ghost" size="sm" aria-label={t('Clear search')}
                  icon={<RemixIcon name="close-line" size={14} />} onClick={() => { setNewTabQuery(''); newTabInputRef.current?.focus(); }} />}
              </form>

              {!inlineCatalog && newTabQuery.trim() && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-newtab-web-cta"
                  onClick={() => {
                    const trimmed = newTabQuery.trim();
                    const normalized = normalizeBrowserAddress(trimmed);
                    setNewTabQuery('');
                    navigateWeb(normalized ?? searchWebUrl(trimmed));
                  }}
                >
                  {normalizeBrowserAddress(newTabQuery) ? <RiGlobalLine size={15} /> : <RiSearchLine size={15} />}
                  <span>{normalizeBrowserAddress(newTabQuery) ?? newTabQuery.trim()}</span>
                  <small>{t(normalizeBrowserAddress(newTabQuery) ? 'Open URL' : 'Search the web')}</small>
                </Button>
              )}

              <div className="om-sa-newtab-shortcuts" role="group" aria-label={t('Artifact types')}>
                {NEW_TAB_SHORTCUTS.map(item => {
                  if (item.id === 'model-catalog' && !onModelCatalogAction) return null;
                  const isSelected = newTabFilter === item.id;
                  return (
                    <Button
                      key={item.id}
                      variant="plain"
                      type="button"
                      className="om-sa-shortcut-item"
                      aria-pressed={isSelected}
                      data-active={isSelected || undefined}
                      onClick={() => {
                        if (item.id === 'model-catalog' && catalogGuest) {
                          openEntitlementModal({ mode: 'guest', hookId: 'assets_empty', preferPopup: true });
                          return;
                        }
                        setNewTabFilter(item.id);
                        if (item.id === 'browser') {
                          (addressInputRef.current ?? newTabInputRef.current)?.focus();
                        }
                      }}
                    >
                      <span className="om-sa-shortcut-icon" data-tone={item.tone}>
                        <RemixIcon name={item.icon} size={18} />
                      </span>
                      <span className="om-sa-shortcut-label">{t(item.label)}</span>
                    </Button>
                  );
                })}
              </div>

              {gameFeed && !inlineCatalog && !newTabQuery.trim() && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-newtab-surprise-card"
                  data-newtab-game-surprise
                  onClick={() => gameFeed.onSurpriseMe()}
                >
                  <span className="om-sa-newtab-surprise-icon">
                    <RiGamepadFill size={18} />
                  </span>
                  <span className="om-sa-newtab-surprise-copy">
                    <strong>{t('Surprise me', undefined, 'game')}</strong>
                    <small>{t('Jump straight into a random game from {count} titles', { count: Math.max(1, gameFeed.totalPoolCount) })}</small>
                  </span>
                  <RiArrowRightUpLine size={16} />
                </Button>
              )}
            </div>

            {inlineCatalog && (
              <ModelCatalogView inline reloadKey={reloadKey} conversationId={chatId ?? undefined}
                onAskAgent={onAskAgent} query={normalizedNewTabQuery} dimension={newTabDimension}
                onQuery={setNewTabQuery} onDimension={dimension => { setNewTabDimension(dimension); setNewTabQuery(''); }}
                acquire={id => inlineCatalog({ id })} notify={onNotify} />
            )}

            {!inlineCatalog && filteredArtifacts.length > 0 && (
              <section className="om-sa-newtab-section">
                <span className="om-eyebrow">{t('Session artifacts')}</span>
                <div className="om-sa-newtab-grid">
                  {filteredArtifacts.map(item => (
                    <Button
                      key={item.id}
                      variant="plain"
                      type="button"
                      className="om-sa-newtab-card"
                      onClick={() => onOpenArtifact(item.id)}
                    >
                      <RemixIcon name={artifactTabIcon(item.kind, item.filePath || item.title, item.mimeType)} size={16} />
                      <span>
                        <strong>{item.title}</strong>
                        <small>{displaySubtitle(item) || fallbackArtifactSubtitle(item)}</small>
                      </span>
                    </Button>
                  ))}
                </div>
              </section>
            )}

            {!inlineCatalog && filteredQuickOpen.length > 0 && (
              <section className="om-sa-newtab-section">
                <span className="om-eyebrow">{t('Workspace quick-open')}</span>
                <div className="om-sa-newtab-grid">
                  {filteredQuickOpen.map(item => (
                    <Button
                      key={`${item.kind}:${item.id}`}
                      variant="plain"
                      type="button"
                      className="om-sa-newtab-card"
                      onClick={() => onOpenResource(item)}
                    >
                      <RemixIcon name={resourceIcon(item)} size={16} />
                      <span>
                        <strong>{item.title}</strong>
                        <small>{displaySubtitle(item) || item.kind}</small>
                      </span>
                    </Button>
                  ))}
                </div>
              </section>
            )}

            {currentCloudGameSearch?.failed && (
              <section className="om-sa-newtab-section">
                <Button size="sm"
                  type="button"
                  variant="ghost"
                  className="om-button"
                  onClick={() => {
                    setCloudGameSearch(null);
                    setCloudGameSearchAttempt(value => value + 1);
                  }}
                >
                  {t('Retry loading games')}
                </Button>
              </section>
            )}

            {!inlineCatalog && !filteredArtifacts.length && !filteredQuickOpen.length && !currentCloudGameSearch?.failed && (
              <p className="om-sa-newtab-hint">
                {t(newTabFilter === 'browser'
                  ? 'Type a URL above, or let Coding mode start a local dev server — it will open here automatically.'
                  : 'Preview generated HTML games, websites, Motion films, videos, images, Brand Kits, or enter any https:// URL above.')}
              </p>
            )}
          </div>
        ) : !active && !(retainMotionEditor && cloudMotion) ? (
          <div className="om-sa-viewer-loading" aria-hidden="true">
            <Skeleton style={{ width: '48%', height: 24 }} />
            <Skeleton style={{ width: '100%', height: 220 }} />
          </div>
        ) : activeArtifact.kind === 'model-catalog' && onModelCatalogAction ? (
          <ModelCatalogView key={catalogKey} reloadKey={reloadKey} conversationId={chatId ?? undefined}
            onAskAgent={onAskAgent}
            query={currentCatalog.query} dimension={currentCatalog.dimension}
            onQuery={query => setCatalogSearch({ key: catalogKey, query, dimension: currentCatalog.dimension })}
            onDimension={dimension => setCatalogSearch({ key: catalogKey, dimension, query: '' })}
            acquire={id => onModelCatalogAction({ id })} notify={onNotify} />
        ) : activeArtifact.kind === 'design-project' && activeArtifact.projectId ? (
          <Suspense
            fallback={
              <div className="om-sa-viewer-loading" role="status" aria-label={t('Loading…')}>
                <OpenDesignLoadingMark height={24} />
              </div>
            }
          >
            {opendesignCloudEnabled ? (
              <EmbeddedOpenDesignStudioSurface
                key={activeArtifact.projectId}
                embedded
                scene="projects"
                projectId={activeArtifact.projectId}
                externalRevision={`${activeArtifact.revision ?? ''}:${activeArtifact.presentedAt ?? activeArtifact.updatedAt ?? ''}`}
                externalReloadKey={reloadKey}
                onNavigateDesign={handleEmbeddedDesignNavigate}
                onAttachAnnotations={onAttachBrowserAnnotation ? handleEmbeddedDesignAttach : undefined}
                onAttachScreenshot={onAttachBrowserAnnotation ? handleEmbeddedDesignScreenshot : undefined}
                onActiveProjectAccessChange={onActiveDesignProjectAccessChange}
                onToggleFullscreen={handleEmbeddedDesignFullscreen}
              />
            ) : (
              <EmbeddedDesignProjectEditor
                key={activeArtifact.projectId}
                projectId={activeArtifact.projectId}
                onBack={onClosePane}
                embedded
                toolbar={mergeDesignTools ? { panel: designPanelHost, actions: designToolsHost, compact: compactDesignTools } : undefined}
                chatId={chatId}
                artifactId={activeArtifact.id}
                externalRevision={`${activeArtifact.revision ?? ''}:${activeArtifact.presentedAt ?? ''}`}
                externalReloadKey={reloadKey}
                requestedFile={requestedCodeFile?.artifactId === activeArtifact.id ? { path: requestedCodeFile.path, seq: requestedCodeFile.seq } : null}
                controlledViewMode={viewMode === 'code' ? 'code' : 'preview'}
                onViewModeChange={next => setViewMode(next)}
                controlledViewport={viewport}
                onViewportChange={setViewport}
                externalAnnotateActive={annotateActive}
                externalAnnotTool={annotTool === 'erase' ? 'select' : annotTool}
                onAnnotateStateChange={(nextActive, nextTool) => {
                  setAnnotateActive(nextActive);
                  setAnnotTool(nextTool);
                }}
                captureRef={previewCaptureRef}
                onConsoleEntry={pushActivePreviewConsoleEntry}
                onAttachToChat={onAttachBrowserAnnotation
                  ? (attachment, sendImmediately) => onAttachBrowserAnnotation(attachment, sendImmediately, chatId)
                  : undefined}
                onAttachFile={filePath => {
                  const base = filePath.split('/').pop() || filePath;
                  onAttachBrowserAnnotation?.({
                    id: `design-file:${activeArtifact.projectId}:${filePath}`,
                    kind: 'file',
                    title: base,
                    subtitle: `${activeArtifact.title} · ${filePath}`,
                    filePath,
                    artifactId: activeArtifact.id,
                  }, false, chatId);
                }}
                onNotify={onNotify}
              />
            )}
          </Suspense>
        ) : activeArtifact.kind === 'design-project' && activeArtifact.url ? (
          <StaticDesignTemplatePreviewFrame id={activeArtifact.id} reloadKey={reloadKey} title={activeArtifact.title} url={activeArtifact.url} viewport={viewport} />
        ) : activeArtifact.kind === 'design-project' ? (
          <div className="om-empty om-sa-viewer-empty">
            <RiLayoutLine size={24} />
            <p>{t('Design project is initializing…')}</p>
          </div>
        ) : activeArtifact.kind === 'motion-project' && activeArtifact.projectId ? (
          <MotionProjectArtifactView
            key={activeArtifact.projectId}
            ref={motionViewRef}
            artifact={activeArtifact}
            chatId={chatId}
            reloadKey={reloadKey}
            generating={Boolean(chatRunning)}
            collapseProjectListOnOpen={collapseMotionProjectListOnOpen}
            requestedFile={requestedCodeFile?.artifactId === activeArtifact.id ? { path: requestedCodeFile.path, seq: requestedCodeFile.seq } : null}
            onToolbarHostChange={isGameStudio ? undefined : setMotionToolbarHost}
            onSnapshotChange={setMotionSnapshot}
            onAttachAnnotation={onAttachBrowserAnnotation
              ? (attachment, sendImmediately) => onAttachBrowserAnnotation(attachment, sendImmediately, chatId)
              : undefined}
            onNotify={onNotify}
          />
        ) : activeArtifact.kind === 'motion-export' && motionExportPlayUrl ? (
          <div className="om-sa-media-stage" data-kind="video">
            <ManagedMediaElement
              key={activeArtifact.id}
              kind="video"
              src={motionExportPlayUrl}
              onError={() => onMotionExportPlaybackState?.(activeArtifact.id, true)}
              onCanPlay={() => onMotionExportPlaybackState?.(activeArtifact.id, false)}
            />
          </div>
        ) : activeArtifact.kind === 'asset-3d' && resolvedMediaUrl ? (
          <ModelAssetPreview
            src={resolvedMediaUrl}
            title={activeArtifact.title}
            animation={activeArtifact.animation}
            active={active}
          />
        ) : activeArtifact.kind === 'asset-image' && resolvedMediaUrl ? (
          <ImageArtifactView
            url={resolvedMediaUrl}
            fallbackUrl={
              activeArtifact.assetId && activeArtifact.versionId
                ? assetMediaUrl(activeArtifact.assetId, activeArtifact.versionId)
                : undefined
            }
            title={activeArtifact.title}
            pending={isUncommittedMidTurnPilotMedia(activeArtifact, Boolean(chatRunning))}
            chatRunning={Boolean(chatRunning)}
          />
        ) : activeArtifact.kind === 'asset-video' && resolvedMediaUrl ? (
          <div className="om-sa-media-stage" data-kind="video">
            <ManagedMediaElement kind="video" src={resolvedMediaUrl} />
          </div>
        ) : activeArtifact.kind === 'asset-audio' && resolvedMediaUrl ? (
          <div className="om-sa-media-stage" data-kind="audio">
            <span className="om-creation-icon" data-tone="audio">
              <RiMusic2Line size={26} />
            </span>
            <strong>{activeArtifact.title}</strong>
            <ManagedMediaElement kind="audio" src={resolvedMediaUrl} />
          </div>
        ) : activeArtifact.kind === 'brand-kit' ? (
          <BrandKitArtifactView artifact={activeArtifact} reloadKey={reloadKey} />
        ) : activeArtifact.kind === 'workspace-file' ? (
          <WorkspaceFileArtifactView
            artifact={activeArtifact}
            chatId={chatId}
            workingDir={workingDir}
            tvProjectId={primaryTvCandidate?.projectId}
            tvWorkspaceId={primaryTvCandidate?.workspaceId}
            reloadKey={reloadKey}
            onNotify={onNotify}
            onOpenWebUrl={onOpenWebUrl}
            onOpenFilePath={onOpenFilePath}
          />
        ) : activeArtifact.kind === 'game-project' && (activeArtifact.projectId || activeArtifact.url) ? (
          <GameRemixHost
            artifact={activeArtifact}
            isTrial={isGameTrial}
            previewing={isGameTrial || viewMode === 'preview'}
            annotating={supportsAnnotate && annotateActive}
            gameMeta={gameSnapshot}
            onNotify={onNotify}
            templateGame={isGameTrial ? trialCard ?? undefined : undefined}
            templateCatalog={bundledGames}
            orientation={gameMeta?.orientation ?? bundledMatch?.orientation}
            canRemix={Boolean(toolbarGameAction)}
            reloadKey={reloadKey}
            feedRail={hasTrialActionRail}
            audio={{ muted: gameAudioMuted, volume: gameAudioVolume }}
            onMakeMine={toolbarGameAction ? (overrides, firstPrompt) => toolbarGameAction(activeArtifact, overrides, firstPrompt) : undefined}
            onSendPrompt={onSendGamePrompt ? prompt => onSendGamePrompt(activeArtifact, prompt) : undefined}
            onShare={() => openGameShareFromRemix(viewerRef.current?.querySelector<HTMLButtonElement>('.om-sa-share-trigger'))}
            onSignIn={() => void startDirectAccountSignIn('game_remix_signin', onOpenAccountSettings)}
            onOpenCardSettings={onOpenActionCardSettings}
          >
          <GameProjectArtifactView
            artifact={activeArtifact}
            deliveryCard={deliveryCard}
            bundledMatch={bundledMatch}
            communityMatch={communityMatch}
            isTrial={isGameTrial}
            chatId={chatId}
            chatRunning={chatRunning}
            mode={isGameTrial ? 'preview' : viewMode}
            viewport={viewport}
            feedViewportOverride={manualViewport?.artifactId === activeArtifact.id ? manualViewport.preset : undefined}
            reloadKey={reloadKey}
            requestedCodeFile={requestedCodeFile?.artifactId === activeArtifact.id ? requestedCodeFile : null}
            annotateActive={supportsAnnotate && annotateActive}
            annotTool={annotTool}
            onToolChange={setAnnotTool}
            screenshotAction={useGameAnnotationTools ? screenshotButtonNode : undefined}
            showAnnotationCloseButton={!useGameAnnotationTools}
            onConsoleEntry={pushActivePreviewConsoleEntry}
            captureRef={previewCaptureRef}
            onSubmitAnnotation={handleSubmitBrowserAnnotation}
            onCloseAnnotate={() => setAnnotateActive(false)}
            onNotify={onNotify}
            gameMeta={gameSnapshot}
            previewBuild={previewBuild}
            onGameMeta={meta => setGameMetaEntry(previous => ({
              artifactId: activeArtifact.id,
              requestedPublication,
              ...meta,
              game: meta.game ?? (previous?.artifactId === activeArtifact.id && previous.requestedPublication === requestedPublication ? previous.game : undefined),
            }))}
            onBuildUpdateState={handleGameBuildUpdateState}
            onBackgroundLoadingChange={setGameFrameBackgroundLoading}
            gameFeed={gameFeed}
            trialActionRail={trialActionRail}
            buildStartedAt={buildStartedAt}
            onPlayWhileBuilding={onPlayWhileBuilding}
            canRemixFeed={Boolean(toolbarGameAction)}
            onReloadPreview={handleReload}
            onFeedRemix={toolbarGameAction ? () => toolbarGameAction(activeArtifact) : undefined}
            feedShareControl={hasTrialActionRail ? sharePopoverCore : undefined}
            onFeedShare={!sharePopoverCore && externalHref && (!cloud || /^https?:\/\//i.test(externalHref)) ? () => {
              const targetUrl = new URL(externalHref, location.href).href;
              void navigator.clipboard?.writeText(targetUrl).then(() => {
                onNotify?.(t('Copied to clipboard'), 'info');
              }).catch(() => {});
            } : undefined}
            onFeedOpenExternal={hasTrialActionRail && externalHref
              ? () => window.open(externalHref, '_blank', 'noopener,noreferrer')
              : undefined}
            onFeedOpenInGameStudio={openInGameStudio}
            onFeedSignIn={onOpenAccountSettings}
            audioMuted={gameAudioMuted}
            audioVolume={gameAudioVolume}
            onChangeAudioPref={applyGameAudioPref}
          />
          </GameRemixHost>
        ) : activeArtifact.kind === 'web' && activeArtifact.url && isTvCanvas ? (
          <TvCanvasArtifactView
            active={active}
            url={activeArtifact.url}
            title={activeArtifact.title}
            reloadKey={reloadKey}
            artifact={activeArtifact}
            onAttachTvContext={onAttachBrowserAnnotation
              ? attachment => onAttachBrowserAnnotation(attachment, false, chatId)
              : undefined}
            onFocusComposer={onFocusComposer}
            pendingFocus={pendingTvFocus}
            onConsumePendingFocus={onConsumePendingTvFocus}
          />
        ) : activeArtifact.kind === 'web' && activeArtifact.url ? (
          (() => {
            const activeWebChatId = localPreviewArtifactIds?.has(activeArtifact.id) ? null : chatId;
            const activeWebSessionId = activeWebChatId || effectivePreviewBrowserSessionId;
            return (
          <div className="om-sa-web-stage">
            <div className="om-sa-web-stage-main" data-framed={Boolean(fixedViewport) || undefined}>
              <div
                className="om-sa-web-viewport-frame"
                style={fixedViewport
                  ? { width: fixedViewport.width, height: fixedViewport.height, maxWidth: '100%', maxHeight: '100%' }
                  : undefined}
              >
                <Suspense
                  fallback={
                    <div className="om-sa-viewer-loading">
                      <Skeleton style={{ width: '48%', height: 24 }} />
                      <Skeleton style={{ width: '100%', height: 240 }} />
                    </div>
                  }
                >
                  <WebBrowser
                    key={activeArtifact.id}
                    ref={webRef}
                    sessionId={activeWebSessionId}
                    tabId={safeBrowserTabId(activeArtifact.id)}
                    endpoint={superAgentBrowserEndpoint(activeWebChatId, safeBrowserTabId(activeArtifact.id), effectivePreviewBrowserSessionId)}
                    url={activeArtifact.url}
                    interactive={!annotateActive}
                    fixedViewport={fixedViewport}
                    onState={handleWebState}
                    onConsoleSnapshot={entries =>
                      setConsoleEntriesByArtifact(prev => ({ ...prev, [activeArtifact.id]: { ...EMPTY_PREVIEW_CONSOLE, entries } }))
                    }
                    onConsoleEntry={pushActivePreviewConsoleEntry}
                  />
                </Suspense>
              </div>
              {annotateActive && (
                <BrowserAnnotationOverlay
                  mode="web"
                  pageUrl={webState?.url || activeArtifact.url}
                  pageTitle={webState?.title || activeArtifact.title}
                  artifactId={activeArtifact.id}
                  artifactKind={activeArtifact.kind}
                  canSelectElement
                  inspectAt={async (vx, vy) => (webRef.current ? webRef.current.inspectAt(vx, vy) : null)}
                  onToolChange={setAnnotTool}
                  getContentBounds={getWebContentBounds}
                  captureBaseScreenshot={captureWebBaseScreenshot}
                  onSubmitAnnotation={handleSubmitBrowserAnnotation}
                  onClose={() => setAnnotateActive(false)}
                />
              )}
            </div>
          </div>
            );
          })()
        ) : (
          <div className="om-empty om-sa-viewer-empty">
            <RiGlobalLine size={24} />
            <p>{t('Start or open a conversation to browse live web pages here.')}</p>
          </div>
        )}
        </div>
        {tuningDrawerOpen && activeGameProjectId && (
          <GameTuningDrawer
            gameId={activeGameProjectId}
            onClose={() => gameTuningActions.setDrawerOpen(activeGameProjectId, false)}
            onNotify={onNotify}
          />
        )}
        {publishPanelOpen && publishGameId && activeArtifact && (
          <GamePublishPanel
            artifactId={activeArtifact.id}
            coverUrl={gameMeta?.coverUrl}
            presentation={isGameStudio ? 'studio' : 'drawer'}
            shareStatus={shareStatusEntry?.artifactId === activeArtifact.id ? shareStatusEntry.status : null}
            onShareStatusChange={next => setShareStatusEntry({ artifactId: activeArtifact.id, status: next })}
            onOpenShare={canCloudShare ? () => setLocalShareAutoOpenArtifactId(activeArtifact.id) : undefined}
            onNotify={onNotify}
          />
        )}
        {consoleOpen && supportsAnnotate && !publishPanelOpen && !tuningDrawerOpen && (
          <PreviewConsoleDrawer
            entries={consoleEntries}
            errorEntries={consoleErrorEntries}
            errorCount={previewErrorCount}
            filter={consoleFilter}
            onChangeFilter={setConsoleFilter}
            onAttachErrors={() => handleAttachConsoleErrors(false)}
            onFixWithAgent={isMultiplayerGame ? undefined : () => handleAttachConsoleErrors(true)}
            onClear={handleClearConsole}
            onClose={() => setConsoleOpen(false)}
          />
        )}
      </div>
    </aside>
  );
}
