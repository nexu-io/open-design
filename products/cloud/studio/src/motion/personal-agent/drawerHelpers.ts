import type {
  ManagedSessionSummary,
  PersonalAgentActivityItem,
  PersonalAgentStateSnapshot,
} from '../../../../shared/personal-agent';

export type DrawerTab = 'activity' | 'files' | 'memory' | 'schedules' | 'customize';

export type DrawerActivityMenuPayload = {
  chatId: string;
  title: string;
  session?: ManagedSessionSummary;
  isFocused: boolean;
};

export type DrawerFileIcon =
  | 'image-line'
  | 'palette-line'
  | 'clapperboard-line'
  | 'file-video-line'
  | 'music-2-line'
  | 'slideshow-line'
  | 'gamepad-line'
  | 'code-s-slash-line'
  | 'file-text-line'
  | 'external-link-line';

export type DrawerFileTone =
  | 'image'
  | 'design'
  | 'video'
  | 'audio'
  | 'slides'
  | 'game'
  | 'code'
  | 'doc'
  | 'link';

export type DrawerFileItem = {
  key: string;
  title: string;
  url: string;
  downloadUrl?: string;
  internalPath?: string;
  sessionId?: string;
  sessionTitle?: string;
  icon: DrawerFileIcon;
  tone: DrawerFileTone;
};

