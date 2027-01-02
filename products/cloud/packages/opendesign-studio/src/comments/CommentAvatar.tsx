import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Avatar } from 'open-design-ui/avatar';
import type { DesignCommentRecord } from '../providers/design-cloud-client';
import type { DesignActiveViewer, WorkspaceCollabContext } from '../shims/contracts';

const AvatarUrls = createContext<ReadonlyMap<string, string>>(new Map());

// Keep profile URLs local to the current project, separate from saved annotations.
export function CommentAvatarProvider({ context, viewers, children }: {
  context: Pick<WorkspaceCollabContext, 'workspaceMemberId' | 'selfAvatarUrl'>;
  viewers?: readonly DesignActiveViewer[];
  children: ReactNode;
}) {
  const { workspaceMemberId, selfAvatarUrl } = context;
  const urls = useMemo(() => {
    const members = new Map<string, string>();
    for (const viewer of viewers ?? []) {
      if (viewer.memberId && viewer.avatarUrl) members.set(viewer.memberId, viewer.avatarUrl);
    }
    if (workspaceMemberId && selfAvatarUrl) members.set(workspaceMemberId, selfAvatarUrl);
    return members;
  }, [workspaceMemberId, selfAvatarUrl, viewers]);

  return <AvatarUrls.Provider value={urls}>{children}</AvatarUrls.Provider>;
}

const tones = ['--motion-selected', '--motion-success', '--motion-warning', '--motion-danger'];
// Preserve existing assignments and redistribute only the former blue slot.
const legacySlots = [tones[0], null, ...tones.slice(1)];
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function CommentAvatar({ author, size = 24 }: {
  author: Pick<DesignCommentRecord, 'authorMemberId' | 'authorDisplayName'>;
  size?: number;
}) {
  const { authorMemberId, authorDisplayName } = author;
  const src = useContext(AvatarUrls).get(authorMemberId);
  const name = authorDisplayName.trim();
  const initial = graphemes.segment(name.toUpperCase()).containing(0)?.segment;
  const key = authorMemberId || name;
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;

  const tone = legacySlots[hash % legacySlots.length] ?? tones[hash % tones.length];
  return <Avatar size={size} src={src} fallback={initial} aria-hidden="true"
    imgProps={{ referrerPolicy: 'no-referrer', draggable: false }}
    style={{ backgroundColor: `var(${tone})`, color: 'var(--motion-on-action)' }} />;
}
