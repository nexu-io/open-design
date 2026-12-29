// Presence member types shared with PresenceBar.
export interface CollabPresenceMember {
  memberId: string;
  userId?: string;
  name?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  role?: 'owner' | 'admin' | 'member' | null;
  activity?: string | { label?: string; kind?: string } | null;
  filePath?: string | null;
  lastSeenAt?: string;
}

export interface CollabCloudMemberDirectoryEntry {
  memberId: string;
  userId?: string;
  name?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  role?: 'owner' | 'admin' | 'member' | null;
}