function classifyArtifactVisual(
  art: { kind: string; title?: string; mimeType?: string; url?: string; downloadUrl?: string },
  internalPath?: string,
): { icon: DrawerFileIcon; tone: DrawerFileTone } {
  const haystack = `${art.kind} ${art.title ?? ''} ${art.mimeType ?? ''} ${art.url ?? ''} ${art.downloadUrl ?? ''}`;
  if (
    art.kind === 'asset-image'
    || art.mimeType?.startsWith('image/')
    || /\.(png|jpe?g|webp|gif|svg|avif)(?:$|[?#])/i.test(art.url ?? art.downloadUrl ?? art.title ?? '')
  ) {
    return { icon: 'image-line', tone: 'image' };
  }
  if (art.kind === 'presentation-deck' || /(ppt|pptx|presentation|slide|deck)/i.test(haystack)) {
    return { icon: 'slideshow-line', tone: 'slides' };
  }
  if (art.kind === 'design-project' || internalPath?.startsWith('/design/projects/')) {
    return { icon: 'palette-line', tone: 'design' };
  }
  if (art.kind === 'motion-project' || internalPath?.startsWith('/editor/')) {
    return { icon: 'clapperboard-line', tone: 'video' };
  }
  if (
    art.kind === 'asset-video'
    || art.kind === 'motion-export'
    || art.mimeType?.startsWith('video/')
    || /\.(mp4|webm|mov)(?:$|[?#])/i.test(art.url ?? art.downloadUrl ?? art.title ?? '')
  ) {
    return { icon: 'file-video-line', tone: 'video' };
  }
  if (
    art.kind === 'asset-audio'
    || art.mimeType?.startsWith('audio/')
    || /\.(mp3|wav|ogg|m4a|flac)(?:$|[?#])/i.test(art.url ?? art.downloadUrl ?? art.title ?? '')
  ) {
    return { icon: 'music-2-line', tone: 'audio' };
  }
  if (art.kind === 'game-project' || internalPath?.startsWith('/studios/game')) {
    return { icon: 'gamepad-line', tone: 'game' };
  }
  if (/\.(html?|css|jsx?|tsx?|json)(?:$|[?#])/i.test(haystack) || /\b(html|code|web)\b/i.test(haystack)) {
    return { icon: 'code-s-slash-line', tone: 'code' };
  }
  return { icon: 'file-text-line', tone: 'doc' };
}

function classifyLinkVisual(link: { label: string; url: string; internalPath?: string }): { icon: DrawerFileIcon; tone: DrawerFileTone } {
  const target = `${link.internalPath ?? ''} ${link.url}`;
  const label = link.label ?? '';
  if (/\/studios\/game/i.test(target) || /\bplay\b/i.test(label)) {
    return { icon: 'gamepad-line', tone: 'game' };
  }
  if (/\/(?:design\/projects|design-preview|share\/design)\//i.test(target) || /design|poster|海报/i.test(label)) {
    return { icon: 'palette-line', tone: 'design' };
  }
  if (/\/(?:editor|share\/motion)\//i.test(target) || /video|mp4|webm|mov|视频/i.test(`${label} ${target}`)) {
    return { icon: 'file-video-line', tone: 'video' };
  }
  if (/audio|mp3|wav|music|音频|配乐/i.test(`${label} ${target}`)) {
    return { icon: 'music-2-line', tone: 'audio' };
  }
  if (/ppt|pptx|slide|deck|演示/i.test(`${label} ${target}`)) {
    return { icon: 'slideshow-line', tone: 'slides' };
  }
  if (
    /\.(png|jpe?g|webp|gif|svg|avif)(?:$|[?#])/i.test(`${label} ${target}`)
    || /\/(?:motion-api|cloud-api|api)\/assets\//i.test(target)
    || /download.*(?:image|png|jpg|webp|图|猫|海报)/i.test(label)
  ) {
    return { icon: 'image-line', tone: 'image' };
  }
  return { icon: 'external-link-line', tone: 'link' };
}

function normalizeFileDedupKey(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  const withoutOrigin = trimmed.replace(/^https?:\/\/[^/]+/i, '');
  const gameMatch = /^\/studios\/game\?(?:.*&)?game=([^&#]+)/i.exec(withoutOrigin);
  if (gameMatch) return `game-project:${decodeURIComponent(gameMatch[1]!)}`;
  const pathOnly = withoutOrigin.split(/[?#]/, 1)[0]!.replace(/\/+$/, '');
  const designRawMatch = /^\/motion-api\/design\/raw\/([^/]+)/i.exec(pathOnly);
  if (designRawMatch) return `design-project:${decodeURIComponent(designRawMatch[1]!)}`;
  const designProjMatch = /^\/design\/projects\/([^/]+)/i.exec(pathOnly);
  if (designProjMatch) return `design-project:${decodeURIComponent(designProjMatch[1]!)}`;
  const motionProjMatch = /^\/editor\/([^/]+)/i.exec(pathOnly);
  if (motionProjMatch) return `motion-project:${decodeURIComponent(motionProjMatch[1]!)}`;
  return pathOnly || trimmed;
}

function appendDownloadParam(url: string): string {
  if (/[?&]download=1(?:&|$)/i.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}download=1`;
}

export function activityStatusLabel(status: PersonalAgentActivityItem['status']): string {
  if (status === 'in_progress') return 'In progress';
  if (status === 'waiting') return 'Awaiting your input';
  if (status === 'failed') return 'Failed';
  return 'Completed';
}

export function cleanActivitySummary(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/!\[[^\]]*\]\([^)]*\)?/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)?/g, '$1')
    .replace(/^\s*[-*]\s*(?:User|Assistant):\s*/gim, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\/(?:motion-api|cloud-api|api)\/\S*/g, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 320);
}

export function formatDividerTimestamp(iso: string, locale?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatDayHeading(iso: string, t: (key: string) => string, locale?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfItem = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfItem) / 86_400_000);
  if (diffDays === 0) return t('This day');
  if (diffDays === 1) return t('Prev day');
  return date.toLocaleDateString(locale, { weekday: 'long', month: 'short', day: 'numeric' });
}

export function collectDrawerFiles(
  state: PersonalAgentStateSnapshot | null,
  t: (key: string) => string,
): DrawerFileItem[] {
  const out: DrawerFileItem[] = [];
  const seen = new Set<string>();
  const sessionTitleById = new Map((state?.sessions ?? []).map((s) => [s.chatId, s.title]));
  const messages = state?.messages ?? [];

  const hasSeenAny = (keys: string[]) => keys.some((k) => Boolean(k) && seen.has(k));
  const markSeen = (keys: string[]) => {
    for (const k of keys) {
      if (k) seen.add(k);
    }
  };

  for (let i = messages.length - 1; i >= 0 && out.length < 12; i -= 1) {
    const msg = messages[i]!;
    const sessionId = msg.source.workerChatId ?? msg.activeWorkerChatId ?? undefined;
    const fallbackTitle = msg.title
      ? msg.title.replace(/^(?:Finished|Failed|Running|Waiting):\s*/i, '').trim()
      : undefined;
    const sessionTitle = (sessionId ? sessionTitleById.get(sessionId) : undefined) || fallbackTitle || undefined;

    for (const art of msg.artifacts ?? []) {
      const internalPath = art.projectId
        ? art.kind === 'game-project'
          ? `/studios/game?game=${encodeURIComponent(art.projectId)}`
          : art.kind === 'design-project'
            ? `/design/projects/${encodeURIComponent(art.projectId)}`
            : art.kind === 'motion-project'
              ? `/editor/${encodeURIComponent(art.projectId)}`
              : undefined
        : undefined;
      const url = art.previewUrl || art.url || art.downloadUrl || internalPath;
      if (!url) continue;
      const candidateKeys = [url, art.url, art.previewUrl, art.downloadUrl, internalPath]
        .filter((v): v is string => Boolean(v))
        .map(normalizeFileDedupKey);
      if (art.projectId && (art.kind === 'game-project' || art.kind === 'design-project' || art.kind === 'motion-project')) {
        candidateKeys.push(`${art.kind}:${art.projectId}`);
      }
      if (hasSeenAny(candidateKeys)) continue;
      markSeen(candidateKeys);
      const downloadUrl = art.downloadUrl || (!internalPath && (art.previewUrl || art.url) ? appendDownloadParam(art.previewUrl || art.url!) : undefined);
      const visual = classifyArtifactVisual(art, internalPath);
      out.push({
        key: `art:${url}`,
        title: art.title || t('Saved file'),
        url,
        downloadUrl,
        internalPath,
        sessionId,
        sessionTitle,
        icon: visual.icon,
        tone: visual.tone,
      });
      if (out.length >= 40) break;
    }
    if (out.length >= 40) break;
    for (const link of msg.links ?? []) {
      if (link.internalPath?.startsWith('/agent/') || /\/agent\//i.test(link.url)) continue;
      if (!link.url) continue;
      const candidateKeys = [link.internalPath, link.url]
        .filter((v): v is string => Boolean(v))
        .map(normalizeFileDedupKey);
      if (hasSeenAny(candidateKeys)) continue;
      markSeen(candidateKeys);
      const visual = classifyLinkVisual(link);
      out.push({
        key: `link:${link.url}`,
        title: link.label,
        url: link.url,
        internalPath: link.internalPath,
        sessionId,
        sessionTitle,
        icon: visual.icon,
        tone: visual.tone,
      });
      if (out.length >= 40) break;
    }
  }
  return out;
}
